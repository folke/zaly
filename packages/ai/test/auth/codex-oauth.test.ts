import { expect, test } from "vitest"
import { captureCode } from "../../src/auth/oauth/server.ts"
import { codexOauth } from "../../src/auth/openai-codex.ts"

test("Codex headers decode base64url JWT payloads as UTF-8", async () => {
  const payload = {
    "https://api.openai.com/auth": { chatgpt_account_id: "account-x࠾࠿" },
  }
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url")
  expect(encoded).toMatch(/[-_]/)
  const key = await codexOauth.apiKey({ access: `header.${encoded}.signature`, expires: 0 })
  expect(key.headers?.["chatgpt-account-id"]).toBe("account-x࠾࠿")
})

test.each(["expected", "wrong"])("manual OAuth URL validates state %s", async (state) => {
  const result = captureCode({
    name: "Test",
    clientId: "test",
    tokenUrl: "https://example.invalid/token",
    authorizeUrl: new URL("https://example.invalid/auth"),
    scope: "test",
    // Use manual paste without opening a listening socket.
    redirectUrl: "not a URL",
    state: "expected",
    prompt: async () => `http://localhost/callback?code=secret&state=${state}`,
  })
  await (state === "expected"
    ? expect(result).resolves.toBe("secret")
    : expect(result).rejects.toThrow("State mismatch"))
})
