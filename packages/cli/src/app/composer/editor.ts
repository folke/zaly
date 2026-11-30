import type { Message } from "@zaly/ai"
import type { App } from "../app.ts"

import { defaultEditor } from "@zaly/config"
import { toError } from "@zaly/shared"
import { shellSplit } from "@zaly/shared/shell"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "pathe"

export async function editDraft(app: App, draft: string): Promise<string | undefined> {
  const env = app.ctx.userEnv
  const configured = app.config.user.$.editor?.trim()
  const command = configured === "" ? defaultEditor(env) : (configured ?? defaultEditor(env))
  if (!command) {
    app.notify(
      "No editor configured. Set `editor` in your user config, or set `$EDITOR` or `$VISUAL`.",
      {
        level: "warn",
      }
    )
    return
  }

  let dir: string | undefined
  try {
    const [exe, ...args] = await shellSplit(command)
    if (!exe) throw new Error("Empty editor command")
    if (
      /^code(?:-insiders)?(?:\.exe|\.cmd)?$/i.test(basename(exe)) &&
      !args.includes("--wait") &&
      !args.includes("-w")
    )
      args.unshift("--wait")
    dir = await mkdtemp(join(tmpdir(), "zaly-edit-"))
    const path = join(dir, "draft.md")
    const reference = recentConversation(app.agent.messages)
    const includeReference = reference !== "" && !REFERENCE_MARKER.test(draft)
    const contents = includeReference ? `${draft.trimEnd()}\n\n${MARKER}\n\n${reference}\n` : draft
    await writeFile(path, contents, { mode: 0o600 })
    await app.renderer.withTerminal(() => runEditor(exe, [...args, path], env))
    const edited = await readFile(path, "utf8")
    return (includeReference ? readDraft(edited) : edited).trimEnd()
  } catch (error) {
    app.notify(`Could not edit the draft: ${toError(error).message}`, { level: "warn" })
  } finally {
    if (dir) await rm(dir, { force: true, recursive: true }).catch(() => {})
  }
}

const MARKER =
  "# ------------------------ Anything below this line is for reference only ------------------------"
const REFERENCE_MARKER = new RegExp(`(?:^|\\r?\\n)${MARKER}(?=\\r?\\n|$)`)
const MAX_MESSAGES = 6
const MAX_REFERENCE_CHARS = 12_000

function recentConversation(messages: readonly Message[]): string {
  const sections: string[] = []
  let remaining = MAX_REFERENCE_CHARS
  for (let i = messages.length - 1; i >= 0 && sections.length < MAX_MESSAGES; i--) {
    const message = messages[i]
    if (message.hidden || (message.role !== "user" && message.role !== "assistant")) continue
    const content =
      typeof message.content === "string"
        ? message.content
        : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n")
    if (!content.trim()) continue
    // Quoting the delimiter in a conversation must not create a second draft boundary.
    const text = content.replaceAll(
      new RegExp(REFERENCE_MARKER, "g"),
      (line) => `${line.slice(0, -MARKER.length)}\\${MARKER}`
    )
    const heading = message.role === "user" ? "## User\n\n" : "## Assistant\n\n"
    const budget = remaining - heading.length - (sections.length ? 2 : 0)
    if (budget < 2) break
    if (text.length > budget) {
      sections.push(`${heading}${text.slice(0, budget - 1).replace(/[\uD800-\uDBFF]$/, "")}…`)
      break
    }
    sections.push(heading + text)
    remaining = budget - text.length
  }
  return sections.join("\n\n")
}

function readDraft(edited: string): string {
  const parts = edited.split(REFERENCE_MARKER)
  if (parts.length > 2) {
    throw new Error("Conversation marker was duplicated; the original draft was kept")
  }
  return parts[0]
}

const ignoreInterrupt = () => {}

async function runEditor(exe: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  // The terminal sends Ctrl+C to both processes; the editor owns it during handoff.
  process.on("SIGINT", ignoreInterrupt)
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(exe, args, { env, stdio: "inherit" })
      child.once("error", reject)
      child.once("exit", (code, signal) => {
        if (code === 0) resolve()
        else reject(new Error(`Editor exited with ${signal ?? `status ${code}`}`))
      })
    })
  } finally {
    process.off("SIGINT", ignoreInterrupt)
  }
}
