import type { MetaPart, TextPart, ToolContext } from "@zaly/ai"

import { AiError, defineTool, Type } from "@zaly/ai"
import { normPath } from "@zaly/shared"
import { find, FindError } from "@zaly/shared/find"
import { cleanTextTui } from "@zaly/shared/text"
import { searchPaths } from "../permissions/rg.ts"
import { truncate } from "../utils/truncate.ts"

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 1000

export type FindTool = typeof findTool
export type FindToolMeta = {
  cwd: string
  glob: string | string[]
  matches: number
  truncated: boolean
}

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const findTool = defineTool({
  name: "find",
  desc:
    "Find files using ripgrep (rg --files). `glob` is a filename/path glob, " +
    "array of globs, or plain substring; empty, `*`, or `**/*` lists all files. " +
    "Includes hidden files and respects .gitignore by default. Does not follow directory symlinks; " +
    "prefer this over bash find for file discovery.",
  parallel: true,
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      glob: Type.Optional(
        Type.Union([Type.String(), Type.Array(Type.String())], {
          default: "",
          description:
            "Filename/path glob, array of globs, or plain substring. Empty, `*`, or `**/*` lists all files.",
        })
      ),
      paths: Type.Optional(
        Type.Array(Type.String(), {
          description: "Optional directories to search, relative to cwd or absolute.",
        })
      ),
      hidden: Type.Optional(
        Type.Boolean({
          default: true,
          description: "Include files in hidden directories and dotfiles.",
        })
      ),
      ignore: Type.Optional(
        Type.Boolean({ default: true, description: "Respect .gitignore/.ignore rules." })
      ),
      limit: Type.Optional(
        Type.Integer({
          default: DEFAULT_LIMIT,
          description: "Maximum paths to keep inline.",
          maximum: MAX_LIMIT,
          minimum: 1,
        })
      ),
    }),

  async call(
    args,
    ctx: ToolContext
  ): Promise<{ content: (MetaPart | TextPart)[]; meta: FindToolMeta }> {
    const cwd = normPath(ctx.cwd, ".")

    const limit = args.limit ?? DEFAULT_LIMIT
    const result: string[] = []
    let warning: FindError | undefined
    try {
      const search = await searchPaths(ctx, args.paths)
      for await (const batch of find({
        ...args,
        ...search,
        backend: "rg",
        limit: limit + 1,
        pattern: args.glob,
        signal: ctx.signal,
      })) {
        result.push(...batch)
      }
    } catch (error) {
      if (!(error instanceof FindError) || error.code !== "FIND_FAILED" || !result.length) {
        throw AiError.from(error)
      }
      warning = error
    }

    const summary = truncate(result.join("\n"), {
      maxLines: limit,
      strategy: "head",
    })

    const truncated = summary.truncated
    const meta: FindToolMeta = {
      cwd,
      glob: args.glob ?? "",
      matches: summary.origLines,
      truncated,
    }

    const parts: (MetaPart | TextPart)[] = []
    if (warning) {
      parts.push({ data: { error: warning.data, incomplete: true }, tag: "find", type: "meta" })
    }
    parts.push({ text: summary.text || "No files found.", type: "text" })
    if (warning) {
      parts.push({
        text: `Warning: Search incomplete.\n${cleanTextTui(warning.message)}`,
        type: "text",
      })
    }
    return { content: parts, meta }
  },
})
