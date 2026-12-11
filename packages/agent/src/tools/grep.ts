import type { MetaPart, ParamsOf, TextPart, ToolContext } from "@zaly/ai"

import { AiError, defineTool, Type } from "@zaly/ai"
import { defaultExcludes } from "@zaly/shared/find"
import { Spawn, TextStream } from "@zaly/shared/process"
import { cleanTextTui } from "@zaly/shared/text"
import { searchPaths } from "../permissions/rg.ts"
import { truncate } from "../utils/truncate.ts"

const MAX_BUFFER = 512 * 1024
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 1000
const MAX_COLUMNS = 200

export type GrepTool = typeof grepTool
export type GrepToolMeta = {
  cwd: string
  pattern: string
  truncated: boolean
  cmd: string[]
}

type GrepOptions = ParamsOf<GrepTool> & { exclude?: string[] }

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const grepTool = defineTool({
  name: "grep",
  desc:
    `Search file contents using ripgrep. Respects .gitignore by default; ` +
    "prefer this over bash grep/find for code search. Returns human-readable grouped matches with line numbers.",
  parallel: true,
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      pattern: Type.String({
        description:
          "Text or regex pattern. Uses smart case: case-insensitive unless uppercase is present.",
        minLength: 1,
      }),
      paths: Type.Optional(
        Type.Array(Type.String(), {
          description: "Optional files/directories to search, relative to cwd or absolute.",
        })
      ),
      glob: Type.Optional(
        Type.Array(Type.String(), {
          description: "Ripgrep glob filters, e.g. [`*.ts`, `!dist/**`].",
        })
      ),
      fixed_strings: Type.Optional(
        Type.Boolean({
          default: false,
          description: "Treat all patterns as literals instead of as regular expressions",
        })
      ),
      context: Type.Optional(
        Type.Integer({
          default: 0,
          description: "Context lines before/after each match. 0-20.",
          maximum: 20,
          minimum: 0,
        })
      ),
      limit: Type.Optional(
        Type.Integer({
          default: DEFAULT_LIMIT,
          description: "Maximum output lines to keep inline, including file headings and context.",
          maximum: MAX_LIMIT,
          minimum: 1,
        })
      ),
    }),

  async call(
    args,
    ctx: ToolContext
  ): Promise<{ content: (MetaPart | TextPart)[]; meta: GrepToolMeta }> {
    const search = await searchPaths(ctx, args.paths)
    const { cwd } = search
    const cmdArgs = buildRgArgs({ ...args, ...search })
    const proc = new Spawn(search.cmd, cmdArgs, {
      cwd,
      maxBuffer: MAX_BUFFER,
      signal: ctx.signal,
      stderr: new TextStream(),
      stdout: new TextStream(),
      timeout: 60_000,
    })
    const result = await proc.result.catch((error: unknown) => {
      throw new AiError({ cause: error, code: "GREP_FAILED", message: String(error) })
    })

    const text = cleanTextTui(result.stdout)
    const stderr = cleanTextTui(result.stderr).trim()
    // rg can report matches and still exit with an error for another search path.
    const failed = result.code > 1 && result.killReason !== "maxBuffer"
    if (failed && !text.trim()) {
      throw new AiError({
        code: "GREP_FAILED",
        data: { code: result.code, stderr },
        message: `${search.cmd} failed (${result.code}): ${stderr.slice(0, 500)}`,
      })
    }

    const limit = args.limit ?? DEFAULT_LIMIT
    const summary = truncate(text, {
      maxLineChars: 500,
      maxLines: limit + 1,
      strategy: "head",
    })

    const truncated = summary.truncated || result.killReason === "maxBuffer"
    const meta: GrepToolMeta = {
      cmd: [search.cmd, ...cmdArgs],
      cwd,
      pattern: args.pattern,
      truncated,
    }

    const parts: (MetaPart | TextPart)[] = []

    if (stderr || result.killReason || failed) {
      const diagnostic: Record<string, unknown> = {
        code: result.code,
        command: search.cmd,
        cwd,
        incomplete: failed || !!result.killReason,
        truncated,
      }
      if (result.killReason) diagnostic.killReason = result.killReason
      if (stderr) diagnostic.stderr = stderr.slice(0, 500)
      parts.push({ data: diagnostic, tag: "grep", type: "meta" })
    }
    parts.push({ text: summary.text || "No matches found.", type: "text" })
    if (failed) {
      const warning = `Warning: Search incomplete (rg exited with code ${result.code}).`
      parts.push({ text: stderr ? `${warning}\n${stderr.slice(0, 500)}` : warning, type: "text" })
    }
    return { content: parts, meta }
  },
})

function buildRgArgs(args: GrepOptions): string[] {
  const ret = [
    "--no-config",
    "--no-follow",
    "--color=always",
    "--heading",
    "--with-filename",
    "--line-number",
    `--max-columns=${MAX_COLUMNS}`,
    "--max-columns-preview",
    "--path-separator=/",
  ]
  const paths = args.paths?.length ? args.paths : ["."]
  const exclude = args.exclude ?? []

  if (args.fixed_strings) ret.push("--fixed-strings")
  ret.push("--smart-case", "--no-hidden")
  const context = args.context ?? 0
  if (context > 0) ret.push(`--context=${context}`)

  const globFlag = process.platform === "win32" ? "--iglob" : "--glob"
  for (const g of args.glob ?? []) ret.push(globFlag, g)
  for (const e of [...defaultExcludes(paths), ...exclude]) ret.push(globFlag, `!${e}`)

  ret.push("--", args.pattern, ...paths)
  return ret
}
