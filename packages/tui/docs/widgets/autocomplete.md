# autocomplete

Attach completion sources to a text input.

## Example

```ts
import { autocomplete } from "@zaly/tui/widgets/autocomplete"
import { input } from "@zaly/tui/widgets/input"
import { box } from "@zaly/tui/widgets/box"
import { filesSource } from "@zaly/tui/widgets/completions"

const field = input({ placeholder: "Link a file…" })
box({}, field, autocomplete({ input: field, sources: { files: filesSource() } }))
```

## Structured insertion

A source can provide a pure `insert(item, query)` callback that returns text or a
`BufferFragment<InputObject>`. It is used by both Tab completion and Enter
acceptance. An `accept` callback overrides it on Enter and may perform a side
effect; returning `undefined` removes the trigger/query without inserting text.
Set `allowSpaces: true` for sources whose active query may contain whitespace.

`filesSource()` uses structured insertion for files: the entire path becomes one
atomic file-reference object, followed by a space. Directories remain editable
text so completion can continue into them, including directory names with spaces.
Typing or pasting an `@path` label does not create a reference.

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `input` | `Input \| Ref<Input>` | The `Input` to watch. Pass the node directly, or a `Ref<Input>` populated by `node.ref(ref)` elsewhere in the tree — the latter enables fully inline composition where the input doesn't need a local binding. The ref is dereferenced on mount, so wiring is type-safe and ordering-flexible (autocomplete can be constructed before the Input is). |
| `sources` | `Record<string, CompletionSource<any>>` |  |
| `maxHeight?` | `Reactive<number>` | Cap on rows the popup shows at once. Default: 8. |
| `enabled?` | `Reactive<boolean>` |  |
| `reverse?` | `boolean` |  |

## Events

| Name | Type | Description |
| --- | --- | --- |
| `complete` | `{ source: string; item: Option }` | Fired after an item is inserted into the input. Payload item type is `unknown` because sources may have different `T`; discriminate by source name and cast. |
<!-- widget-reference:end -->
