# completions

Built-in sources for [`autocomplete`](./autocomplete.md). `actionsSource` completes registered commands, `filesSource` completes paths, and `githubSource` uses `gh` to find issues and pull requests.

## Example

```ts
import { filesSource } from "@zaly/tui/widgets/completions"

const files = filesSource()
```
