# progress

Display progress as a fraction or as a value out of a total. Use a signal accessor for live progress.

## Example

```ts
import { progress } from "@zaly/tui/widgets/progress"

progress({ value: 3, total: 5, label: "auto" })
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `value` | `Reactive<number>` | Current value. Clamped to `[0, total]`. Accepts a signal accessor so callers can drive the bar from reactive state without manual `state.set` plumbing. |
| `total?` | `Reactive<number>` | Maximum value. Defaults to `1` — pass a fraction in `[0, 1]` to value. |
| `width?` | `Size` | Bar width in cells. Defaults to `fill` (uses the full `ctx.width`). Shrinks to fit if a `label` is provided. |
| `label?` | `string \| ((ctx: RenderCtx, fraction: number) => string)` | Optional label shown to the right of the bar. Pass a string, or a function to style it inline. `null`/`undefined` hides it; `"auto"` formats as a percentage. |
| `color?` | `Color<false>` | Foreground theme slot for the filled portion. Defaults to `primary`. |
| `trackColor?` | `Color<false>` | Foreground theme slot for the empty portion. Defaults to `muted`. |
| `complete?` | `string` | Filled glyph. Defaults to `█`. |
| `incomplete?` | `string` | Empty glyph. Defaults to `░`. |
<!-- widget-reference:end -->
