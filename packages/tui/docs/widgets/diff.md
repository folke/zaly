# diff

Show a unified diff from two versions of a file or from a single-file patch. Supply either `modified` or `patch`, not both.

## Example

```ts
import { diff } from "@zaly/tui/widgets/diff"

diff({ original: "const n = 1", modified: "const n = 2", path: "example.ts" })
```

<!-- widget-reference:start -->
## Props

```ts
export type DiffState = {
  /** Pre-state file content. Plain string or reactive accessor —
   *  pass a signal to live-update the diff as either side changes. */
  original: Reactive<string>
  /** Optional file path. Drives the default `lang` (extension or
   *  basename — shiki recognises both `.ts` and `Dockerfile`-style
   *  names) and `title` when those aren't set explicitly. */
  path?: Reactive<string>
  /** Language for syntax highlighting (any shiki-bundled name or
   *  alias). Defaults from `path` when set. */
  lang?: string
  /** Lines of surrounding context per hunk. Default: 3. */
  context?: number
  wrap?: WrapMode
} & (
  | {
      /** Full post-state content. Mutually exclusive with `patch`. */
      modified: Reactive<string>
      patch?: never
    }
  | {
      /** Single-file unified patch, applied before highlighting. Empty means unchanged. */
      patch: Reactive<string>
      modified?: never
    }
)
```

| Name | Type | Description |
| --- | --- | --- |
| `original` | `Reactive<string>` | Pre-state file content. Plain string or reactive accessor — pass a signal to live-update the diff as either side changes. |
| `path?` | `Reactive<string>` | Optional file path. Drives the default `lang` (extension or basename — shiki recognises both `.ts` and `Dockerfile`-style names) and `title` when those aren't set explicitly. |
| `lang?` | `string` | Language for syntax highlighting (any shiki-bundled name or alias). Defaults from `path` when set. |
| `context?` | `number` | Lines of surrounding context per hunk. Default: 3. |
| `wrap?` | `WrapMode` |  |
<!-- widget-reference:end -->
