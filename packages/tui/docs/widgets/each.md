# each

Render a reactive list. Use a stable key to preserve the widgets for an item as the list changes.

## Example

```ts
import { each } from "@zaly/tui/widgets/each"
import { text } from "@zaly/tui/widgets/text"

each({
  items: [{ id: 1, title: "Review changes" }],
  key: (item) => item.id,
  children: (item) => text(item.title),
})
```

<!-- widget-reference:start -->
## Props

```ts
export type EachProps<T extends readonly unknown[], N extends Node> = {
  items: Reactive<T>
  children: (item: T[number], idx: Accessor<number>) => N | N[]
  key?: (item: T[number]) => unknown
}
```

| Name | Type | Description |
| --- | --- | --- |
| `items` | `Reactive<T>` |  |
| `children` | `(item: T[number], idx: Accessor<number>) => N \| N[]` |  |
| `key?` | `(item: T[number]) => unknown` |  |
<!-- widget-reference:end -->
