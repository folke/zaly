import type { IncomingMessage, ServerResponse } from "node:http"

import { Logger } from "@zaly/shared/logger"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { text } from "node:stream/consumers"
import { expect, test } from "vitest"
import clientMetadata from "../../../docs/public/oauth/client.json" with { type: "json" }
import { McpManager } from "../src/mcp/mcp.ts"

const scope = "mcp:tools"
const clientId = "fixture-client"
const code = "fixture-code"
const rpcResults = new Map<string, object>([
  ["server/discover", { capabilities: { tools: {} }, supportedVersions: ["2026-07-28"] }],
  ["tools/list", { tools: [{ inputSchema: { type: "object" }, name: "info" }] }],
  ["tools/call", { content: [{ text: "signed in", type: "text" }] }],
] as const)

// Loopback redirect port numbers can change across authorizations (RFC 8252).
function registeredRedirect(value: string) {
  const url = new URL(value)
  if (url.protocol === "http:" && url.hostname === "127.0.0.1") url.port = ""
  return url.href
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body))
}

async function oauthFixture({ clientMetadataSupported = false, dynamicRegistration = true } = {}) {
  const expectedClientId = clientMetadataSupported ? clientMetadata.client_id : clientId
  const requests: { method: string | undefined; path: string; auth: string | undefined }[] = []
  const registrations: { redirect_uris: string[]; token_endpoint_auth_method: string }[] = []
  const authorizations: URLSearchParams[] = []
  const grants: Record<string, string>[] = []
  const managers = new Set<McpManager>()
  const dir = await mkdtemp(join(tmpdir(), "zaly-mcp-oauth-"))
  const metadataPath = "/resource-discovery"
  let access = "fixture-access"
  let refresh = "fixture-refresh"
  let rejectTokens = false
  let alternateIssuer = false
  let origin: string
  let failure: unknown

  const server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      failure ??= error
      res.writeHead(500).end()
    })
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { pathname, searchParams } = new URL(req.url ?? "/", origin)
    const auth = req.headers.authorization
    requests.push({ auth, method: req.method, path: pathname })
    switch (`${req.method} ${pathname}`) {
      case `GET ${metadataPath}`: {
        return json(res, {
          authorization_servers: [alternateIssuer ? `${origin}/alternate` : origin],
          resource: `${origin}/mcp`,
        })
      }
      case "GET /.well-known/oauth-authorization-server/alternate":
      case "GET /.well-known/oauth-authorization-server": {
        return json(res, {
          authorization_endpoint: `${origin}/authorize`,
          ...(clientMetadataSupported ? { client_id_metadata_document_supported: true } : {}),
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          issuer: alternateIssuer ? `${origin}/alternate` : origin,
          ...(dynamicRegistration ? { registration_endpoint: `${origin}/register` } : {}),
          response_types_supported: ["code"],
          token_endpoint: `${origin}/token`,
          token_endpoint_auth_methods_supported: ["none"],
        })
      }
      case "POST /register": {
        const info = JSON.parse(await text(req)) as (typeof registrations)[number]
        registrations.push(info)
        return json(res, { ...info, client_id: clientId }, 201)
      }
      case "GET /authorize": {
        authorizations.push(searchParams)
        const redirect = searchParams.get("redirect_uri")
        const state = searchParams.get("state")
        const redirectUris = clientMetadataSupported
          ? clientMetadata.redirect_uris
          : registrations.flatMap(({ redirect_uris }) => redirect_uris)
        if (
          searchParams.get("client_id") !== expectedClientId ||
          !redirect ||
          !state ||
          !redirectUris.some((uri) => registeredRedirect(uri) === registeredRedirect(redirect))
        )
          return json(res, { error: "invalid_request" }, 400)
        const callback = new URL(redirect)
        callback.searchParams.set("code", code)
        callback.searchParams.set("state", state)
        res.writeHead(302, { Location: callback.href }).end()
        return
      }
      case "POST /token": {
        const grant = Object.fromEntries(new URLSearchParams(await text(req)))
        grants.push(grant)
        if (grant.client_id !== expectedClientId || grant.resource !== `${origin}/mcp`)
          return json(res, { error: "invalid_request" }, 400)
        if (grant.grant_type === "authorization_code") {
          const authorization = authorizations.at(-1)
          if (
            !authorization ||
            grant.code !== code ||
            !grant.code_verifier ||
            createHash("sha256").update(grant.code_verifier).digest("base64url") !==
              authorization.get("code_challenge") ||
            grant.redirect_uri !== authorization.get("redirect_uri")
          )
            return json(res, { error: "invalid_grant" }, 400)
        } else if (grant.grant_type === "refresh_token" && grant.refresh_token === refresh) {
          access = "fixture-access-rotated"
          refresh = "fixture-refresh-rotated"
        } else {
          return json(res, { error: "invalid_grant" }, 400)
        }
        return json(res, { access_token: access, refresh_token: refresh, token_type: "Bearer" })
      }
      case "POST /mcp": {
        const { id, method } = JSON.parse(await text(req)) as { id?: number; method: string }
        if (rejectTokens || auth !== `Bearer ${access}`) {
          res
            .writeHead(401, {
              "WWW-Authenticate": `Bearer resource_metadata="${origin}${metadataPath}", scope="${scope}"`,
            })
            .end()
          return
        }
        if (id === undefined) return res.writeHead(202).end()
        const result = rpcResults.get(method)
        if (!result)
          return json(res, {
            error: { code: -32_601, message: "Method not found" },
            id,
            jsonrpc: "2.0",
          })
        return json(res, {
          id,
          jsonrpc: "2.0",
          result: { ...result, cacheScope: "private", resultType: "complete", ttlMs: 0 },
        })
      }
      default: {
        return res.writeHead(pathname === "/mcp" ? 405 : 404).end()
      }
    }
  }

  async function close() {
    try {
      await Promise.all([...managers].map((mcp) => mcp.close()))
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(dir, { force: true, recursive: true })
    }
    if (failure) throw failure
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", resolve)
    })
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Expected listening address")
    origin = `http://127.0.0.1:${address.port}`
  } catch (error) {
    await close()
    throw error
  }

  async function authorize(url: string) {
    const authorization = new URL(url)
    expect(`${authorization.origin}${authorization.pathname}`).toBe(`${origin}/authorize`)
    const response = await fetch(authorization, {
      redirect: "manual",
      signal: AbortSignal.timeout(2000),
    })
    expect(response.status).toBe(302)
    const callback = new URL(response.headers.get("location") ?? "")
    expect(callback.protocol).toBe("http:")
    expect(callback.hostname).toBe("127.0.0.1")
    expect(callback.port).not.toBe("")
    return callback
  }

  async function browse(url: string, tryWrongState: boolean) {
    const callback = await authorize(url)
    const options = { redirect: "manual", signal: AbortSignal.timeout(2000) } as const
    if (tryWrongState) {
      const invalid = new URL(callback)
      invalid.searchParams.set("state", "not-the-issued-state")
      const rejected = await fetch(invalid, options)
      expect(rejected.headers.get("content-type")).toBe("text/html; charset=utf-8")
      expect(await rejected.text()).toContain("Invalid OAuth state.")
      expect(rejected.status).toBe(400)
      expect(grants).toEqual([])
    }
    const result = await fetch(callback, options)
    expect(result.headers.get("content-type")).toBe("text/html; charset=utf-8")
    const html = await result.text()
    expect(html).toContain("<title>zaly · fixture</title>")
    expect(html).toContain("Authorization received.")
    expect(result.status).toBe(200)
  }

  return {
    authorize,
    authorizations,
    close,
    grants,
    registrations,
    requests,
    resource: `${origin}/mcp`,
    expireAccess() {
      access = "fixture-access-expired"
    },
    rejectTokens() {
      rejectTokens = true
    },
    switchIssuer() {
      alternateIssuer = true
      access = "fixture-alternate-issuer-access"
    },
    manager(headers?: Record<string, string>) {
      const mcp = new McpManager({
        authPath: join(dir, "mcp-auth.json"),
        cwd: dir,
        logger: new Logger(),
        servers: { fixture: { enabled: true, headers, type: "http", url: `${origin}/mcp` } },
      })
      managers.add(mcp)
      return mcp
    },
    async signIn(mcp: McpManager, tryWrongState = false) {
      let browsing: Promise<void> | undefined
      const client = await mcp.signIn("fixture", {
        browse: (url) => (browsing = browse(url, tryWrongState)),
        signal: AbortSignal.timeout(4000),
      })
      // The OAuth exchange may finish before the simulated browser finishes reading the page.
      await browsing
      return client
    },
  }
}

