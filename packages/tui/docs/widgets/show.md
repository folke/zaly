# show

Render conditional fragments. Deselected branches are disposed; branches that remain selected keep their widgets. `fragment(...children)` groups nodes without adding a layout box.

## Example

```ts
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"

show({ when: true, children: () => text("Ready") })
```

<!-- widget-reference:start -->
## Props: ShowBranch

```ts
export type ShowBranch = {
  when: Reactive<unknown>
} & (
  | { children: ShowChildren; fallback: ShowChildren }
  | { children: ShowChildren; fallback?: never }
  | { children?: never; fallback: ShowChildren }
)
```

| Name | Type | Description |
| --- | --- | --- |
| `when` | `Reactive<unknown>` |  |

## Props: ShowGuard

```ts
export type ShowGuard = { guard: Reactive<unknown> }
```

| Name | Type | Description |
| --- | --- | --- |
| `guard` | `Reactive<unknown>` |  |
<!-- widget-reference:end -->
