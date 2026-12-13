# log

Render a themed log entry with a level-specific prefix.

## Example

```ts
import { log } from "@zaly/tui/widgets/log"

log({ level: "info", content: "Indexing complete" })
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `level` | `LogLevel` |  |
| `content` | `TextContent` |  |
| `cwd?` | `string` | Base directory for relative links in Markdown content. |
| `title?` | `string` |  |
| `style?` | `LogStyle` | Rendering of the per-level prefix chunk. Defaults by level. |
| `icon?` | `string` | Single-glyph icon for `icon` / `prompt` styles. |
| `color?` | `Color<false>` | Theme slot or color name used to tint the prefix. |
| `prefix?` | `string` | Extra plain text prepended to the auto prefix (unstyled). |
| `textColor?` | `Color<false>` | Theme slot or color name for the body text. Defaults by level, except |
| `markdown?` | `boolean` |  |
| `bullet?` | `boolean` |  |
<!-- widget-reference:end -->
