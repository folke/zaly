import type { PermissionRequest, Suggestion } from "@zaly/agent"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { prettyPath } from "@zaly/shared"
import { cleanText } from "@zaly/shared/text"
import { fileUrl, hyperlink } from "@zaly/tui/ansi"
import { box } from "@zaly/tui/widgets/box"
import { spinner } from "@zaly/tui/widgets/spinner"
import { text } from "@zaly/tui/widgets/text"
import { dirname, isAbsolute, relative } from "pathe"

export async function allow(req: PermissionRequest, app: App): Promise<boolean> {
  const items: (Option & { value: boolean | Suggestion })[] = []
  items.push({ text: "Deny", value: false })
  items.push({ text: req.desc === undefined ? "Allow once" : "Allow for this turn", value: true })
  for (const s of req.suggestions ?? []) {
    items.push({
      text:
        s.access.kind === "bash"
          ? "Always allow Bash in this project"
          : `Always allow ${s.access.kind} access to ${cleanText(s.access.path)} for this project`,
      value: s,
    })
  }

  const title = cleanText(req.ask)
  const reqPath = cleanText(req.access.path)
  const details = () =>
    box(
      { flexDirection: "row", gap: 1, padding: [1, 1], width: "fill" },
      spinner({ color: "warn", frames: "circle" }),
      text((ctx) =>
        req.access.kind === "network"
          ? ctx.style.accent(reqPath)
          : ctx.style.mdLink(hyperlink(fileUrl(reqPath), prettyPath(reqPath)))
      ),
      ...(req.desc || req.access.kind === "bash"
        ? [
            text(cleanText(req.desc ?? req.reason), {
              style: "muted",
            }),
          ]
        : [])
    )

  const ret = await app.pick<(typeof items)[number]>({ details, items, title })
  if (ret === undefined || ret.value === false) return false
  if (ret.value !== true) {
    const { kind, path } = ret.value.access
    let rule = path
    if (kind !== "network") {
      const rel = relative(dirname(app.ctx.config.project.dir), path)
      if (!isAbsolute(rel)) {
        rule = rel.startsWith("~") ? `./${rel}` : rel || "."
      }
    }
    await app.ctx.config.update((prev) => {
      const permissions = prev?.permissions
      const rules = permissions?.[kind]
      return {
        ...prev,
        permissions: {
          ...permissions,
          [kind]: { ...rules, allow: [...new Set([...(rules?.allow ?? []), rule])] },
        },
      }
    }, "project")
    app.agent.ctx.invalidate("permissions")
  }
  return true
}
