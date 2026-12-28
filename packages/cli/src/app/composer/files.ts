import type { ReadTool } from "@zaly/agent"
import type { ComposerPlugin, ComposerSubmitCtx } from "../composer.ts"

export type FileRef = {
  ref: string
  path: string
  from?: number
  to?: number
}

export class FilesComposer implements ComposerPlugin {
  name = "files"

  async submit(_value: string, ctx: ComposerSubmitCtx): Promise<void> {
    if (!ctx.message) return
    const refs = new Map<string, FileRef>()

    const CONTEXT = 3

    const { normPath, safeStatAsync } = await import("@zaly/shared")

    for (const part of ctx.document?.lines.flat() ?? []) {
      if (part.type !== "object" || part.data.kind !== "file-ref") continue
      const data = part.data.data
      if (typeof data?.path !== "string") continue
      const path = normPath(ctx.cwd, data.path)
      const ref: FileRef = {
        from: typeof data.from === "number" ? data.from : undefined,
        path,
        ref: part.data.text,
        to: typeof data.to === "number" ? data.to : undefined,
      }
      // oxlint-disable-next-line no-await-in-loop
      const s = await safeStatAsync(path)
      if (!s?.isFile()) continue
      const entry = { ...ref, path }
      refs.set(JSON.stringify([path, ref.from, ref.to]), entry)
    }

    if (refs.size > 0) {
      ctx.message.meta ??= {}
      ctx.message.meta.fileRefs = [...refs.values()]
    }

    await Promise.all(
      [...refs.values()].map(async (ref) => {
        const { path, from, to } = ref

        let offset: number | undefined
        let limit: number | undefined

        if (from !== undefined) {
          if (to === undefined) {
            offset = Math.max(1, from - CONTEXT)
            limit = CONTEXT * 2 + 1
          } else {
            const start = Math.min(from, to)
            const end = Math.max(from, to)
            offset = start
            limit = end - start + 1
          }
        }

        const toolUse = await ctx.agent.useTool<ReadTool>(
          "read",
          { limit, offset, path },
          "File references from the previous user message were read automatically",
          { visible: false }
        )
        ctx.extra.push(...toolUse.messages)
      })
    )
  }
}
