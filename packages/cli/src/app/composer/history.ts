import type { State } from "@zaly/config"
import type { InputHistoryEntry } from "@zaly/tui/widgets/input"

import { atomicWriteFile, hash, safeStatAsync } from "@zaly/shared"
import { zalyPaths } from "@zaly/shared/paths"
import { readFile } from "node:fs/promises"
import { basename, join } from "pathe"

/** Keep history attachments independently of their original or temporary paths. */
export async function persistHistory(
  entry: InputHistoryEntry,
  directory = zalyPaths.env.state
): Promise<NonNullable<State["inputHistory"]>[number]> {
  if (typeof entry === "string") return entry
  const lines = await Promise.all(
    entry.fragment.lines.map(async (line) =>
      Promise.all(
        line.map(async (part) => {
          if (part.type !== "object") return part
          if (part.data.type === "custom") return { ...part, data: part.data }
          if (part.data.type === "paste") return { text: part.data.text, type: "text" as const }
          const attachment = part.data
          const bytes = attachment.data ?? (await readFile(attachment.path))
          const path = join(
            directory,
            "input-attachments",
            hash(bytes, 64),
            basename(attachment.path) || `attachment.${attachment.format}`
          )
          const stat = await safeStatAsync(path)
          if (stat?.size !== bytes.byteLength) await atomicWriteFile(path, bytes, { mode: 0o600 })
          const { data: _data, base64: _base64, url: _url, ...source } = attachment
          const data = { ...source, path }
          return { ...part, data }
        })
      )
    )
  )
  return { ...entry, fragment: { lines } }
}
