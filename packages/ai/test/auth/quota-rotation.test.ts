import type { FetchLike, ModelSpec } from "../../src/types.ts"

import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test, vi } from "vitest"
import { pickNextCodexSlot, readCodexCliAuth, switchCodexViaCcswap } from "../../src/auth/codex-ccswap.ts"
import { AuthManager } from "../../src/auth/manager.ts"
import { QuotaLimitError } from "../../src/error.ts"
import { loadModel, modelCollection } from "../../src/model.ts"
import { sseResponse } from "../helpers/sse.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanups.splice(0).toReversed()) fn()
  vi.restoreAllMocks()
})

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url")
}

function makeFakeJwt(payload: object): string {
  return `${b64url({ alg: "none", typ: "JWT" })}.${b64url(payload)}.sig`
}

function makeChatGPTSpec(fetchImpl: FetchLike): ModelSpec {
  return {
    api: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    contextSize: 200_000,
    fetch: fetchImpl,
    id: "openai-chatgpt/gpt-6.3-astra",
    input: ["text"],
    maxTokens: 16_384,
    model: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    provider: {
      api: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
      id: "openai-chatgpt",
      models: [],
      name: "OpenAI — Sign in with ChatGPT",
      quirks: {
        maxTokensField: "none",
        responsesInclude: ["reasoning.encrypted_content"],
        responsesStore: false,
        responsesSystemAs: "instructions",
        temperatureSupported: false,
      },
    },
    reasoning: true,
    tool_call: true,
  }
}

function makeCodexSpec(fetchImpl: FetchLike): ModelSpec {
  return {
    api: "openai-responses",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    contextSize: 200_000,
    fetch: fetchImpl,
    id: "openai-codex/gpt-6.2-sol",
    input: ["text"],
    maxTokens: 16_384,
    model: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    provider: {
      api: "openai-responses",
      baseUrl: "https://chatgpt.com/backend-api/codex",
      id: "openai-codex",
      models: [],
      name: "OpenAI Codex (ChatGPT Plus/Pro)",
      quirks: {
        friendlyErrors: "codex",
        maxTokensField: "none",
        responsesInclude: ["reasoning.encrypted_content"],
        responsesStore: false,
        responsesSystemAs: "instructions",
        sessionHeader: "session-id",
      },
    },
    reasoning: true,
    tool_call: true,
  }
}

test("openai-chatgpt multi-account login adds a second account with fresh registration and preserves both", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-chatgpt-multi-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const path = join(dir, "auth.json")
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const realFetch = globalThis.fetch

  let currentSub = "sub-1"
  let currentEmail = "first@example.com"
  let currentClientId = "client-1"
  let currentAccess = "access-1"
  let lastParams = new URLSearchParams()
  const seenHostIds: string[] = []

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : ""
    if (url === "https://auth.openai.com/.well-known/jwks.json") {
      return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] })
    }
    if (url === "https://auth.openai.com/api/accounts/oauth/token") {
      const body = init?.body as URLSearchParams
      expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(
        lastParams.get("code_challenge")
      )
      const data = `${b64url({ alg: "RS256", kid: "k1" })}.${b64url({
        aud: currentClientId,
        email: currentEmail,
        exp: Date.now() / 1000 + 600,
        iss: "https://auth.openai.com",
        nonce: lastParams.get("nonce"),
        sub: currentSub,
      })}`
      return Response.json({
        access_token: currentAccess,
        expires_in: 3600,
        id_token: `${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}`,
        refresh_token: `refresh-${currentSub}`,
        scope: lastParams.get("scope"),
        token_type: "Bearer",
      })
    }
    throw new Error(`Unexpected fetch URL: ${url}`)
  })

  const browse = async (url: string) => {
    lastParams = new URL(url).searchParams
    seenHostIds.push(lastParams.get("ext_agent_host_id")!)
    expect(lastParams.get("client_id")).toBe("dynamic_agent_client")
    const cb = new URL(lastParams.get("redirect_uri")!)
    cb.searchParams.set("state", lastParams.get("state")!)
    cb.searchParams.set("code", `code-${currentSub}`)
    cb.searchParams.set("client_id", currentClientId)
    const res = await realFetch(cb)
    expect(res.status).toBe(200)
  }

  const auth = await AuthManager.load(path)
  const models = modelCollection({ auth })
  const providers = await models.providers()
  const plan = providers.find((p) => p.id === "openai-chatgpt")!

  // 1st account login
  const firstMethods = await auth.login(plan)
  expect(firstMethods).toHaveLength(1)
  await firstMethods[0]!.login({ browse })
  expect(auth.listAccounts(plan.id)).toEqual([
    { active: true, id: "sub-1", label: "first@example.com" },
  ])

  // 2nd account login uses fresh registration & distinct hostId
  currentSub = "sub-2"
  currentEmail = "second@example.com"
  currentClientId = "client-2"
  currentAccess = "access-2"
  const secondMethods = await auth.login(plan)
  const addMethod = secondMethods.find((m) => m.desc.includes("add another account"))
  expect(addMethod).toBeDefined()
  await addMethod!.login({ browse })

  expect(seenHostIds).toHaveLength(2)
  expect(seenHostIds[0]).not.toBe(seenHostIds[1])
  expect(auth.listAccounts(plan.id)).toEqual([
    { active: false, id: "sub-1", label: "first@example.com" },
    { active: true, id: "sub-2", label: "second@example.com" },
  ])
  expect(auth.get(plan.id)?.key).toBe("access-2")

  // Manual switch back to account 1
  const switchMethods = await auth.login(plan)
  const switchToFirst = switchMethods.find((m) => m.desc.includes("first@example.com"))
  expect(switchToFirst).toBeDefined()
  await switchToFirst!.login({})
  expect(auth.get(plan.id)?.key).toBe("access-1")
})

