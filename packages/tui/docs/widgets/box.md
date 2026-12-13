# box

Arrange children in rows or columns, with optional borders, padding, and gaps.

## Example

```ts
import { box } from "@zaly/tui/widgets/box"
import { text } from "@zaly/tui/widgets/text"

box({ flexDirection: "row", gap: 1 }, text("Left"), text("Right"))
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `flexDirection?` | `"row" \| "column"` |  |
| `flexWrap?` | `"nowrap" \| "wrap"` | Break row children into lines before flex allocation. Ignored for columns. |
| `gap?` | `number` | Default spacing on both axes, overridden by columnGap and rowGap. |
| `columnGap?` | `number` | Horizontal spacing between row children. Falls back to gap. |
| `rowGap?` | `number` | Vertical spacing between column children or wrapped lines. Falls back to gap. |
| `height?` | `number` | Fixed outer height in rows. When unset, the box's height emerges naturally from its content + padding + border. When set, the content area is truncated or padded with blank rows to land at exactly this many rows of *outer* height. Pair with `verticalAlign` to control which edge is anchored. |
| `verticalAlign?` | `"top" \| "bottom"` | Anchor for the content when `height` truncates or extends. `"top"` (default) keeps the top edge: extra rows added at the bottom, overflow truncated from the bottom. `"bottom"` keeps the bottom edge: extra rows prepended, overflow truncated from the top. Other CSS-like values (`middle`) are not implemented. |
| `padding?` | `Padding` |  |
| `border?` | `BorderSpec` |  |
| `borderTitle?` | `TextContent` |  |
| `borderTitleAlign?` | `TitleAlign` | Placement of `borderTitle` along the top border. Defaults to `"left"`. |
| `borderStyle?` | `Reactive<AnyStyle>` | Style applied to the border glyphs. Either a theme slot name (resolved via the active theme) or an inline `Style`. Defaults to the `"border"` theme slot when a border is drawn. |
| `borderTitleStyle?` | `AnyStyle` | Style applied to the border title. Defaults to the `"borderTitle"` theme slot when a title is set. |
| `sep?` | `Reactive<Node \| undefined>` | Shared decoration mounted once and repeated between children, except at row breaks. |
<!-- widget-reference:end -->
