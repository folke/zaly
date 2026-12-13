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