test("MCP OAuth is passive until sign-in, then registers, exchanges PKCE, and refreshes persisted tokens", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await mcp.load()
    const [pending] = await mcp.clients({ id: "fixture" })
    expect(pending.status).toBe("sign-in-required")
    expect(pending.canSignIn).toBe(true)
    expect(await mcp.tools()).toEqual([])
    expect(fixture.requests).not.toHaveLength(0)
    expect(fixture.requests.every(({ path, auth }) => path === "/mcp" && !auth)).toBe(true)

    const connected = await fixture.signIn(mcp)
    expect(connected?.status).toBe("connected")
    const [authorization] = fixture.authorizations
    expect(fixture.authorizations).toHaveLength(1)
    expect(Object.fromEntries(authorization)).toMatchObject({
      client_id: clientId,
      code_challenge_method: "S256",
      resource: fixture.resource,
      response_type: "code",
      scope,
      state: expect.any(String),
    })
    expect(fixture.registrations).toMatchObject([
      { redirect_uris: [authorization.get("redirect_uri")], token_endpoint_auth_method: "none" },
    ])
    expect(fixture.grants).toMatchObject([{ grant_type: "authorization_code" }])
    const [tool] = await mcp.tools()
    expect(tool.name).toBe("fixture.info")
    await expect(mcp.call(tool, {}, {})).resolves.toMatchObject({
      content: [{ text: "signed in", type: "text" }],
    })
    await mcp.close()

    const restarted = fixture.manager()
    const firstRestartRequest = fixture.requests.length
    await restarted.load()
    const [persisted] = await restarted.clients({ id: "fixture" })
    expect(persisted.status).toBe("connected")
    expect(fixture.requests.slice(firstRestartRequest)).toContainEqual({
      auth: "Bearer fixture-access",
      method: "POST",
      path: "/mcp",
    })
    expect(fixture.grants).toHaveLength(1)

    fixture.expireAccess()
    const [restartedTool] = await restarted.tools()
    await expect(restarted.call(restartedTool, {}, {})).resolves.toMatchObject({
      content: [{ text: "signed in", type: "text" }],
    })
    expect(fixture.grants).toMatchObject([
      { grant_type: "authorization_code" },
      {
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: "fixture-refresh",
        resource: fixture.resource,
      },
    ])
    expect(fixture.registrations).toHaveLength(1)
    expect(fixture.authorizations).toHaveLength(1)
    await restarted.close()

    const rotated = fixture.manager()
    const firstRotatedRequest = fixture.requests.length
    await rotated.load()
    const [persistedRotation] = await rotated.clients({ id: "fixture" })
    expect(persistedRotation.status).toBe("connected")
    expect(fixture.requests.slice(firstRotatedRequest)).toContainEqual({
      auth: "Bearer fixture-access-rotated",
      method: "POST",
      path: "/mcp",
    })
    expect(fixture.grants).toHaveLength(2)
    expect(fixture.requests.filter(({ path }) => path !== "/mcp").every(({ auth }) => !auth)).toBe(
      true
    )
  } finally {
    await fixture.close()
  }
})

