// oxlint-disable sort-keys

import type { Cli } from "../cli.ts"

import { defineCommand } from "citty"
import { Doctor } from "../core/doctor.ts"

export function doctorCommand(cli: Cli) {
  return defineCommand({
    meta: {
      name: "doctor",
      description: "Run health checks.",
    },
    run: () => cli.run(() => run(cli)),
  })
}

async function run(cli: Cli): Promise<void> {
  const ctx = cli.ctx
  await ctx.plugins.load()
  const doctor = new Doctor(ctx)

  const ret = await doctor.check()

  const reporter = await ctx.reporter()
  await reporter.append(() => doctor.widget(ret))
}
