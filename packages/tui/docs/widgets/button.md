# button

Draw a bordered button label. The containing control owns focus and activation.

## Example

```ts
import { button } from "@zaly/tui/widgets/button"

button({ content: "Continue", active: true })
```

<!-- widget-reference:start -->
## Props

```ts
export type ButtonProps = {
  content: Reactive<string>
  active?: Reactive<boolean>
  /** Preferred minimum outer width. Grows to fit the label when space permits. */
  width?: number
}
```

| Name | Type | Description |
| --- | --- | --- |
| `content` | `Reactive<string>` |  |
| `active?` | `Reactive<boolean>` |  |
| `width?` | `number` | Preferred minimum outer width. Grows to fit the label when space permits. |
<!-- widget-reference:end -->
