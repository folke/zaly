import type { Plugin } from "../src/host/plugin.ts"

import { Vim, defaultVimOpt } from "@zaly/tui/vim"
import { expect, test, vi } from "vitest"
import { VimApi } from "../src/api/vim.ts"

function setup(vim?: Vim) {
  const host = { vim }
  const assertActive = vi.fn()
  const api = new VimApi({ host, assertActive } as unknown as Plugin)
  return { api, host, assertActive }
}

test("opt exposes live validated Vim options", () => {
  const vim = new Vim()
  const { api, assertActive } = setup(vim)
  expect(api.opt).toBe(vim.opt)
  api.opt.leader = ","
  api.opt.timeoutlen = 200
  expect(vim.opt.leader).toBe(",")
  expect(vim.opt.timeoutlen).toBe(200)
  expect(() => {
    api.opt.tabwidth = 0
  }).toThrow("Invalid Vim tabwidth")
  expect(assertActive).toHaveBeenCalled()
})

test("a cached VimApi follows replacement of the host Vim instance", () => {
  const first = new Vim()
  const { api, host } = setup(first)
  const second = new Vim({ opt: { leader: "," } })
  host.vim = second
  expect(api.opt).toBe(second.opt)
  api.opt.leader = ";"
  expect(second.opt.leader).toBe(";")
  expect(first.opt.leader).toBe("\\")
})

test("opt supplies defaults without an active Vim and still checks plugin lifetime", () => {
  const { api, assertActive } = setup()
  expect(api.opt).toEqual(defaultVimOpt)
  assertActive.mockImplementation(() => {
    throw new Error("Plugin is inactive")
  })
  expect(() => api.opt).toThrow("Plugin is inactive")
})

test("plugin opt exposes live clipboard and initial-mode policies", () => {
  const vim = new Vim()
  const { api } = setup(vim)
  api.opt.clipboard = "unnamedplus"
  api.opt.initialmode = "insert"
  api.opt.linebreak = true
  expect(vim.opt.clipboard).toBe("unnamedplus")
  expect(vim.opt.initialmode).toBe("insert")
  expect(vim.controller().viewOptions?.wrap).toBe("word")
})
