# divider

Draw a horizontal separator.

## Example

```ts
import { divider } from "@zaly/tui/widgets/divider"

divider({ style: "accent" })
```

<!-- widget-reference:start -->
## Props

```ts
export type DividerState = Style<false> & {
  char?: string
  length?: number
}
```

| Name | Type | Description |
| --- | --- | --- |
| `char?` | `string` |  |
| `length?` | `number` |  |
<!-- widget-reference:end -->
