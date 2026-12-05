import { runMain } from "citty"
import { mainCommand } from "./cli.ts"

process.title = "zaly"

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  await runMain(mainCommand(), { rawArgs: [...argv] })
}
