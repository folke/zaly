import type {
  AuthProvider,
  FetchLike,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client"
import type { MaybePromise } from "@zaly/shared"

import { auth, extractWWWAuthenticateParams } from "@modelcontextprotocol/client"
import { JsonFile } from "@zaly/shared/json"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { oauthPages } from "../auth/oauth/page.ts"

const CLIENT_METADATA_URL = "https://zaly.dev/oauth/client.json"

export type McpSignInCallbacks = {
  /** Open the authorization URL in a browser. */
  browse?: (url: string) => MaybePromise
  /** Display the authorization URL and instructions. */
  notify?: (opts: { title: string; details?: string }) => MaybePromise
  /** Optionally accept a full callback URL if the browser cannot reach loopback. */
  prompt?: (message: string) => Promise<string | undefined>
  signal?: AbortSignal
}

export type McpAuthStatus = "sign-in-required" | "credentials-rejected"

export class McpAuthError extends Error {
  constructor(
    readonly status: McpAuthStatus,
    message?: string
  ) {
    super(
      message ??
        (status === "sign-in-required" ? "MCP sign-in required" : "MCP credentials rejected")
    )
    this.name = "McpAuthError"
  }
}

export class McpAuthCancelledError extends McpAuthError {
  override name = "McpAuthCancelledError"
}

export function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
}

function checkOAuthUrl(url: URL, endpoint: URL) {
  if (
    url.username ||
    url.password ||
    url.hash ||
    (isLoopback(url) && !isLoopback(endpoint)) ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url)))
  )
    throw new Error("Unsafe MCP OAuth URL")
}

type Credentials = {
  client: StoredOAuthClientInformation
  tokens: StoredOAuthTokens
}
type Endpoint = { issuer: string; credentials: Record<string, Credentials> }
type Store = Record<string, Endpoint>

export class McpAuthStore {
  #file?: JsonFile<Store, Store>
  #loaded?: Promise<unknown>
  #memory: Store = {}

  constructor(path?: string) {
    if (path) this.#file = new JsonFile<Store, Store>(path, { default: {}, mode: 0o600 })
  }

