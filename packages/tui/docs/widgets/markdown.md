# markdown

Render themed Markdown, including code blocks and task lists. Pass an accessor to update the Markdown as content streams in.

## Example

```ts
import { markdown } from "@zaly/tui/widgets/markdown"

markdown("## Tasks\n\n- [x] Build\n- [ ] Review")
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `content` | `TextContent` | Markdown source. Accepts a plain string or a reactive accessor — pass `signal()` / `memo()` for streaming content that re-parses on each render and subscribes the node to the signal. |
| `cwd?` | `Reactive<string>` | Base directory for relative file links. Defaults to process.cwd(). |
| `options?` | `MdOptions` | Options forwarded to `renderMarkdown`. |
| `syntax?` | `boolean` | Enable shiki-backed syntax highlighting for fenced code blocks. Defaults to `true` — code blocks get per-token colors from the shiki theme, with `mdCodeBlock`'s bg applied as a backdrop. Unknown languages fall through as plain text. |
| `limit?` | `Reactive<number \| undefined>` | Maximum rendered rows after wrapping, followed by a count of omitted rows. |
| `wrap?` | `WrapMode` |  |
| `style?` | `AnyStyle` |  |
<!-- widget-reference:end -->
