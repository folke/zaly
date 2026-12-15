import type { Logger } from "@zaly/shared/logger"

export async function sandboxHealth(logger: Logger): Promise<void> {
  const { sandboxHealth: h } = await import("./utils/sandbox.ts")
  await h(logger)
}