test("Model.stream rotates openai-chatgpt account on 429 quota error, drops encrypted reasoning, and succeeds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-chatgpt-rotate-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const auth = await AuthManager.load(join(dir, "auth.json"))

  const future = Date.now() + 3_600_000
  await auth.set("openai-chatgpt", {
    accounts: [
      {
        id: "sub-1",
        key: "tok-1",
        label: "a@example.com",
        token: {
          access: "tok-1",
          chatgpt: {
            clientId: "c1",
            email: "a@example.com",
            scopes: ["chatgpt.tokens.use.direct", "resource.invoke"],
            subject: "sub-1",
          },
          expires: future,
          refresh: "r1",
        },
      },
      {
        id: "sub-2",
        key: "tok-2",
        label: "b@example.com",
        token: {
          access: "tok-2",
          chatgpt: {
            clientId: "c2",
            email: "b@example.com",
            scopes: ["chatgpt.tokens.use.direct", "resource.invoke"],
            subject: "sub-2",
          },
          expires: future,
          refresh: "r2",
        },
      },
    ],
    activeAccountId: "sub-1",
    key: "tok-1",
    token: {
      access: "tok-1",
      chatgpt: {
        clientId: "c1",
        email: "a@example.com",
        scopes: ["chatgpt.tokens.use.direct", "resource.invoke"],
        subject: "sub-1",
      },
      expires: future,
      refresh: "r1",
    },
    type: "oauth",
  })

  const seenRequests: { authHeader?: string; body: Record<string, unknown> }[] = []
  const fakeFetch: FetchLike = async (_url, init) => {
    const headers = new Headers(init?.headers)
    const rawBody = typeof init?.body === "string" ? init.body : "{}"
    const body = JSON.parse(rawBody) as Record<string, unknown>
    seenRequests.push({ authHeader: headers.get("authorization") ?? undefined, body })
    if (seenRequests.length === 1) {
      return Response.json(
        {
          error: {
            code: "usage_limit_reached",
            message: "Usage limit reached",
            resets_at: Math.floor((Date.now() + 7_200_000) / 1000),
          },
        },
        { status: 429 }
      )
    }
    return sseResponse([
      { delta: "Recovered on second account", type: "response.output_text.delta" },
      {
        response: {
          status: "completed",
          usage: { input_tokens: 10, output_tokens: 5 },
        },
        type: "response.completed",
      },
    ])
  }

  const spec = makeChatGPTSpec(fakeFetch)
  const model = await loadModel(spec.id, spec, { auth })
  const res = await model.stream({
    messages: [
      { content: "hi", role: "user" },
      {
        content: [
          { signature: "enc-from-acc1", text: "thinking", type: "reasoning" },
          { text: "previous answer", type: "text" },
        ],
        meta: { modelId: spec.id },
        role: "assistant",
      },
      { content: "continue", role: "user" },
    ],
    prompt: ["system"],
  })

  expect(seenRequests).toHaveLength(2)
  expect(seenRequests[0]!.authHeader).toBe("Bearer tok-1")
  expect(seenRequests[1]!.authHeader).toBe("Bearer tok-2")
  // First attempt included encrypted reasoning; retry after account switch dropped it.
  const input0 = seenRequests[0]!.body.input as { type?: string }[]
  const input1 = seenRequests[1]!.body.input as { type?: string }[]
  expect(input0.some((item) => item.type === "reasoning")).toBe(true)
  expect(input1.some((item) => item.type === "reasoning")).toBe(false)

  expect(res.content).toEqual([{ text: "Recovered on second account", type: "text" }])
  expect(auth.get("openai-chatgpt")?.key).toBe("tok-2")
  const accounts = auth.listAccounts("openai-chatgpt")
  expect(accounts.find((a) => a.id === "sub-1")?.exhaustedUntil).toBeGreaterThan(Date.now())
  expect(accounts.find((a) => a.id === "sub-2")?.active).toBe(true)
})

