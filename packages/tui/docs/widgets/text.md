# text

Render plain or styled text. The callback form receives the current style and available width.

## Example

```ts
import { text } from "@zaly/tui/widgets/text"

text(({ style }) => style.success("Ready"))
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `content` | `TextContent` |  |
| `wrap?` | `"word" \| "char" \| "none"` |  |
<!-- widget-reference:end -->
