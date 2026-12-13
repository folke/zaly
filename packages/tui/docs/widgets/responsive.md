# responsive

Choose content using the renderer’s layout. Queries are tried in order; an available fallback wins when its query does not match. Put an unconditional fallback last when using multiple breakpoints.

## Example

```ts
import { responsive } from "@zaly/tui/widgets/responsive"
import { text } from "@zaly/tui/widgets/text"

responsive({
  when: (layout) => layout.cols >= 80,
  children: () => text("Full details"),
  fallback: () => text("Details"),
})
```

<!-- widget-reference:start -->
## Props

```ts
export type ResponsiveQuery = {
  when: (layout: RenderLayout) => boolean
  children: () => Node | Node[]
  fallback?: () => Node | Node[]
}
```

| Name | Type | Description |
| --- | --- | --- |
| `when` | `(layout: RenderLayout) => boolean` |  |
| `children` | `() => Node \| Node[]` |  |
| `fallback?` | `() => Node \| Node[]` |  |
<!-- widget-reference:end -->
