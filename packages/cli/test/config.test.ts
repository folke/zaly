import type { ArgsDef } from "citty"
import type { CliArgsRaw } from "../src/types.ts"

import { parseArgs } from "citty"
import { describe, expect, test } from "vitest"
import { Cli, mainCommand } from "../src/cli.ts"

async function resolveConfig(args: string[]) {
  const cmd = mainCommand()
  const argsDef = (await (typeof cmd.args === "function" ? cmd.args() : cmd.args)) as ArgsDef
  const parsed = parseArgs(args, argsDef)
  const cli = new Cli()
  try {
    await cli.setup(parsed as unknown as CliArgsRaw)
    return cli.ctx.flags
  } finally {
    await cli.ctx.stop()
  }
}

describe("resolveConfig", () => {
  test("--thinking is an alias for --reasoning", async () => {
    const a = await resolveConfig(["--reasoning", "high"])
    const b = await resolveConfig(["--thinking", "low"])
    expect(a.reasoning).toBe("high")
    expect(b.reasoning).toBe("low")
  })

  test("yolo defaults to false; --yolo coerces to true", async () => {
    const defaults = await resolveConfig([])
    const explicit = await resolveConfig(["--yolo"])
    expect(defaults.yolo).toBeFalsy()
    expect(explicit.yolo).toBe(true)
  })

  describe("--tools parsing", () => {
    test("undefined → undefined (caller falls back to defaults)", async () => {
      const cfg = await resolveConfig([])
      expect(cfg.tools).toBeUndefined()
    })

    test("comma-separated values get split + trimmed", async () => {
      const cfg = await resolveConfig(["--tools", "read, write,exec "])
      expect(cfg.tools).toEqual(["read", "write", "exec"])
    })

    test("empty / whitespace-only input collapses to undefined", async () => {
      const empty = await resolveConfig(["--tools", ""])
      const whitespace = await resolveConfig(["--tools", " , ,  "])
      expect(empty.tools).toBeUndefined()
      expect(whitespace.tools).toBeUndefined()
    })
  })

  test.each(["-p", "--prompt"])("%s sets the non-interactive prompt", async (flag) => {
    const cfg = await resolveConfig([flag, "Test prompt"])
    expect(cfg.prompt).toBe("Test prompt")
  })
})
