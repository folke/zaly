import type { FindOptions } from "@zaly/shared/find"
import type { Progressive } from "../../core/reactive.ts"
import type { EditingObjectRenderer } from "../../input/edit.ts"
import type { AcceptFn, CompletionSource } from "../autocomplete.ts"
import type { PickerItem } from "../picker.ts"

import { normPath } from "@zaly/shared"
import { createIterable, signal } from "../../core/reactive.ts"
import { fileUrl, hyperlink } from "../../style/ansi.ts"

export interface FilesSourceOptions extends FindOptions {
  /** Base directory relative queries resolve against. Default:
   *  `process.cwd()`. */
  cwd?: string
  /** Trigger regex. Default: `/(?<=^|\s)@/` — `@` preceded by start-of-
   *  string or whitespace. Lookbehind keeps `match.start` on the `@`
   *  itself so the leading space isn't eaten on insertion. */
  trigger?: RegExp
  /** Prefix prepended to accepted values so the trigger character stays
   *  in the input after a pick (letting users keep typing to drill into
   *  subdirectories). Default: `"@"` — matches the default trigger.
   *  When customizing `trigger`, set this to the character your trigger
   *  represents. */
  prefix?: string
  refreshInterval?: number
}

type File = PickerItem & { file: string }

export const renderFileRef: EditingObjectRenderer = (object, { style }) => {
  if (object.type !== "custom" || object.kind !== "file-ref") return
  const target = object.data?.path
  if (typeof target !== "string") return
  return style.mdLink(hyperlink(fileUrl(target), object.text))
}

/** Completion source for files. Uses `@zaly/shared/find` under the hood, so
 * supports all the same options and respects .gitignore by default. */
export function filesSource(opts: FilesSourceOptions = {}): CompletionSource<File> {
  const cwd = normPath(opts.cwd)
  const trigger = opts.trigger ?? /(?<=^|\s)@/
  const prefix = opts.prefix ?? "@"
  let results: Progressive<readonly File[]> | undefined
  const [gen, setGen] = signal(0)
  let lastRefresh = 0
  const insert: AcceptFn<File> = (item) => {
    // Directories remain editable queries; selected files become atomic references.
    const v = item.file
    if (v.endsWith("/")) return `${prefix}${v}`
    return {
      lines: [
        [
          {
            data: {
              data: { path: normPath(cwd, v) },
              kind: "file-ref",
              text: `${prefix}${v}`,
              type: "custom",
            },
            id: 0,
            type: "object",
          },
          { text: " ", type: "text" },
        ],
      ],
    }
  }
  return {
    accept: insert,
    allowSpaces: true,
    get complete() {
      const now = performance.now()
      if (!results?.loading() && now - lastRefresh > (opts.refreshInterval ?? 10_000)) {
        setGen((g) => g + 1) // Refresh results
        lastRefresh = now
      }
      return (results ??= createIterable<File>(async function* iterFiles() {
        gen() // Re-run when `gen` changes
        const { find } = await import("@zaly/shared/find")
        for await (const f of find({ ...opts, cwd })) {
          const ff = Array.isArray(f) ? f : [f]
          yield ff.map((file) => ({ file, text: file }))
        }
      }))
    },
    insert,
    triggers: [trigger],
  }
}
