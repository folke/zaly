import type { Theme } from "@zaly/tui"
import type { PickerItem } from "@zaly/tui/widgets/picker"
import type { Select } from "@zaly/tui/widgets/select"
import type { App } from "./app.ts"

import { createRef, untrack } from "@zaly/tui"

type ThemeItem = PickerItem & { theme: Theme; id: string }

export async function pickTheme(app: App) {
  const themes = await app.ctx.themes()
  const items: ThemeItem[] = themes
    .map((t) => ({
      id: t.id,
      // name: t.name ?? t.id,
      text: t.name ?? t.id,
      theme: t,
    }))
    .toSorted((a, b) => a.text.localeCompare(b.text))

  const current = untrack(() => app.renderer.theme)
  const ret = await app.pick({
    active: items.findIndex((i) => i.id === current.id),
    items,
    ref: createRef<Select<ThemeItem>>(undefined, {
      onSet: (select) => {
        select.on("changed", async ({ item }) => {
          if (!item) return
          app.renderer.theme = item.theme
        })
      },
    }),
    reverse: true,
    sort: true,
  })
  app.renderer.theme = ret?.theme ?? current
  if (!ret) return
  await app.ctx.config.update({ ui: { theme: ret.id } })
  return ret.id
}
