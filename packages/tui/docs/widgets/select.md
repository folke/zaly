# select

A windowed list with keyboard navigation and optional position counter.

## Example

```ts
import { select } from "@zaly/tui/widgets/select"

const list = select({
  items: [{ text: "Review changes" }, { text: "Run tests" }],
  maxHeight: 8,
})

list.on("accept", ({ item }) => console.log(item.text))
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `items` | `Reactive<readonly T[]>` | Items to show. Accepts a signal accessor so the list can be driven from reactive state (filtered results, search, etc.). |
| `active?` | `number` | Index of the highlighted row. Defaults to 0; clamped on render. |
| `maxHeight?` | `Reactive<number>` | Row budget, including the counter when shown. At least one item row is kept visible, so the minimum is two rows with the counter. The window slides to keep `active` in view. |
| `counter?` | `boolean` | Show a `(active+1 / total)` footer as an extra row when items don't fit. `undefined` (default) auto-shows when needed; `false` disables, `true` forces on. |
| `width?` | `Size` | Render width. Defaults to `fill`. |
| `labelWidth?` | `number` | Width of the label column for the default renderer. Defaults to the widest visible label, capped to half the row width. Ignored when `render` is set. |
| `render?` | `Reactive<OptionRender<T> \| undefined>` | Per-item renderer. When omitted, the default two-column layout uses `name ?? text` as the label and `desc` as the right-column hint. |
| `reverse?` | `boolean` |  |
| `more?` | `boolean` | Whether there are more items available than are currently shown. This is a hint for the default renderer to show a "more" indicator in the counter. |

## Events

| Name | Type | Description |
| --- | --- | --- |
| `complete` | `{ item: T }` | Fired when the user completes the active item. Payload is the item. |
| `accept` | `{ item: T }` | Fired when the user picks the active item. Payload is the item. |
| `close` | `{}` | Fired when the user closes the select (esc). |
| `changed` | `{ active: number; item?: T }` |  |

## Actions

| Action | Description | Command | Default keys |
| --- | --- | --- | --- |
| `select.accept` | select the active item | — | `enter` (non-Vim), `<enter>` (normal, insert, visual, operator) |
| `select.close` | close | — | `esc` (non-Vim), `<Esc>` (normal) |
| `select.complete` | complete the active item | — | `tab` (non-Vim), `<tab>` (normal, insert, visual, operator) |
| `select.first` | jump to the first item | — | `home` (non-Vim), `<home>` (normal, insert, visual, operator) |
| `select.last` | jump to the last item | — | `end` (non-Vim), `<end>` (normal, insert, visual, operator) |
| `select.next` | move to the next item | — | `down` (non-Vim), `j` (normal), `<Down>` (normal, insert) |
| `select.page-down` | move down one page | — | `pagedown` (non-Vim), `ctrl-d` (non-Vim), `<PageDown>` (normal, insert) |
| `select.page-up` | move up one page | — | `pageup` (non-Vim), `ctrl-u` (non-Vim), `<PageUp>` (normal, insert) |
| `select.prev` | move to the previous item | — | `up` (non-Vim), `k` (normal), `<Up>` (normal, insert) |
<!-- widget-reference:end -->

## Notes

The tables list select-specific props and events. Shared styling props and base
node events are also available. For a complete dialog instead of a standalone
list, use [`api.ui.pick()`](/reference/plugin-api#api-ui-pick).