test.each([false, true])(
  "MCP OAuth uses the published client ID when advertised (DCR: %s)",
  async (dynamicRegistration) => {
    const fixture = await oauthFixture({ clientMetadataSupported: true, dynamicRegistration })
    try {
      const mcp = fixture.manager()
      await mcp.load()
      const connected = await fixture.signIn(mcp)
      expect(connected?.status).toBe("connected")
      expect(fixture.registrations).toEqual([])
      expect(fixture.authorizations[0]?.get("client_id")).toBe(clientMetadata.client_id)
      expect(fixture.grants).toMatchObject([
        { client_id: clientMetadata.client_id, grant_type: "authorization_code" },
      ])
    } finally {
      await fixture.close()
    }
  }
)

test("MCP OAuth explains when no supported registration method is advertised", async () => {
  const fixture = await oauthFixture({ dynamicRegistration: false })
  try {
    const mcp = fixture.manager()
    await mcp.load()
    let opened = false
    await expect(
      mcp.signIn("fixture", {
        browse: () => {
          opened = true
        },
      })
    ).rejects.toThrow("advertises neither client metadata documents nor dynamic registration")
    const clients = await mcp.clients({ id: "fixture" })
    expect(clients[0]).toMatchObject({ canSignIn: false, status: "credentials-rejected" })
    expect(opened).toBe(false)
    expect(fixture.registrations).toEqual([])
  } finally {
    await fixture.close()
  }
})

