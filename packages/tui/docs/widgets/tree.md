# tree

Display hierarchical items using a select widget. See [`select`](./select.md) for shared props, events, and actions.

## Example

```ts
import { tree } from "@zaly/tui/widgets/tree"

tree({ tree: { text: "Project", children: [{ text: "src" }] } })
```

<!-- widget-reference:start -->
## Props

```ts
export type TreeProps<T extends TreeItem = TreeItem> = Omit<SelectState<T>, "items" | "active"> & {
  tree: Reactive<T>
  /** If true, the root node will be rendered and selectable. Defaults to false. */
  root?: boolean
  active?: T | ((item: T) => boolean)
}
```

| Name | Type | Description |
| --- | --- | --- |
| `tree` | `Reactive<T>` |  |
| `root?` | `boolean` | If true, the root node will be rendered and selectable. Defaults to false. |
| `active?` | `T \| ((item: T) => boolean)` |  |
<!-- widget-reference:end -->
