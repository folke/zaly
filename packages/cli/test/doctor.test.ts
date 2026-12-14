import type { HealthCheck } from "../src/core/doctor.ts"

import { expect, test } from "vitest"
import { CliContext } from "../src/core/ctx.ts"
import { Doctor } from "../src/core/doctor.ts"

test("Doctor keeps check order, filters quiet groups, and rolls up nested errors", async () => {
  const ctx = new CliContext()
  ctx.logger.level = "warn"
  const error = new Error("probe failed")
  const checks: HealthCheck[] = [
    {
      name: "plugin:first",
      check: async (logger) => {
        logger.warn("first finding")
        await Promise.resolve()
        logger.child("outer").child("inner").error(error)
        logger.child("quiet child").info("hidden")
      },
    },
    { name: "plugin:quiet", check: (logger) => logger.info("hidden") },
    { name: "plugin:second", check: (logger) => logger.warn("second finding") },
    {
      name: "plugin:throws",
      check: () => {
        throw error
      },
    },
  ]
  Object.defineProperty(ctx.plugins, "health", { value: checks })
  try {
    const report = await new Doctor(ctx).check()
    const groups = report.filter((group) => group.name.startsWith("plugin:"))
    expect(groups.map(({ name, level }) => [name, level])).toEqual([
      ["plugin:first", "error"],
      ["plugin:second", "warn"],
      ["plugin:throws", "error"],
    ])
    expect(groups[0].children).toMatchObject([
      { type: "check", level: "warn", msg: ["first finding"] },
      {
        name: "outer",
        level: "error",
        children: [
          {
            name: "inner",
            level: "error",
            children: [{ type: "check", level: "error", msg: [error] }],
          },
        ],
      },
    ])
    expect(groups[2].children).toEqual([{ type: "check", level: "error", msg: [error] }])
  } finally {
    await ctx.cleanup()
  }
})
