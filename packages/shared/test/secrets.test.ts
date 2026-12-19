import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "pathe"
import { afterEach, expect, test } from "vitest"
import { Secrets, resolveEnv, resolveSecret } from "../src/secrets.ts"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true })
})

test("environment resolution is synchronous and single-pass", () => {
  const variables = { ONE: "$TWO", TWO: "expanded", COMMAND: "!printf nope", EMPTY: "" }
  const expression = ["prefix-$ONE/", "{TWO}/$EMPTY"].join("$")
  expect(resolveEnv(expression, { variables })).toBe("prefix-$TWO/expanded/")
  expect(resolveEnv("$COMMAND", { variables })).toBe("!printf nope")
  expect(() => resolveEnv("credential-$MISSING", { variables })).toThrow(
    "Missing environment variable MISSING"
  )
  const missing: string[] = []
  expect(
    resolveEnv("$MISSING", {
      variables,
      strict: false,
      onMissing: (name) => {
        missing.push(name)
      },
    })
  ).toBe("$MISSING")
  expect(missing).toEqual(["MISSING"])
})

test("secret resolution never interprets an environment value as a command", async () => {
  await expect(resolveSecret("$TOKEN", { variables: { TOKEN: "!printf nope" } })).resolves.toBe(
    "!printf nope"
  )
  await expect(resolveSecret("$TOKEN", { variables: { TOKEN: "$NESTED" } })).resolves.toBe(
    "$NESTED"
  )
  await expect(resolveSecret("!printf nope", { bash: false })).resolves.toBeUndefined()
})

test("command output is literal and concurrent resolution shares an explicit cache", async () => {
  const cache = new Map<string, Promise<string | undefined>>()
  const expression = "!printf '%s' '$NESTED'"
  await expect(
    Promise.all([resolveSecret(expression, { cache }), resolveSecret(expression, { cache })])
  ).resolves.toEqual(["$NESTED", "$NESTED"])
  expect(cache.size).toBe(1)
})

test("failed and empty commands do not remain cached or expose their expression", async () => {
  const cache = new Map<string, Promise<string | undefined>>()
  await expect(resolveSecret("!printf private-token >&2; exit 1", { cache })).rejects.toThrow(
    /^Secret command failed$/
  )
  expect(cache.size).toBe(0)
  await expect(resolveSecret("!printf ''", { cache })).resolves.toBeUndefined()
  expect(cache.size).toBe(0)
})

test("secret commands support cancellation and a deadline", async () => {
  const ac = new AbortController()
  const pending = resolveSecret("!sleep 5", { signal: ac.signal })
  ac.abort()
  await expect(pending).rejects.toThrow()
  await expect(resolveSecret("!sleep 5", { timeout: 10 })).rejects.toThrow("Secret command failed")
})

test("the managed store persists expressions literally and uses private file permissions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zaly-secrets-"))
  dirs.push(dir)
  const path = join(dir, "auth.json")
  const store = await Secrets.load<Record<string, string>>(path)
  await store.set(["one"], "$TOKEN")
  await store.set(["two"], "!printf secret")
  expect(store.get(["one"])).toBe("$TOKEN")
  const reloaded = await Secrets.load<Record<string, string>>(path)
  expect(reloaded.get(["two"])).toBe("!printf secret")
  if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600)
  await reloaded.delete("one")
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ two: "!printf secret" })
})
