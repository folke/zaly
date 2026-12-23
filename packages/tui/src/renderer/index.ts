import type { Renderer, RendererOptions } from "./renderer.ts"

export type * from "./renderer.ts"
export type { OverlaySurface } from "./overlay.ts"
export type { Stream, StreamAppendOptions } from "./stream.ts"
export type { Terminal, TerminalCursor } from "./terminal.ts"
export type { UI } from "./ui.ts"

/** Factory shorthand for `new Renderer(opts)`. */
export async function createRenderer(opts: RendererOptions = {}): Promise<Renderer> {
  const { Renderer } = await import("./renderer.ts")
  return new Renderer(opts)
}
