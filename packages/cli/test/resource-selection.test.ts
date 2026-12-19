import { ResourceMatcher } from "@zaly/config"
import { expect, test } from "vitest"
import { compactRules, selectionFilter, toolRules } from "../src/app/resources/selection.ts"

test("saving one category leaves all unrelated categories unchanged", () => {
  const filter = {
    enabled: true,
    commands: ["**"],
    skills: ["review/**"],
    mcp: { servers: ["ha"], tools: ["ha.*"] },
  }
  const selection = new Map([
    ["commands/one.md", true],
    ["commands/two.md", false],
    ["skills/other/SKILL.md", true],
  ])
  expect(selectionFilter(filter, selection, new Set(["commands"]))).toEqual({
    ...filter,
    commands: ["one.md"],
  })
  expect(filter.commands).toEqual(["**"])
})

test("deselecting a category saves an explicit empty list", () => {
  expect(
    selectionFilter(
      { commands: ["**"] },
      new Map([["commands/one.md", false]]),
      new Set(["commands"])
    )
  ).toEqual({ commands: [] })
})

test("default-off empty selections are omitted, while default-on empty selections stay explicit", () => {
  const values = new Map([["commands/one.md", false]])
  expect(selectionFilter({ commands: [] }, values, new Set(["commands"]), false)).toEqual({})
  expect(compactRules(new Map([["ha", false]]), false)).toBeUndefined()
  expect(compactRules(new Map([["ha", false]]), true)).toEqual([])
  expect(compactRules(new Map([["ha", true]]), true)).toBeUndefined()
})

test("complete selections save only the shorter side", () => {
  expect(
    compactRules(
      new Map([
        ["one", true],
        ["two", false],
        ["three", false],
      ]),
      true
    )
  ).toEqual(["one"])
  expect(
    compactRules(
      new Map([
        ["one", false],
        ["two", true],
        ["three", true],
      ]),
      true
    )
  ).toEqual(["!one"])
})

test("readonly tool selection saves a whitelist and preserves other server selections", () => {
  const selection = new Map([
    ["ha.read", true],
    ["ha.write", false],
    ["ha.delete", false],
  ])
  const rules = toolRules(["**", "!other.private"], selection, true)
  expect(rules).toEqual(["!other.private", "!ha.*", "ha.read"])
  const matcher = new ResourceMatcher(rules)
  expect(matcher.match("ha.read")).toBe(true)
  expect(matcher.match("ha.write")).toBe(false)
  expect(matcher.match("other.read")).toBe(true)
  expect(matcher.match("other.private")).toBe(false)
})

test("mostly selected tools save a blacklist, not redundant positive entries", () => {
  const rules = toolRules(
    undefined,
    new Map([
      ["ha.a", true],
      ["ha.b", true],
      ["ha.c", false],
    ]),
    true
  )
  expect(rules).toEqual(["!ha.c"])
})

test("default-off tool edits cannot implicitly activate other namespaces", () => {
  const rules = toolRules(
    undefined,
    new Map([
      ["ha.a", false],
      ["ha.z", true],
    ]),
    false
  )
  const matcher = new ResourceMatcher(rules, { default: false })
  expect(matcher.match("ha.a")).toBe(false)
  expect(matcher.match("ha.z")).toBe(true)
  expect(matcher.match("other.tool")).toBe(false)
})

test("restoring all user tools removes a redundant explicit all-tools list", () => {
  expect(
    toolRules(
      ["!ha.*", "ha.read"],
      new Map([
        ["ha.read", true],
        ["ha.write", true],
      ]),
      true
    )
  ).toBeUndefined()
})
