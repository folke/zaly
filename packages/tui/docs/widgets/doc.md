# doc

Render a structured buffer fragment without an input, keyboard controller, or cursor.
`doc()` uses the same `BufferView` layout and object-rendering hook as Input.

```ts
import { doc } from "@zaly/tui/widgets/doc"
import { renderFileRef } from "@zaly/tui/widgets/completions"

doc({ doc: savedDocument, renderObject: renderFileRef })
```

The `doc` prop accepts a fragment or reactive accessor. `renderObject(object,
{ style })` may return styled text or a hyperlink; returning `undefined` delegates
to the internal renderer. Renderers must preserve the visible object label so
wrapping and column calculations stay consistent. Custom objects default to
`style.accent(object.text)`, including kinds not known by the application.

Fragments contain data, not renderer functions. The host can pass the same
callback to `input()` and `doc()` when displaying a saved conversation.

<!-- widget-reference:start -->
<!-- widget-reference:end -->