test("an explicitly configured Authorization header takes precedence over MCP OAuth", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager({ aUthorizAtion: "Bearer configured-token" })
    await mcp.load()
    const [rejected] = await mcp.clients({ id: "fixture" })
    expect(rejected.status).toBe("credentials-rejected")
    expect(rejected.canSignIn).toBe(false)
    expect(fixture.requests).not.toHaveLength(0)
    expect(
      fixture.requests.every(
        ({ path, auth }) => path === "/mcp" && auth === "Bearer configured-token"
      )
    ).toBe(true)
  } finally {
    await fixture.close()
  }
})

test("MCP OAuth ignores a callback with mismatched state and accepts the matching callback", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await mcp.load()
    const connected = await fixture.signIn(mcp, true)
    expect(connected?.status).toBe("connected")
    expect(fixture.authorizations).toHaveLength(1)
    expect(fixture.grants).toMatchObject([{ grant_type: "authorization_code" }])
  } finally {
    await fixture.close()
  }
})

test("canceling MCP OAuth while waiting for the browser leaves the server available for retry", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await mcp.load()
    const controller = new AbortController()
    let opened = false
    await expect(
      mcp.signIn("fixture", {
        browse: () => {
          opened = true
          controller.abort()
        },
        signal: controller.signal,
      })
    ).resolves.toBeUndefined()
    expect(opened).toBe(true)
    expect(fixture.grants).toEqual([])
    const [pending] = await mcp.clients({ id: "fixture" })
    expect(pending.status).toBe("sign-in-required")
    expect(pending.canSignIn).toBe(true)
    const connected = await fixture.signIn(mcp)
    expect(connected?.status).toBe("connected")
  } finally {
    await fixture.close()
  }
})

test("a disabled MCP server retains auth status and accepts a pasted callback URL", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await mcp.load({
      servers: { fixture: { enabled: false, type: "http", url: fixture.resource } },
    })
    await expect(mcp.client("fixture")).rejects.toThrow("sign-in required")
    const [pending] = await mcp.clients({ id: "fixture" })
    expect(pending.status).toBe("sign-in-required")
    expect(pending.canSignIn).toBe(true)
    const authorization = Promise.withResolvers<string>()
    const connected = await mcp.signIn("fixture", {
      browse: (url) => authorization.resolve(url),
      prompt: async () => {
        const callback = await fixture.authorize(await authorization.promise)
        return callback.href
      },
      signal: AbortSignal.timeout(3000),
    })
    expect(connected?.status).toBe("connected")
    expect(await mcp.tools()).toEqual([])
    expect(fixture.authorizations).toHaveLength(1)
    expect(fixture.grants).toMatchObject([{ grant_type: "authorization_code" }])
  } finally {
    await fixture.close()
  }
})

test("MCP OAuth reports rejected credentials if the resource rejects the refreshed token", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await mcp.load()
    const connected = await fixture.signIn(mcp)
    expect(connected?.status).toBe("connected")
    await mcp.close()

    fixture.rejectTokens()
    const restarted = fixture.manager()
    await restarted.load()
    const [rejected] = await restarted.clients({ id: "fixture" })
    expect(rejected.status).toBe("credentials-rejected")
    expect(rejected.canSignIn).toBe(true)
    expect(await restarted.tools()).toEqual([])
    expect(fixture.grants).toMatchObject([
      { grant_type: "authorization_code" },
      { grant_type: "refresh_token" },
    ])
    expect(fixture.authorizations).toHaveLength(1)
  } finally {
    await fixture.close()
  }
})

test("MCP OAuth never refreshes persisted credentials with a changed issuer", async () => {
  const fixture = await oauthFixture()
  try {
    const mcp = fixture.manager()
    await fixture.signIn(mcp)
    await mcp.close()

    fixture.switchIssuer()
    const restarted = fixture.manager()
    await restarted.load()
    const [rejected] = await restarted.clients({ id: "fixture" })
    expect(rejected.status).toBe("credentials-rejected")
    expect(rejected.canSignIn).toBe(true)
    expect(fixture.grants).toMatchObject([{ grant_type: "authorization_code" }])

    const connected = await fixture.signIn(restarted)
    expect(connected?.status).toBe("connected")
    expect(fixture.grants).toMatchObject([
      { grant_type: "authorization_code" },
      { grant_type: "authorization_code" },
    ])
  } finally {
    await fixture.close()
  }
})
