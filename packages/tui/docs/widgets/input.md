# input

Edit multiline text and receive submissions and attachment events.

## Example

```ts
import { input } from "@zaly/tui/widgets/input"

input({ placeholder: "Type a message…" }).on("submit", ({ value }) => {
  console.log(value)
})
```

## Cursor and input methods

The focused input paints its caret as styled text and keeps the hidden terminal
cursor at the same screen position for input-method candidate windows. This
works in the UI and in overlays, including wrapped and vertically scrolled
inputs. Parent clipping and overlay composition determine whether the caret is
visible; a clipped or covered caret does not supply a terminal cursor position.
Only the focused input in a focused terminal supplies the cursor anchor.

## Undo and redo

Use `Ctrl+-` or `Ctrl+_` to undo, and `Ctrl+.` to redo. On Windows,
`Ctrl+Z` and `Ctrl+Shift+Z` are additional bindings; on Unix, `Ctrl+Z`
remains available for suspending the application. Bindings are configurable
through `input.undo` and `input.redo`.

Undo restores the text, cursor, attachments, and collapsed pastes together.
Contiguous typing and character deletion are grouped into short edits; pastes,
completions, and external-editor changes are separate steps. History is limited
to 100 steps and starts fresh after submission. Browsing submitted history and
returning to the current draft preserves that draft's undo history.

For programmatic changes, use `insert()`, `replace()`, or `edit()` so the edit
can be undone. `replace(text, cursor?)` replaces the draft in one step and
optionally sets its cursor. Direct assignments to `state.value` establish a
new undo baseline instead.

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `value?` | `string` | Current text content. May include `\n` for multi-line input. |
| `placeholder?` | `Reactive<string \| undefined>` | Shown dim when `value` is empty. |
| `cursor?` | `number` | UTF-16 offset in `value`. Editing snaps to a grapheme boundary within `[0, value.length]`. |
| `width?` | `Size` | Render width. Defaults to `fill`. |
| `maxHeight?` | `Reactive<number>` | Maximum visible rows, including an overflow indicator. Defaults to unlimited. |
| `history?` | `readonly string[]` | Submitted input history, newest last. |
| `pasteMaxLines?` | `number` | Threshold for showing pasted content as an attachment rather than raw text |
| `pasteMaxChars?` | `number` |  |
| `canAttach?` | `(file: InputAttachment) => boolean` |  |
| `format?` | `(value: string, ctx: { style: StyleBuilder }) => MaybePromise<string>` |  |
| `validate?` | `(value: string) => boolean` |  |

## Events

```ts
export type InputEvents = BaseEvents & {
  /** Fired when the submitted history changes. */
  history: { history: string[]; added: string }
  /** Fired when plain Enter is pressed. Payload is the current value. */
  submit: { value: string; attachments: InputAttachment[] }
  /** Fired when an image, file reference, or long text paste is staged as a marker.
   * Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind`
   * distinguishes images from files. Expanding a paste marker does not emit this event.
   * The `attachment` wrapper keeps its `type` separate from the event discriminator. */
  attach: { attachment: InputAttachment | Paste }
}
```

| Name | Type | Description |
| --- | --- | --- |
| `history` | `{ history: string[]; added: string }` | Fired when the submitted history changes. |
| `submit` | `{ value: string; attachments: InputAttachment[] }` | Fired when plain Enter is pressed. Payload is the current value. |
| `attach` | `{ attachment: InputAttachment \| Paste }` | Fired when an image, file reference, or long text paste is staged as a marker. Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind` distinguishes images from files. Expanding a paste marker does not emit this event. The `attachment` wrapper keeps its `type` separate from the event discriminator. |

## Actions

| Action | Description | Command | Default keys |
| --- | --- | --- | --- |
| `input.cursorDown` | move cursor down one line | — | `down` |
| `input.cursorLeft` | move cursor left | — | `left` |
| `input.cursorLineEnd` | jump to end of current line | — | `end`, `ctrl-e` |
| `input.cursorLineStart` | jump to start of current line | — | `home`, `ctrl-a` |
| `input.cursorRight` | move cursor right | — | `right` |
| `input.cursorUp` | move cursor up one line | — | `up` |
| `input.deleteCharBack` | delete the character before the cursor | — | `backspace` |
| `input.deleteCharForward` | delete the character at the cursor | — | `delete` |
| `input.deleteWordBack` | delete the word before the cursor | — | `ctrl-w` |
| `input.insertNewline` | insert a newline at the cursor (copies leading indent) | — | `shift-enter`, `alt-enter`, `ctrl-j` |
| `input.insertTab` | insert an indent (two spaces) at the cursor | — | `tab` |
| `input.paste` | paste text from the system clipboard, or attach a pasted image | — | `ctrl-v`, `alt-v` |
| `input.redo` | redo the last undone input edit | — | `ctrl-.` |
| `input.submit` | submit the current value | — | `enter` |
| `input.undo` | undo the last input edit | — | `ctrl--`, `ctrl-_` |
<!-- widget-reference:end -->
