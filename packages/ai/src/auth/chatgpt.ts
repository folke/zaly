import type { ModelInfo } from "../types.ts"
import type { OAuthCallbacks, OAuthOptions, OAuthToken, OAuthTokenResponse } from "./oauth/types.ts"

import { loadJsonFile } from "@zaly/shared/json"
import { createPublicKey, randomUUID, verify } from "node:crypto"
import { createServer } from "node:http"
import { generatePkce } from "./oauth/utils.ts"

const issuer = "https://auth.openai.com"
const resource = "https://api.openai.com/v1"
const dynamic = "dynamic_agent_client"
const tokenUrl = `${issuer}/api/accounts/oauth/token`
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
type Registration = { clientId: string; email?: string; hostId?: string; subject: string }
type Host = { hostId: string; registration?: Registration }
type Grant = OAuthTokenResponse & { id_token?: string }
export type LoginChatGPTOptions = {
  /** Allocate a fresh OSS dynamic host/client registration for adding an extra account. */
  freshRegistration?: boolean
}

export const chatgptOAuth: OAuthOptions = {
  apiKey: (token) => ({ key: token.access, source: "oauth" }),
  clientId: dynamic,
  name: "ChatGPT",
  tokenUrl,
}

async function grant(params: Record<string, string>, signal?: AbortSignal): Promise<Grant> {
  const response = await fetch(tokenUrl, {
    body: new URLSearchParams({ ...params, resource }),
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
  })
  if (!response.ok)
    throw new Error(`ChatGPT authorization failed (${response.status}). Try /login again.`)
  return (await response.json()) as Grant
}

function decode(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>
}

