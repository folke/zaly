# code

Standalone syntax-highlighted code block with an optional title.

## Example

```ts
import { code } from "@zaly/tui/widgets/code"

code({ code: "const x = 1", lang: "typescript" })

code({
  code: "export function greet(name: string) {\n  return `hi ${name}`\n}",
  lang: "typescript",
  title: "src/greet.ts",
})
```

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `code` | `Reactive<string>` | Source to render. Plain string or reactive accessor — pass a signal for streaming bash output / tool results. |
| `path?` | `Reactive<string>` | Optional file path. Drives the default `lang` (extension) and `title` (path) when those aren't set explicitly. |
| `lang?` | `Reactive<string \| undefined>` | Language for syntax highlighting (any shiki-bundled name or alias). Defaults to `extname(path).slice(1)` when `path` is set. Unknown langs fall through to plain rendering. |
| `title?` | `Reactive<string>` | Title line shown above the block. May contain ANSI. Defaults to `path` when set. |
| `syntax?` | `boolean` | Disable syntax highlighting even if `lang` is set. Default: `true`. |
| `style?` | `AnyStyle \| false` |  |
| `padding?` | `Padding` | Override the code container padding. Defaults to one horizontal cell. |
| `numbered?` | `boolean` |  |
| `numberOffset?` | `Reactive<number \| undefined>` |  |
| `offset?` | `Reactive<number \| undefined>` |  |
| `limit?` | `Reactive<number \| undefined>` |  |
| `maxLineLength?` | `Reactive<number \| undefined>` |  |
| `more?` | `(more: number, msg: string) => string` |  |
| `wrap?` | `WrapMode` |  |
<!-- widget-reference:end -->

## Notes

- Use `style: "inherit", padding: 0` to embed syntax-highlighted code in an existing styled surface without a separate code backdrop or inset.

- Uses the `code` and `codeTitle` theme slots for ambient styling (backdrop + title). These are independent of the `mdCodeBlock` / `mdCodeBlockTitle` slots used when the same block appears inside a Markdown widget.
- Unknown or missing `lang` falls through to plain rendering — the backdrop still applies, so blocks always look framed.

> [!TIP]
> Pass a signal accessor as `code` to display streaming output. The widget updates as the source changes, with syntax highlighting applied asynchronously. On the first render, plain text is available immediately while Shiki loads the grammar or theme.
