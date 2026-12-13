# picker

Build a searchable select or tree. For a complete plugin dialog, use [`api.ui.pick()`](/reference/plugin-api#api-ui-pick).

## Example

```ts
import { picker } from "@zaly/tui/widgets/picker"

picker({ items: [{ text: "Review changes" }], pattern: "review" })
```

<!-- widget-reference:start -->
## Props: PickerSelectProps

```ts
export type PickerSelectProps<T extends PickerItem = PickerItem> = PickerBaseProps<T> &
  Omit<SelectState<T>, "items"> & {
    items: Reactive<SearchItems<T>>
    tree?: never
  }
```

| Name | Type | Description |
| --- | --- | --- |
| `items` | `Reactive<SearchItems<T>>` |  |
| `tree?` | `never` |  |

## Props: PickerTreeProps

```ts
export type PickerTreeProps<T extends TreeItem = TreeItem> = PickerBaseProps<T> &
  TreeProps<T> & {
    items?: never
  }
```

| Name | Type | Description |
| --- | --- | --- |
| `items?` | `never` |  |
<!-- widget-reference:end -->