async function identityDetails(
  jwt: string,
  clientId: string,
  nonce?: string
): Promise<{ email?: string; subject: string }> {
  const pieces = jwt.split(".")
  if (pieces.length !== 3) throw new Error("Invalid ChatGPT ID token")
  const [header, payload, signature] = pieces
  const { kid, alg } = decode(header)
  if (alg !== "RS256" || typeof kid !== "string")
    throw new Error("Invalid ChatGPT signing algorithm")
  const res = await fetch(`${issuer}/.well-known/jwks.json`, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error("Unable to load ChatGPT signing keys")
  const { keys } = (await res.json()) as {
    keys: { kid: string; kty: string; n: string; e: string; alg?: string; use?: string }[]
  }
  const key = keys.find(
    (k) =>
      k.kid === kid && k.kty === "RSA" && (!k.alg || k.alg === alg) && (!k.use || k.use === "sig")
  )
  if (
    !key ||
    !verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${payload}`),
      createPublicKey({ format: "jwk", key }),
      Buffer.from(signature, "base64url")
    )
  )
    throw new Error("Invalid ChatGPT signature")
  const c = decode(payload)
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (
    c.iss !== issuer ||
    !aud.includes(clientId) ||
    ((aud.length > 1 || c.azp !== undefined) && c.azp !== clientId) ||
    typeof c.exp !== "number" ||
    c.exp * 1000 <= Date.now() ||
    typeof c.sub !== "string" ||
    !c.sub ||
    (nonce !== undefined && c.nonce !== nonce)
  )
    throw new Error("Invalid ChatGPT identity, audience, nonce or expiration")
  const email = typeof c.email === "string" && c.email.trim() ? c.email.trim() : undefined
  return { ...(email ? { email } : {}), subject: c.sub }
}

async function identity(jwt: string, clientId: string, nonce?: string) {
  const details = await identityDetails(jwt, clientId, nonce)
  return details.subject
}

function credentials(g: Grant, reg: Registration, previous?: OAuthToken): OAuthToken {
  const scopes = g.scope?.split(/\s+/) ?? previous?.chatgpt?.scopes ?? []
  if (!scopes.includes("chatgpt.tokens.use.direct") || !scopes.includes("resource.invoke"))
    throw new Error("ChatGPT plan usage was not authorized. Enable it during /login.")
  const refresh = g.refresh_token ?? previous?.refresh
  if (
    !g.access_token ||
    !refresh ||
    !g.expires_in ||
    g.expires_in <= 0 ||
    g.token_type?.toLowerCase() !== "bearer"
  )
    throw new Error("Incomplete ChatGPT token response")
  const email = reg.email ?? previous?.chatgpt?.email
  const hostId = reg.hostId ?? previous?.chatgpt?.hostId
  return {
    access: g.access_token,
    chatgpt: {
      clientId: reg.clientId,
      ...(email ? { email } : {}),
      ...(hostId ? { hostId } : {}),
      scopes,
      subject: reg.subject,
    },
    expires: Date.now() + g.expires_in * 1000,
    refresh,
  }
}

export async function refreshChatGPT(token: OAuthToken) {
  const reg = token.chatgpt
  if (!reg || !token.refresh) throw new Error("Sign in to ChatGPT again")
  const g = await grant({
    client_id: reg.clientId,
    grant_type: "refresh_token",
    refresh_token: token.refresh,
  })
  if (g.id_token && (await identity(g.id_token, reg.clientId)) !== reg.subject)
    throw new Error("ChatGPT account changed")
  return credentials(g, reg, token)
}

// OSS dynamic registration: the callback supplies the real client ID on first sign-in.
export async function loginChatGPT(
  opts: OAuthCallbacks,
  path: string,
  previous?: Registration,
  loginOpts: LoginChatGPTOptions = {}
) {
  const fresh = loginOpts.freshRegistration === true
  const file = fresh ? undefined : await loadJsonFile<Host>(`${path}.chatgpt`, { mode: 0o600 })
  if (file) {
    await file.update((old) => old ?? { hostId: `urn:uuid:${randomUUID()}` })
  }
  const host: Host = fresh
    ? { hostId: `urn:uuid:${randomUUID()}` }
    : (file?.$ ?? { hostId: `urn:uuid:${randomUUID()}` })
  const effectiveHostId = fresh ? host.hostId : (previous?.hostId ?? host.hostId)
  const reg = fresh ? undefined : (previous ?? host.registration)
  const state = randomUUID(),
    nonce = randomUUID()
  const { challenge, verifier } = await generatePkce()
  const callback = Promise.withResolvers<URLSearchParams>()
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? "/", issuer)
    if (
      req.method !== "GET" ||
      url?.pathname !== "/auth/callback" ||
      url.searchParams.get("state") !== state
    ) {
      res.writeHead(400).end("Invalid callback")
      return
    }
    res
      .writeHead(200, { "Cache-Control": "no-store", "Content-Type": "text/plain" })
      .end("Return to Zaly to check sign-in status.")
    callback.resolve(url.searchParams)
  })
  const signal = AbortSignal.any([
    AbortSignal.timeout(300_000),
    ...(opts.signal ? [opts.signal] : []),
  ])
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", resolve)
    })
    const addr = server.address()
    if (!addr || typeof addr === "string") throw new Error("Unable to start ChatGPT sign-in")
    const redirect_uri = `http://127.0.0.1:${String(addr.port)}/auth/callback`
    const params = new URLSearchParams({
      client_id: reg?.clientId ?? dynamic,
      code_challenge: challenge,
      code_challenge_method: "S256",
      ext_agent_host_id: effectiveHostId,
      nonce,
      redirect_uri,
      resource,
      response_type: "code",
      scope,
      state,
    })
    if (!reg) params.set("agent_name_hint", "Zaly")
    const url = `${issuer}/api/accounts/authorize?${params.toString()}`
    signal.throwIfAborted()
    await opts.notify?.({
      details: `[Open ChatGPT](${url}) and approve use of your ChatGPT plan for Zaly. Return here when done.`,
      title: "Continue with ChatGPT",
    })
    await opts.browse?.(url)
    signal.throwIfAborted()
    signal.addEventListener("abort", () => callback.reject(signal.reason), { once: true })
    const result = await callback.promise
    const code = result.get("code"),
      clientId = result.get("client_id") ?? reg?.clientId
    if (
      result.has("error") ||
      !code ||
      !clientId ||
      clientId === dynamic ||
      (reg && reg.clientId !== clientId)
    )
      throw new Error("ChatGPT sign-in denied or invalid registration")
    const g = await grant(
      {
        client_id: clientId,
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri,
      },
      signal
    )
    if (!g.id_token) throw new Error("Missing ChatGPT identity")
    const { email, subject } = await identityDetails(g.id_token, clientId, nonce)
    if (reg && reg.subject !== subject) throw new Error("ChatGPT account changed")
    const registration: Registration = {
      clientId,
      ...(email ? { email } : {}),
      hostId: effectiveHostId,
      subject,
    }
    const token = credentials(g, registration)
    if (file) {
      await file.update({ ...host, registration: { clientId, subject } })
    }
    return token
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

export async function chatGPTModels(access: string): Promise<ModelInfo[]> {
  const res = await fetch(`${resource}/models`, {
    headers: { Authorization: `Bearer ${access}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`ChatGPT model list unavailable (${res.status})`)
  const { models } = (await res.json()) as {
    models: {
      slug: string
      display_name: string
      visibility: string
      context_window?: number
      supports_reasoning_summaries?: boolean
    }[]
  }
  return models
    .filter((m) => m.visibility === "list" && m.slug)
    .map((m) => ({
      contextSize: m.context_window ?? 272_000,
      id: m.slug,
      input: ["text", "image"],
      name: m.display_name || m.slug,
      reasoning: m.supports_reasoning_summaries ?? true,
      tool_call: true,
    }))
}
