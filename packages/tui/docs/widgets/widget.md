# widget

Wrap a node factory in an owned reactive scope. The render shorthand produces a text widget with read-only props.

## Example

```ts
import { widget } from "@zaly/tui/widgets/widget"

const status = widget({
  render: ({ label }: { label: string }, ctx) => ctx.style.success(label),
})
status({ label: "Ready" })
```