  async get(endpoint: string): Promise<Credentials | undefined> {
    if (this.#file) await (this.#loaded ??= this.#file.refresh())
    const store = this.#file?.$ ?? this.#memory
    if (!Object.hasOwn(store, endpoint)) return
    const { credentials, issuer } = store[endpoint]
    if (!issuer || !Object.hasOwn(credentials, issuer)) return
    const creds = credentials[issuer]
    if (creds.tokens.issuer === issuer && creds.client.issuer === issuer) return creds
  }

  async save(endpoint: string, value: Credentials, signal: AbortSignal) {
    const issuer = value.tokens.issuer
    if (!issuer || value.client.issuer !== issuer) throw new Error("Unbound MCP OAuth credentials")
    const update = (prev?: Store): Store => {
      signal.throwIfAborted()
      return {
        ...prev,
        [endpoint]: {
          credentials: { ...prev?.[endpoint]?.credentials, [issuer]: value },
          issuer,
        },
      }
    }
    if (this.#file) await this.#file.update(update)
    else this.#memory = update(this.#memory)
  }
}

/** We use the SDK OAuth engine but drive it explicitly, separate from the MCP
 * transport's fetch so configured resource headers never reach OAuth endpoints. */
export class McpOAuth implements AuthProvider {
  #pending?: Promise<void>
  #callbacks?: McpSignInCallbacks
  #credentials?: Credentials
  #canSignIn = false
  readonly #name: string

  constructor(
    private endpoint: URL,
    private store: McpAuthStore,
    private signal: AbortSignal,
    opts: { callbacks?: McpSignInCallbacks; credentials?: Credentials; name: string }
  ) {
    this.#name = opts.name
    this.#callbacks = opts.callbacks
    this.#credentials = opts.credentials
  }

  get canSignIn() {
    return this.#canSignIn
  }

  finishSignIn() {
    this.#callbacks = undefined
  }

  async token() {
    return this.#credentials?.tokens.access_token
  }

  onUnauthorized({ response }: Parameters<NonNullable<AuthProvider["onUnauthorized"]>>[0]) {
    if (this.#pending) return this.#pending
    // A non-Bearer 401 is not an invitation to start OAuth.
    this.#canSignIn = /^Bearer(?:\s|$)/i.test(response.headers.get("WWW-Authenticate") ?? "")
    if (!this.#canSignIn) throw new McpAuthError("credentials-rejected")
    const callbacks = this.#callbacks
    this.#callbacks = undefined // one browser attempt, confined to this connection
    const run = this.#authorize(response, callbacks).finally(() => (this.#pending = undefined))
    return (this.#pending = run)
  }

  async #authorize(response: Response, callbacks?: McpSignInCallbacks) {
    const stored = this.#credentials
    const status = stored ? "credentials-rejected" : "sign-in-required"
    if (!callbacks && !stored?.tokens.refresh_token) throw new McpAuthError(status)
    const signals = [this.signal, AbortSignal.timeout(callbacks ? 300_000 : 10_000)]
    if (callbacks?.signal) signals.push(callbacks.signal)
    const signal = AbortSignal.any(signals)
    const listener = callbacks && (await oauthCallback(this.#name, signal))
    try {
      const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response)
      const fetchFn: FetchLike = (input, init) => {
        const url = new URL(input)
        checkOAuthUrl(url, this.endpoint)
        return fetch(url, { ...init, redirect: "error", signal })
      }
      let client = callbacks ? undefined : stored?.client
      let discovery: OAuthDiscoveryState | undefined
      let verifier: string | undefined
      let authorizationUrl: URL | undefined
      const provider: OAuthClientProvider = {
        clientInformation: (ctx) => {
          if (!callbacks && (!client || client.issuer !== ctx?.issuer))
            throw new McpAuthError(status)
          return client
        },
        clientMetadata: {
          client_name: "Zaly",
          grant_types: ["authorization_code", "refresh_token"],
          redirect_uris: listener ? [listener.redirectUrl] : [],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        clientMetadataUrl: CLIENT_METADATA_URL,
        codeVerifier: () => {
          if (!verifier) throw new Error("Missing MCP OAuth PKCE verifier")
          return verifier
        },
        discoveryState: () => discovery,
        invalidateCredentials: (part) => {
          // Don't allow auth() to turn failed refreshes into client registration or browser flows.
          if (!callbacks) throw new McpAuthError(status)
          if (part === "client") client = undefined
        },
        redirectToAuthorization: (url) => {
          if (!callbacks) throw new McpAuthError(status)
          checkOAuthUrl(url, this.endpoint)
          authorizationUrl = url
        },
        // A nonempty redirect URL keeps the SDK in authorization-code mode during refresh.
        redirectUrl: listener?.redirectUrl ?? "http://127.0.0.1/oauth/callback",
        saveClientInformation: (value) => {
          client = value
        },
        saveCodeVerifier: (value) => {
          verifier = value
        },
        saveDiscoveryState: (value) => {
          discovery = value
          const metadata = value.authorizationServerMetadata
          if (
            callbacks &&
            metadata &&
            !metadata.client_id_metadata_document_supported &&
            !metadata.registration_endpoint
          ) {
            this.#canSignIn = false
            throw new McpAuthError(
              "credentials-rejected",
              "This OAuth server advertises neither client metadata documents nor dynamic registration. Configure an Authorization header if the server supports access tokens."
            )
          }
        },
        saveTokens: async (tokens) => {
          if (!client || tokens.token_type.toLowerCase() !== "bearer")
            throw new Error("MCP OAuth requires a Bearer access token")
          const credentials = { client, tokens }
          await this.store.save(this.endpoint.href, credentials, signal)
          this.#credentials = credentials
        },
        sdkLogger: {},
        state: () => listener?.state ?? "",
        tokens: () => (callbacks ? undefined : stored?.tokens),
      }
      const opts = { fetchFn, resourceMetadataUrl, scope, serverUrl: this.endpoint }
      if ((await auth(provider, opts)) === "AUTHORIZED") return
      if (!listener || !authorizationUrl) throw new McpAuthError(status)
      const params = await browserCallback(authorizationUrl, listener, callbacks, signal)
      if (!params) throw new McpAuthCancelledError(status)
      const code = params.get("code")
      if (
        !code ||
        (await auth(provider, {
          ...opts,
          authorizationCode: code,
          iss: params.get("iss") ?? undefined,
        })) !== "AUTHORIZED"
      )
        throw new McpAuthError(status)
    } catch (error) {
      if (error instanceof McpAuthError) throw error
      // SDK errors can include upstream response bodies, codes, and credentials.
      throw new McpAuthError(status)
    } finally {
      listener?.close()
    }
  }
}

async function browserCallback(
  url: URL,
  listener: Awaited<ReturnType<typeof oauthCallback>>,
  callbacks: McpSignInCallbacks,
  signal: AbortSignal
) {
  const display = async () => {
    const { browse, notify, prompt } = callbacks
    await Promise.all([
      browse?.(url.href),
      notify?.({ details: `Open this URL to authorize Zaly:\n${url.href}`, title: "MCP sign-in" }),
    ])
    if (!prompt || signal.aborted) return listener.result
    const pasted = await prompt(
      `Paste the full OAuth callback URL${browse || notify ? "" : ` after authorizing at ${url.href}`}`
    )
    if (!pasted) return
    const redirect = new URL(listener.redirectUrl)
    const callback = new URL(pasted.trim())
    if (
      callback.origin !== redirect.origin ||
      callback.pathname !== redirect.pathname ||
      callback.username ||
      callback.password ||
      callback.hash ||
      callback.searchParams.getAll("state").length !== 1 ||
      callback.searchParams.get("state") !== listener.state ||
      callback.searchParams.getAll("code").length !== 1 ||
      callback.searchParams.has("error")
    )
      throw new Error("Invalid MCP OAuth callback URL")
    return callback.searchParams
  }
  return Promise.race([listener.result, display()])
}

/** Bind before notifying the caller. Keep the listener and CSRF state per attempt. */
async function oauthCallback(name: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const pages = oauthPages(name)
  const state = randomBytes(32).toString("base64url")
  const result = Promise.withResolvers<URLSearchParams | undefined>()
  const path = "/oauth/callback"
  const server = createServer((req, res) => {
    const url = new URL(`http://127.0.0.1${req.url?.startsWith("/") ? req.url : "/"}`)
    if (req.method !== "GET" || url.pathname !== path) return res.writeHead(404).end()
    const params = url.searchParams
    const send = (status: number, message: string) =>
      res
        .writeHead(status, {
          "Cache-Control": "no-store",
          "Content-Type": "text/html; charset=utf-8",
          "Referrer-Policy": "no-referrer",
        })
        .end(message)
    if (params.getAll("state").length !== 1 || params.get("state") !== state)
      return send(400, pages.error("Invalid OAuth state."))
    const code = params.get("code")
    if (params.has("error") || !code || params.getAll("code").length !== 1) {
      result.resolve(undefined)
      return send(400, pages.error("MCP sign-in was not completed."))
    }
    result.resolve(params)
    return send(
      200,
      pages.success("Authorization received. Return to your terminal to finish signing in.")
    )
  })
  const close = () => {
    server.close()
    signal.removeEventListener("abort", close)
    result.resolve(undefined)
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve)
  })
  if (signal.aborted) {
    close()
    signal.throwIfAborted()
  }
  signal.addEventListener("abort", close, { once: true })
  const address = server.address()
  if (!address || typeof address === "string") {
    close()
    throw new Error("Could not bind MCP OAuth callback")
  }
  return {
    close,
    redirectUrl: `http://127.0.0.1:${address.port}${path}`,
    result: result.promise,
    state,
  }
}
