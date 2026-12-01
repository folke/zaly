import type { PermissionRequest, Suggestion } from "@zaly/agent"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { cleanText } from "@zaly/shared/text"
import { text } from "@zaly/tui/widgets/text"
import { bubble } from "../widgets/bubble.ts"

export async function allow(req: PermissionRequest, app: App): Promise<boolean> {
  const items: (Option & { value: boolean | Suggestion })[] = []
  items.push({ text: "Deny", value: false })
  items.push({ text: req.desc === undefined ? "Allow once" : "Allow for this turn", value: true })
  for (const s of req.suggestions ?? []) {
    items.push({
      text: `Always allow ${s.access.kind} access to ${cleanText(s.access.path)} for this project`,
      value: s,
    })
  }

  const title = cleanText(req.ask)
  const details = () =>
    bubble(
      { box: { padding: [1, 0] }, type: "permission" },
      text(cleanText(req.access.path)),
      ...(req.desc ? [text(`Agent's reason: ${cleanText(req.desc)}`)] : [])
    )

  const ret = await app.pick<(typeof items)[number]>({ details, items, title })
  if (ret === undefined || ret.value === false) return false
  if (ret.value !== true) {
    const { kind, path } = ret.value.access
    await app.ctx.config.update((prev) => {
      const permissions = prev?.permissions
      const rules = permissions?.[kind]
      return {
        ...prev,
        permissions: {
          ...permissions,
          [kind]: { ...rules, allow: [...new Set([...(rules?.allow ?? []), path])] },
        },
      }
    }, "project")
    app.agent.ctx.invalidate("permissions")
  }
  return true
}
