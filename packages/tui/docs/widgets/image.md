# image

Show an image in a terminal with graphics support, or display its alt text as a fallback.

## Example

```ts
import { image } from "@zaly/tui/widgets/image"

image({ src: "./logo.png", width: 40, alt: "Project logo" })
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `src` | `string` | Path to an image file. PNG passes through with zero decoding; other formats (JPEG/WebP/GIF/AVIF/SVG) are read via image-meta for dimensions and — for KGP terminals — converted once to a cached temp PNG via sharp. iTerm2 accepts all formats natively. |
| `width?` | `number` | Display width in terminal cells. Defaults to `ctx.width`. |
| `height?` | `number` | Display height in terminal cells. When omitted, computed from the source aspect ratio + `cellAspect`. |
| `alt?` | `string` | Fallback text shown on terminals without an image protocol. |
| `cellAspect?` | `number` | Character cell aspect ratio (cellHeight / cellWidth). Most terminals land around 2.0. Tweak if aspect-preserved images look stretched. |
<!-- widget-reference:end -->
