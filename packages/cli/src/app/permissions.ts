import type { PermissionRequest, Suggestion } from "@zaly/agent"
import type { Option } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { text } from "@zaly/tui/widgets/text"
import { bubble } from "../widgets/bubble.ts"

export async function allow(req: PermissionRequest, app: App): Promise<boolean> {
  const items: (Option & { value: boolean | Suggestion })[] = []
  items.push({ text: "Allow", value: true })
  items.push({ text: "Deny", value: false })
  for (const s of req.suggestions ?? []) {
    items.push({
      text: `Allow ${s.access.kind} access to ${s.access.path} for this session`,
      value: s,
    })
  }

  const title = req.ask
  const details = () =>
    bubble({ box: { padding: [1, 0] }, type: "permission" }, text(req.access.path))

  const ret = await app.pick<(typeof items)[number]>({ details, items, title })
  if (ret === undefined || ret.value === false) return false
  if (ret.value !== true) {
    const perms = await app.agent.ctx.permissions()
    perms.grant(ret.value.access)
  }
  return true
}
