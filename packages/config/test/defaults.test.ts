import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { defaultSettings } from "../src/defaults.ts"

function vimModules(entry: string): string[] {
  const path = fileURLToPath(new URL(entry, import.meta.url))
  const output = execFileSync(
    "bun",
    [
      "-e",
      `await import(${JSON.stringify(path)}); console.log(JSON.stringify(Object.keys(require.cache).filter(p => p.includes('/tui/src/vim/'))))`,
    ],
    { encoding: "utf8" }
  )
  return JSON.parse(output)
}

test("Zaly defines its complete editor defaults independently of clean Vim defaults", () => {
  expect(defaultSettings.vim).toEqual({
    enabled: false,
    extras: true,
    opt: {
      autoindent: true,
      clipboard: "unnamedplus",
      expandtab: false,
      initialmode: "insert",
      joinspaces: false,
      leader: " ",
      linebreak: true,
      shiftround: true,
      shiftwidth: 2,
      tabwidth: 2,
      timeoutlen: 300,
      wrap: true,
    },
  })
})

test("importing config defaults does not load Vim options or the editor", () => {
  expect(vimModules("../src/defaults.ts")).toEqual([])
})

test("config validation loads option validation without loading the editor or builtins", () => {
  const loaded = vimModules("../src/schemas/config.ts")
  expect(loaded.some((path) => path.endsWith("/vim/opt.ts"))).toBe(true)
  expect(
    loaded.some((path) =>
      /\/vim\/(vim\.ts|builtin\/|editing\/|extras\.ts|core\/engine\.ts)/.test(path)
    )
  ).toBe(false)
})
