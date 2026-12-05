import type { Theme } from "@zaly/tui"
import type { PickerItem } from "@zaly/tui/widgets/picker"
import type { Select } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { createRef } from "@zaly/tui"

type ThemeItem = PickerItem & { theme: Theme; id: string }

export async function pickTheme(app: App) {
  const themes = await app.ctx.themes()
  const list = await themes.list()
  const items: ThemeItem[] = list
    .map((t) => ({
      id: t.id,
      // name: t.name ?? t.id,
      text: t.name ?? t.id,
      theme: t,
    }))
    .toSorted((a, b) => a.text.localeCompare(b.text))

  const current = themes.active
  const ret = await app.pick({
    active: items.findIndex((i) => i.id === current.id),
    items,
    ref: createRef<Select<ThemeItem>>(undefined, {
      onSet: (select) => {
        select.on("changed", async ({ item }) => {
          if (!item) return
          if (item.theme.id === "system") item.theme = await themes.load(item.id)
          themes.active = item.theme
        })
      },
    }),
    reverse: true,
    sort: true,
  })
  let next = ret?.theme ?? current
  if (next.id === "system") next = await themes.load(next.id)
  themes.active = next
  if (!ret) return
  await app.ctx.config.update({ ui: { theme: next.id } })
  return next.id
}
