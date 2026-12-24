import type { Plugin } from "../src/host/plugin.ts"

import { Vim } from "@zaly/tui/vim"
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
  expect(api.opt).toBe(vim.opts)
  api.opt.leader = ","
  api.opt.timeoutlen = 200
  expect(vim.opts.leader).toBe(",")
  expect(vim.opts.timeoutlen).toBe(200)
  expect(() => {
    api.opt.tabWidth = 0
  }).toThrow("Invalid Vim tabWidth")
  expect(assertActive).toHaveBeenCalled()
})

test("a cached VimApi follows replacement of the host Vim instance", () => {
  const first = new Vim()
  const { api, host } = setup(first)
  const second = new Vim({ leader: "," })
  host.vim = second
  expect(api.opt).toBe(second.opts)
  api.opt.leader = ";"
  expect(second.opts.leader).toBe(";")
  expect(first.opts.leader).toBe(" ")
})

test("opt supplies defaults without an active Vim and still checks plugin lifetime", () => {
  const { api, assertActive } = setup()
  expect(api.opt).toEqual({
    expandTab: false,
    joinSpaces: false,
    leader: " ",
    shiftRound: false,
    shiftWidth: 0,
    tabWidth: 4,
    timeoutlen: 1000,
    wrap: "word",
  })
  assertActive.mockImplementation(() => {
    throw new Error("Plugin is inactive")
  })
  expect(() => api.opt).toThrow("Plugin is inactive")
})
