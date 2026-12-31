# markdown

Render themed Markdown, including code blocks and task lists. Pass an accessor to update the Markdown as content streams in.

## Example

```ts
import { markdown } from "@zaly/tui/widgets/markdown"

markdown("## Tasks\n\n- [x] Build\n- [ ] Review")
```

## Mermaid diagrams

Complete `mermaid` fenced blocks render as themed diagrams when terminal images
are enabled and the terminal supports Kitty graphics:

````md
```mermaid
flowchart LR
  A[Source] --> B[SVG] --> C[Terminal]
```
````

Pele and its diagram implementations load on demand. Ordinary Markdown, incomplete
streamed fences, and terminals without graphics support do not load Pele or Sharp
for diagrams. Unsupported terminals, disabled images, invalid diagrams, and image
conversion failures retain the ordinary code-block rendering.

Diagrams use the active theme's colors and available width. Cached SVGs and image
placements are reused across renders; changing the palette or width creates an
updated image. Pele uses Mermaid-compatible syntax with its own layout and style;
external Mermaid plugins and arbitrary HTML labels are not supported. External
images and diagram links are disabled. Sources are limited to 20,000 characters,
flowcharts to 500 edges, and generated SVGs to 2 MB; unsupported SVG/CSS constructs
also fall back to code.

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
