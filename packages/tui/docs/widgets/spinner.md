# spinner

Display an animated activity indicator. A reactive `running` prop can pause or resume it.

## Example

```ts
import { spinner } from "@zaly/tui/widgets/spinner"

spinner({ frames: "dots", color: "accent" })
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `frames?` | `SpinnerStyle \| readonly string[]` | Frame glyphs, cycled in order. Defaults to `dots`. |
| `color?` | `Reactive<AnyStyle>` | Foreground theme slot or explicit color. Defaults to `primary`. |
| `running?` | `Reactive<boolean>` | Whether the animation is ticking. Defaults to `true`. Accepts a signal accessor so callers can drive the spinner from shared reactive state. Setting `false` stops the interval; setting `true` restarts it. |
| `idle?` | `string` |  |
<!-- widget-reference:end -->