test("Model.stream throws QuotaLimitError without looping when every openai-chatgpt account is exhausted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-chatgpt-all-exhausted-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const auth = await AuthManager.load(join(dir, "auth.json"))
  const future = Date.now() + 3_600_000
  await auth.set("openai-chatgpt", {
    accounts: [
      { id: "sub-1", key: "tok-1", token: { access: "tok-1", expires: future } },
      { id: "sub-2", key: "tok-2", token: { access: "tok-2", expires: future } },
    ],
    activeAccountId: "sub-1",
    key: "tok-1",
    token: { access: "tok-1", expires: future },
    type: "oauth",
  })

  let calls = 0
  const always429: FetchLike = async () => {
    calls += 1
    return Response.json(
      { error: { code: "usage_limit_reached", message: "exhausted" } },
      { status: 429 }
    )
  }

  const spec = makeChatGPTSpec(always429)
  const model = await loadModel(spec.id, spec, { auth })
  await expect(
    model.stream({ messages: [{ content: "hi", role: "user" }], prompt: [] })
  ).rejects.toBeInstanceOf(QuotaLimitError)
  // Attempt 1 (tok-1, fast 429) -> rotate to tok-2 -> attempt 2 (tok-2, withRetry 3 retries = 4 calls) -> exhausted
  expect(calls).toBeGreaterThanOrEqual(2)
  expect(calls).toBeLessThanOrEqual(5)
})

test("openai-codex rotates via on-demand ccswap codex switch and reloads ~/.codex/auth.json", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-codex-ccswap-"))
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }))
  const codexAuthPath = join(dir, "codex-auth.json")

  const jwt1 = makeFakeJwt({
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": { chatgpt_account_id: "acct-old" },
  })
  const jwt2 = makeFakeJwt({
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": { chatgpt_account_id: "acct-new" },
  })

  // Unit tests for slot picker & auth reader
  const picked = pickNextCodexSlot([
    { active: true, email: "old@example.com", number: 1, windows: [{ pct: 100 }] },
    { active: false, disabled: true, email: "dis@example.com", number: 2, windows: [{ pct: 0 }] },
    { active: false, email: "full@example.com", number: 3, windows: [{ pct: 100 }] },
    { active: false, email: "new@example.com", number: 4, windows: [{ pct: 15 }] },
  ])
  expect(picked?.number).toBe(4)

  const ccswapCalls: string[][] = []
  const runner = async (_cmd: string, args: string[]) => {
    ccswapCalls.push(args)
    if (args[0] === "list") {
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          codex: {
            accounts: [
              { active: true, email: "old@example.com", number: 1, windows: [{ pct: 100 }] },
              { active: false, email: "new@example.com", number: 2, windows: [{ pct: 0 }] },
            ],
          },
        }),
      }
    }
    if (args[0] === "codex" && args[1] === "switch" && args[2] === "2") {
      writeFileSync(
        codexAuthPath,
        JSON.stringify({
          tokens: {
            access_token: jwt2,
            account_id: "acct-new",
            refresh_token: "rt-new",
          },
        })
      )
      return { exitCode: 0, stdout: "ok" }
    }
    return { exitCode: 1, stdout: "" }
  }

  const auth = await AuthManager.load(join(dir, "auth.json"), {
    codexSwitcher: (opts) =>
      switchCodexViaCcswap({ ...opts, ccswapBin: "ccswap", codexAuthPath, runner }),
  })
  await auth.set("openai-codex", {
    headers: { "chatgpt-account-id": "acct-old" },
    key: jwt1,
    token: { access: jwt1, expires: Date.now() + 3_600_000, refresh: "rt-old" },
    type: "oauth",
  })

  const seenHeaders: { account?: string; auth?: string }[] = []
  const fakeFetch: FetchLike = async (_url, init) => {
    const h = new Headers(init?.headers)
    seenHeaders.push({
      account: h.get("chatgpt-account-id") ?? undefined,
      auth: h.get("authorization") ?? undefined,
    })
    if (h.get("chatgpt-account-id") === "acct-old") {
      return Response.json(
        { error: { code: "usage_limit_reached", plan_type: "pro" } },
        { status: 429 }
      )
    }
    return sseResponse([
      { delta: "Codex switched!", type: "response.output_text.delta" },
      {
        response: { status: "completed", usage: { input_tokens: 5, output_tokens: 3 } },
        type: "response.completed",
      },
    ])
  }

  const spec = makeCodexSpec(fakeFetch)
  const model = await loadModel(spec.id, spec, { auth })
  const res = await model.stream({ messages: [{ content: "hi", role: "user" }], prompt: [] })

  expect(res.content).toEqual([{ text: "Codex switched!", type: "text" }])
  expect(seenHeaders.at(-1)).toEqual({ account: "acct-new", auth: `Bearer ${jwt2}` })
  expect(ccswapCalls).toContainEqual(["codex", "switch", "2"])
  expect(readCodexCliAuth(codexAuthPath)?.headers?.["chatgpt-account-id"]).toBe("acct-new")
})
