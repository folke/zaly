# overlay

Position content above a render surface. Plugin authors normally use [`api.ui.overlay()`](/reference/plugin-api#api-ui-overlay) so open overlays are cleaned up on unload.

## Example

```ts
import { overlay } from "@zaly/tui/widgets/overlay"
import { text } from "@zaly/tui/widgets/text"

const panel = () => overlay({ x: 10, y: 4, padding: 1 }, text("Review complete"))
// Pass the factory to renderer.overlay.open(panel).
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `x` | `number \| (() => number)` | Absolute column (1-based) of the overlay's left edge. |
| `y` | `number \| (() => number)` | Absolute row (1-based) of the overlay's top edge. |
| `zIndex?` | `number` | Higher zIndex paints on top. Default: 0. |
| `verticalAnchor?` | `"top" \| "center" \| "bottom"` |  |
| `horizontalAnchor?` | `"left" \| "center" \| "right"` |  |
| `relative?` | `"screen" \| "ui" \| "stream"` |  |
| `removeOnClose?` | `boolean` | If true, the overlay will be automatically removed from the renderer when closed. When false, the overlay will remain in the renderer but will be hidden. Default: true. |

## Events

```ts
type OverlayEvents = {
  close: {}
}
```

| Name | Type | Description |
| --- | --- | --- |
| `close` | `{}` |  |
<!-- widget-reference:end -->
