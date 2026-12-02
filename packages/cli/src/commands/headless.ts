import type { Context } from "../context.ts"

import { createAgent, Skills } from "@zaly/agent"
import { justText } from "@zaly/ai"
import { hasColors } from "@zaly/shared/env"

export async function run(ctx: Context): Promise<void> {
  const prompt = await ctx.prompt()
  if (!prompt.trim())
    throw new Error(
      "No prompt provided for non-interactive mode.\nPipe input or pass `--prompt <text>`"
    )

  if (ctx.flags.session !== undefined)
    throw new Error(
      "Non-interactive mode starts a fresh session and cannot be used with --session."
    )

  const config = ctx.config
  const settings = config.$
  const id = ctx.flags.model ?? settings.model ?? config.state.$.lastModel
  if (!id) throw new Error("No model selected. Pass --model <provider/model>.")

  const models = await ctx.models()
  const model = await models.load({ apiKey: ctx.flags.apiKey, id })
  const cwd = ctx.flags.cwd ?? config.paths.cwd
  const [tools, prompts, skills] = await Promise.all([
    ctx.tools().then((collection) => collection.load(settings.tools)),
    ctx.prompts(),
    Skills.load({ paths: settings.skills.enabled ? await config.resources.skills() : [] }),
  ])
  const agent = await createAgent({
    auth: () => ctx.auth(),
    bash: settings.system.bash,
    compaction: settings.compaction,
    cwd,
    env: { ...ctx.systemEnv, ...settings.bash.env },
    loadModel: (modelId) => models.load(modelId),
    logger: ctx.logger.child("agent"),
    mask: settings.masking,
    model,
    permissions: {
      ...settings.permissions,
      preset: ctx.flags.permission ?? (ctx.flags.yolo ? "yolo" : settings.permissions.preset),
      projectConfigDir: config.project.dir,
      root: config.paths.root,
    },
    request: { reasoning: ctx.flags.reasoning ?? settings.reasoning },
    search: settings.search,
    skills,
    tools,
  })

  try {
    const rendered = await prompts.render({ cwd, model, session: agent.session })
    agent.ctx.prompt = rendered.map((p) => p.text)

    const plain = new Set(["text", "txt", "plain", "plaintext"])

    let format = ctx.flags.format?.trim().toLowerCase()
    if (["md", "markdown"].includes(format ?? "")) format = undefined
    else if (format && plain.has(format)) format = "text"

    const notif: string[] = [
      "Running prompt in non-interactive mode, so the agent will not ask for clarifications.",
    ]
    if (format === "json") notif.push("Expecting a JSON object or list as the response.")
    else if (format) notif.push(`Expecting a \`${format}\` formatted response.`)
    agent.notify("headless", notif.join("\n"))

    agent.send({ content: prompt, role: "user" }, { run: false })
    const kind = await agent.run()
    if (kind !== "natural") {
      throw agent.lastStop?.error ?? new Error(agent.lastStop?.reason ?? `Agent stopped: ${kind}`)
    }
    const reply = agent.messages.findLast((msg) => msg.role === "assistant")
    const content = reply?.content
    const text = justText(content ?? "").trim()

    const render = async (str: string, lang?: string) => {
      if (!str.trim()) return
      if (hasColors && lang !== "text") {
        // render as markdown
        if (!lang) return ctx.log(str)

        // Render code block with syntax highlighting
        const { codeToAnsi, shikiTheme } = await import("@zaly/tui")
        const theme = await ctx.theme()
        str = await codeToAnsi(str, lang, { theme: shikiTheme(theme) })
      }
      // Write directly to stdout to prevent loggers from adding extra indent or formatting
      process.stdout.write(str.endsWith("\n") ? str : `${str}\n`)
    }

    if (format && format !== "text") {
      const { shikiLangs } = await import("@zaly/tui")
      const langs = await shikiLangs()

      const lang = (l?: string) => {
        if (!l) return undefined
        l = langs.get(l) ?? l
        return plain.has(l) ? undefined : l
      }

      // Normalize the requested format to a known language identifier, if possible
      format = lang(format)

      const blocks = parseCodeBlocks(text)
      const block =
        blocks.find((b) => lang(b.lang) === format) ??
        blocks.find((b) => format?.startsWith("json") && lang(b.lang) === "json") ??
        blocks.find((b) => lang(b.lang) === undefined)
      let code = block?.code ?? text

      // code is "valid" if:
      // - we found a code block that matches the requested format, or
      // - there was a block with no language specified, or
      // - there was a plain-text block, or
      // - there were no code blocks at all (in which case we just use the whole text), or
      // - the format was validated (only for json)
      let valid = !!block || !blocks.length

      // validate and repair JSON
      if (format === "json") {
        const { parseJson } = await import("@zaly/ai")
        const parsed = /[[{]/.test(code) ? await parseJson(code) : undefined
        if (parsed?.success && parsed.data !== null && typeof parsed.data === "object") {
          code = JSON.stringify(parsed.data, undefined, 2)
          valid = true
        } else {
          process.stderr.write(`${text.trimEnd()}\n`)
          throw new Error(`Agent did not return a valid JSON object or list`)
        }
      }

      // Only render if:
      // - we found a code block that matches the requested format, or
      // - there was a block with no language specified, or
      // - there were no code blocks at all (in which case we just render the whole text)
      if (valid) {
        await render(code, lang(format) ?? format)
        return
      }
    }

    await render(text, format === "text" ? "text" : undefined)
  } finally {
    await agent.dispose()
    await agent.session.close()
  }
}

export function parseCodeBlocks(str: string): { code: string; lang?: string }[] {
  const blocks: { code: string; lang?: string }[] = []
  let fence: { marker: string; length: number; indent: number; lang?: string } | undefined
  let lines: string[] = []

  for (const line of str.split(/\r?\n/)) {
    const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line)

    if (!fence) {
      if (!match) continue
      const [, indent, marker, info] = match
      if (marker.startsWith("`") && info.includes("`")) continue
      fence = {
        indent: indent.length,
        lang: info.trim().split(/\s+/, 1)[0].toLowerCase() || undefined,
        length: marker.length,
        marker: marker[0],
      }
      lines = []
      continue
    }

    if (
      match &&
      match[2].startsWith(fence.marker) &&
      match[2].length >= fence.length &&
      /^[ \t]*$/.test(match[3])
    ) {
      const code = lines.join("\n")
      blocks.push(fence.lang ? { code, lang: fence.lang } : { code })
      fence = undefined
    } else {
      const indent = /^ */.exec(line)![0].length
      lines.push(line.slice(Math.min(indent, fence.indent)))
    }
  }

  return blocks
}
