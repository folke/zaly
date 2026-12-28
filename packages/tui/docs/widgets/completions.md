# completions

Built-in sources for [`autocomplete`](./autocomplete.md). `actionsSource` completes registered commands, `filesSource` completes paths, and `githubSource` uses `gh` to find issues and pull requests.

## Example

```ts
import { filesSource, renderFileRef } from "@zaly/tui/completion/files"
import { actionsSource } from "@zaly/tui/completion/actions"
import { githubSource } from "@zaly/tui/completion/github"

const files = filesSource()
```

Each source has its own entry point. The files entry also exports `renderFileRef`
for rendering file-reference objects in inputs and saved documents.
