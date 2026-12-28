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

The focused input uses the native terminal cursor. Its position anchor passes
through wrapping, clipping, and overlay composition; the renderer restores the
cursor after all frame output. A clipped or covered anchor hides the cursor.
Only the focused input in a focused terminal supplies the cursor anchor.
Input-method candidate windows use that same native position.

Ordinary input uses a bar cursor. Controllers can request `"block"`, `"bar"`, or
`"underline"` through `cursorStyle`. Cursor graphics are not part of rendered
text or copied content. The renderer hides the cursor while painting and resets
its shape when releasing the terminal.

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
optionally sets its cursor. `buffer.load(textOrFragment, cursor?)` replaces the
document and establishes a new undo baseline.

## Buffer and controller

Each input exposes a `buffer` (`TextBuffer`) whose canonical document is
`buffer.lines`: immutable logical lines containing consecutive text runs and
atomic inline objects. Adjacent text runs are merged, and objects carry opaque
payloads with identities independent of their displayed labels. The buffer owns
editing, cursor/selection, and undo history; the widget owns focus, submitted
history, clipboard/attachment integration, and presentation.

`value`, `cursor`, and `lines` are constructor options for initial content.
Edit through the buffer or widget methods; the widget's reactive state contains
presentation/controller options, not a second writable text document.

- `buffer.text` is a computed logical projection: UTF-16 text, newlines, and one
  `\uFFFC` object-replacement character per inline object. Navigation offsets
  refer to this projection, not to object labels.
- `input.text` is the display projection, including human-readable object labels.
- `buffer.toText(object => ...)` explicitly exports plain text; omitted object
  callbacks leave objects out.
- `buffer.extract(start, end)` returns a rich `BufferFragment` containing lines,
  text, and objects. `insertFragment()`/`replaceFragment()` preserve payloads and
  assign fresh identities to inserted objects.

`input.consume()` expands collapsed text pastes into submission text and returns
file/image attachments separately in `attachments`. Other marker labels remain in
`value`, including image labels at their original positions. Submissions with
objects also contain a serializable `document`: custom objects retain their data,
and attachment markers reference the separate attachment list without copying
binary data into the document. External-editor round trips preserve retained
objects using their known labels; ordinary typed or pasted labels never create
objects.

Custom objects have `{ type: "custom", kind, text, data? }`. The `kind` distinguishes
file references, GitHub references, or host-specific objects. Input and the
read-only `doc()` widget accept one `renderObject(object, { style })` callback.
Returning `undefined` uses the internal rendering; custom objects default to
`style.accent(object.text)`. Renderers should preserve the visible label and only
add styling or hyperlinks. `renderFileRef` is exported beside `filesSource()` so
hosts can supply the same rendering to both widgets.

Submitted history accepts plain strings or `{ value, fragment }` entries. Custom
objects and attachments retain their positions, including image-only entries;
collapsed pastes expand into ordinary text. In-memory attachment objects may
contain bytes. Hosts persisting history should cache those bytes and store only
the durable path and file metadata. Restored attachments can omit `data`; the
submission host loads their bytes from `path`. The CLI does this automatically
under its state directory without embedding image bytes in `state.json`.
Restoring a plain string does not interpret its text as file references.
`replace()` also accepts a rich fragment for undoable
restoration.

A controller interprets keys for one input. Without an explicit `controller`,
the input inherits its router's `controllerFactory` through `MountCtx.input`.
Without a factory it uses ordinary printable-text insertion. Each input caches
its own adapter; the factory is not called on every controller read.

```ts
import { Vim } from "@zaly/tui/vim"

const vim = new Vim()
renderer.input.controllerFactory = () => vim.controller()
```

This default applies to inputs across all renderer surfaces, including dialogs
and pickers. An explicit `controller` prop or `input.controller` assignment wins
over the router default. Use `defaultInputController` to opt an input out of
Vim; assigning `undefined` removes the override and resumes inheritance.
Changing the factory updates mounted inheriting inputs, detaches their old
adapters, finishes pending undo groups, and restores keyboard focus without
replacing the buffer. Inputs resolve the latest default when remounted; an
unchanged factory reuses their cached adapter. Explicit overrides are unaffected.

A controller has synchronous key hooks and optional replacement cleanup:

- Optional `capture(key, view, context)` runs before ordinary input action
  bindings. For ordinary input, bound action targets run first. Modal controllers
  own action mapping resolution instead; `context` supplies the action registry
  and input node when mounted. Call `key.stop()` to prevent later dispatch and bubbling.
- `key(key, view)` runs when a key reaches the input's ordinary key listener,
  after node action bindings. Leaving it unconsumed permits normal bubbling.
- Optional `detach(view)` runs when `input.controller` is replaced, so a
  controller can finish an undo group and discard pending commands.
- Optional `blur(view)` cancels focus-sensitive work when the input or terminal
  loses focus or the widget unmounts, without changing its editing mode.

Controllers can expose `getMode(view)` for mode-aware action keys. `input.mode`
is readonly and derives from the current controller, returning `undefined` for
ordinary input. Vim reports the individual view's live mode, independent of
which Vim input has global focus. See [mode-aware bindings](../guide/input#mode-aware-key-bindings).

Controllers do not govern programmatic action dispatch or paste events.
`buffer.transaction(fn)` groups multiple edits into one undo step; nested
transactions share the outer step. `buffer.beginUndoGroup()` returns an
idempotent function that finishes a group spanning multiple key events.
Normal typing/deletion retain their existing
short grouping windows. Buffer selections use logical UTF-16 `anchor` and `head` offsets (one unit per inline object),
with an exclusive end; typing replaces a selection and undo restores it.

## Buffer view

`TextBuffer`, `BufferView`, and the ordinary `defaultInputController` are available
from `@zaly/tui/edit` for standalone editing integrations.

Each input exposes `input.view`, a `BufferView` backed by its buffer. The view
owns wrapping, document-to-screen mapping, selection projection, preferred
vertical column, and viewport reveal. The widget supplies its available width;
`wrap` selects `"word"` (default), `"char"`, or `"none"`, and `tabWidth` defaults
to four terminal cells. The view also resolves `expandTab`, `autoIndent`,
`shiftWidth`, and `shiftRound` for editing operations. Generic defaults expand
Tabs to spaces, enable automatic indentation, use the tab width for shifts, and
do not round shifts.

Constructor option getters stay live. `view.setDefaults(source)` binds a live
fallback policy and returns a disposer; controllers can use it for standalone
views. Explicit constructor options win over fallback defaults.
`view.configure(overrides)` installs persistent overrides above both; assigning
`undefined` to an override resumes inheritance. Getter overrides remain live,
including after later `configure()` calls.

An Input resolves its explicit properties before its controller's defaults.
Direct `view.configure()` overrides win over that source. Rendering updates only
layout width, so it does not overwrite editing or wrapping policy. Layout caches
and preferred columns invalidate when effective width, wrapping, or tab width
changes; unrelated editing-option changes retain them.

`view.rows` maps visual fragments to source logical lines. `view.point(offset)`
returns a zero-based `{ row, column }` in terminal cells, and
`view.position(point)` resolves a UTF-16 document offset at a grapheme boundary.
The view reads structured lines directly, projecting inline objects through
its `objectText` renderer. `view.render(content)` applies the same wrapping and
tab policy to styled text; `view.formatObjects()` styles actual object spans,
not text that happens to match a label.
`view.selection(anchor, head)` projects selection ranges onto cell spans, while
`view.visible(rows, caretRow, maxHeight)` reveals the caret and reports rows
above/below the viewport for the widget's overflow indicator.

Controllers receive the view as their key-hook target; its buffer is `view.buffer`. Motion
resolvers can use `view.logicalMotion()` or `view.visualMotion()` without
mutating the document. Each input has one view and uses its buffer's existing
cursor/selection state; layout, viewport, and preferred column are view-local.
Both primitives expose a lifetime `signal`. `view.remove()` permanently closes
that view and aborts its signal without removing the buffer. `buffer.remove()`
closes the buffer and its associated view in the same way. Removal is idempotent; snapshots remain readable. Widget unmounting
only detaches its controller, so a hidden buffer/view can be retained until
explicitly removed.
With wrapping disabled, long rows remain single logical rows and are clipped
by the parent; the view does not horizontally scroll them.

### Shared editing functions

`configureEditing`, `preparePaste`, `prepareAttachment`, `pasteText`,
`readClipboard`, `insertTab`, `insertNewline`, and `prepareOpenLine` are exported from `@zaly/tui/edit` and work with standalone buffers
and views, without `Input` or Vim. Hosts register a live policy getter with
`configureEditing(view, () => options)`; the returned disposer removes that
registration, and view disposal cleans it up automatically.

Paste preparation applies the target's collapse thresholds and attachment policy
without editing. `pasteText(view, text)` performs ordinary paste, including
expanding an identical marker on a second paste. Vim puts use prepared fragments
instead, so repeated puts retain their normal insertion semantics.

### Transient highlights

Commands can add view-local document-range overlays without changing the buffer
selection, cursor, or history:

```ts
const editor = input({ value: "hello" })
const clear = editor.view.highlight(
  { start: { line: 0, column: 0 }, end: { line: 0, column: 3 } },
  { style: (style) => style.primary.bold, duration: 200 }
)
clear() // Optional early removal; safe to call more than once.
```

Ranges use zero-based logical positions and an exclusive end at grapheme
boundaries. The style callback receives the current render's theme-bound
`StyleBuilder`; omit it to use `style.accent.inverse`. Styles overlay
syntax formatting, and Visual selection takes precedence. Wrapping, tabs,
Unicode, and complete inline-object labels use the normal view projection.

Omit `duration` for a persistent highlight, retaining the disposer to replace
live matching-paren highlights as the cursor moves. Document edits, undo/redo
or loads that change the document, and view disposal clear highlights and cancel
their timers. Cursor/selection changes do not clear them. Empty ranges and a
zero duration are no-ops. `view.highlights` is a readonly reactive list for
custom renderers; highlight state belongs to the view, not the document.

`insertTab(view)` uses the effective tab width and expansion policy. With
`expandTab: false` it inserts a literal tab; otherwise it inserts spaces to the
next logical terminal-cell tab stop, independent of wrapping and indentation
shift width.

`insertNewline(view)` replaces a selection from its low endpoint. With
`autoIndent` enabled it copies the leading whitespace before the split and
removes leading whitespace from the text moved onto the new line. With it
disabled, it inserts only a newline. Copied indentation retains its tabs/spaces.
`prepareOpenLine(view, below)` returns an insertion/caret plan using the same
policy and the current line's complete indentation, without editing. Vim's
`o`/`O` use that plan inside their insertion/undo lifecycle. Untouched generated
indentation is removed when modal insertion ends on an empty line.

These policies do not alter literal paste content. Raw buffer insertion,
including `buffer.insertNewline()`, remains literal and policy-free.

## Input events

Editing notifications belong to the renderer's `InputRouter`, independently of
which keyboard controller an input uses. Buffers and views do not expose event
subscription or emission methods.

| Router event | Payload | Meaning |
| --- | --- | --- |
| `input:open` | `{ input }` | An input first registers with this router. |
| `input:close` | `{ input }` | Its view is disposed or the input transfers to another router. |
| `input:change` | `{ input }` | The document changes, once per outer transaction. |
| `input:cursor` | `{ input, cursor }` | The resulting logical `{ line, column }` changes. |
| `input:selection` | `{ input, selection }` | The selection changes; `undefined` means cleared. |

Every event identifies the `Input` widget. Its primitives are `input.buffer`
and `input.view`. Cursor positions use `BufferPosition`; selections contain
logical UTF-16 `anchor`/`head` offsets. Notifications include programmatic
edits, undo/redo, and loading content, not just keyboard input. Layout and
viewport changes do not emit document-change events.

```ts
renderer.input.on("input:change", ({ input }) => {
  console.log(input.buffer.text)
}, { signal })
```

Temporary unmounting retains the registration and hidden inputs remain
observable. Remounting on the same router does not emit another open event.
Switching ordinary/Vim controllers does not affect the event bus. Permanent
view/buffer removal closes the registration once; later edits to a retained
buffer do not emit events for the closed input. Standalone buffers/views can
operate without a router and have no public event stream.

## Vim editing

Vim editing is opt-in per input:

```ts
import { Vim } from "@zaly/tui/vim"
import { input } from "@zaly/tui/widgets/input"

const vim = new Vim()
const editor = input({ controller: vim.controller() })
```

Create an adapter with `vim.controller()` for each input. Configure and inspect
the public `Vim` instance; adapters only connect it to Input hooks. Each view
starts in Normal mode; construct `new Vim({ opt: { initialmode: "insert" } })` to start
in Insert mode. `vim.mode` is a readonly, reactive getter for the focused view
and returns `undefined` when no view has focus. `Escape` leaves Insert/Visual mode
or cancels an incomplete command. In idle Normal mode, Escape and unclaimed
application shortcuts remain available to the surrounding UI.

`vim.operator` is a readonly, reactive getter for the focused view's pending
operator: `{ keys: string, desc?: string }`, or `undefined` when none is pending.
`keys` is the originating mapping notation (such as `"d"` or `"<leader>d"`),
without counts or subsequent motion keys. `desc` comes from `vim.map()`;
built-in descriptions include `"Delete"`, `"Change"`, `"Yank"`, `"Indent"`, and `"Uppercase"`.

Normal and Visual modes use a native block cursor; Insert mode uses a native
bar cursor over the existing text. The controller's reactive `cursorStyle`
updates the shape even when the text does not change.

The initial bindings include:

- `h/j/k/l`, arrow keys, `0`, `^`, `$`, `w/b/e`, `W/B/E`, `ge/gE`, `gg`, and `G`.
  `+/-` move to the first nonblank on another line; `_` targets the current or a
  counted line, `g_` finds the last nonblank, and `|` targets a terminal-cell column.
  `j/k` use logical lines; `gj/gk` use wrapped visual rows when the host supplies
  a view. Counts and operators compose with both.
- `f/F/t/T` find or stop adjacent to a character on the current line; `;` repeats
  the last character find and `,` repeats it in the opposite direction.
- `i/a/I/A`, `o/O`, `v/V`, `d/c/y`, `dd/cc/yy`, `x/X`, `D/C`, `s/S`, `Y`, `u`,
  `Ctrl+R`, `r{char}`, `.`, and `p/P`.
- `>`/`<` shift the lines touched by a motion or text object; `>>`/`<<` shift
  counted whole lines. Visual `>`/`<` shift selected lines, with a count controlling
  the number of shifts. Empty lines stay empty; registers and attachments are preserved.
- `J` joins lines with clean Vim spacing and comment-leader handling; `gJ` joins
  without adding spaces or removing ordinary indentation. A Normal count is the
  number of lines to join (minimum two); Visual joins use the selected lines.
- `gu`/`gU`/`g~` lowercase, uppercase, or toggle a motion/text object. `guu`, `gUU`,
  and `g~~` operate on whole lines. Normal `~` toggles counted graphemes on the
  current line and advances the cursor; Visual `u`, `U`, and `~` transform the
  selection. Case edits use simple Unicode mappings and leave attachment objects intact.
- Visual `o`/`O` swap the active endpoint; `gv` restores the previous Visual area.
- Word objects (`iw/aw`, `iW/aW`) and inner/around parentheses, square brackets,
  braces, angle brackets, quotes, and backticks. Balanced objects support nesting;
  opening/closing keys are aliases (`i<`/`i>`, `a<`/`a>` included). Inner objects
  retain ordinary padding. Angles match delimiter pairs, not HTML/XML elements.
- Paragraph motions `{`/`}` and inner/around paragraph objects (`ip/ap`).
- Sentence motions `(`/`)` and inner/around sentence objects (`is/as`).
- `%` matches `()[]{}` pairs; `N%` jumps to a percentage of the document.
- Counts before operators and motions; `2d3w` applies six word motions.

Indentation, joining, and case edits participate in undo and semantic `.` replay.
Their indentation/spacing options are shared through `vim.opt`:

| Option | Default | Behavior |
| --- | --- | --- |
| `shiftwidth` | `8` | Columns per shift; zero uses the target view's `tabWidth`. |
| `expandtab` | `false` | Expand typed Tabs and use spaces for indentation. |
| `autoindent` | `true` | Copy leading indentation for newlines and `o`/`O`. |
| `shiftround` | `false` | Round shifts to `shiftwidth` boundaries. |
| `joinspaces` | `false` | Add a second space after `.`, `!`, or `?` when using `J`. |

Sentence boundaries follow Neovim's clean rules: `.`, `!`, or `?` followed
by whitespace or a line ending, optionally after closing `)`, `]`, `"`, or `'`
characters. Paragraph/section boundaries also end sentences; a plain wrapped
newline does not. Inner sentence counts include separating whitespace as
objects; around sentence counts include the adjacent separators.

Paragraph motions stop at empty lines and Neovim's clean macro/form-feed
boundaries. Paragraph objects also treat whitespace-only lines as separators;
`ip` selects paragraph text or the current run of separator lines, while `ap`
also includes adjacent text/separators.
They support counts and repeated Visual selection growth.

Word text objects count intervening whitespace with `iw/iW`, but not with
`aw/aW`. Quote objects stay on the current line and skip escaped quotes;
counts of two or more include the quotes for inner quote objects. Around-quote
objects include trailing whitespace, falling back to leading whitespace.
Delimiter objects can discover a following pair when the cursor is outside one.
Repeated word and quote objects extend Visual selections in their active direction.

Character finds accept counts, work with operators and Visual selections, and
consume the next character literally, including spaces, tabs, and Unicode.
Finds do not inspect attachment labels or collapsed paste payloads. Find memory
is shared by views of one `Vim` instance; separate instances are isolated.
Escape cancels an awaited target (retaining an active Visual selection), and
focus loss cancels incomplete finds and operators.

`o` opens a line below the current line; `O` opens one above it. Both enter
Insert mode and preserve the current line's indentation. Opening the line and
subsequent typing undo together. Counts repeat the inserted text or opened lines.

`%` scans at or after the cursor on the current line for a delimiter, then finds
its nested match. It ignores attachment labels and collapsed payloads. Matching
in plaintext follows clean Neovim's Matchit defaults: quotes, comments, and
backslashes do not filter paired delimiters. `N%` accepts percentages from 1 to
100, preserving the desired display column. Operator and Visual compositions
follow the same clean mappings.

`|` is one-based and respects the input's configured tab width, Unicode display
width, and atomic attachment markers. Enter remains available to the host
application, such as the composer's submit action.

In Normal mode, `D` and `C` delete/change through the end of the line, `X`
deletes backward, `s` substitutes characters, and `S` substitutes whole lines
while retaining indentation. `Y` yanks through the end of the line (`y$`),
matching Neovim's clean default. These commands accept counts and register prefixes.
Yanks flash the captured range for 200 ms using `style.accent.inverse`.

`r{char}` replaces counted graphemes on the current line without yanking the
replaced text. It validates the full count before editing and undoes as one edit.
In Visual mode, `r{char}` replaces selected characters while preserving line
breaks. Escape cancels an awaited replacement target, retaining an active Visual
selection; focus loss or an intervening edit also cancels it.

`.` repeats the last recorded change at the current cursor. It supports operators,
text insertion, replacements, and register puts, including rich fragments. A count
overrides the recorded count. Visual repeats reevaluate their recorded motions and
text objects, so the selection can adapt to different text. Each repeat is one
undoable edit. Puts read their recorded register again, including fresh system
clipboard contents. The change is shared across views of one `Vim` instance and
survives undo and yank operations. Custom mapping edits without a recordable
semantic result invalidate the previous change rather than replaying stale data.

`gv` restores the previous selection's bounds, direction, and characterwise or
linewise kind. While Visual mode is active, it swaps the current and previous
areas. Selection history belongs to each view and survives focus changes and
undo. `o` and `O` swap the active endpoint in characterwise and linewise Visual
mode without editing text or registers.

Visual mode updates the buffer selection, which the input highlights. `x` deletes
the selection. `p` and `P` replace it with the chosen register and return to Normal
mode; `p` saves the replaced text in the default register, while `P` leaves that
register unchanged.
Named source registers remain unchanged, and attachment fragments retain their
payloads with fresh object identities. Editing operators are one undo step;
change plus its following Insert-mode text undo together. Insert sessions remain
grouped until Escape, rather than using the default controller's short typing windows.
Use `ctx.api.breakUndo(ctx.view)` to start a new undo step without moving the
caret or leaving Insert mode. The builtin Insert-mode `<C-g>u` calls the same
primitive. Empty/repeated breaks do not add empty undo entries. Undo splitting
does not reset the semantic insertion: `.` and counted insertion still repeat
the complete edit, while each undo block can be reverted independently.

For example, punctuation can finish the current undo block:

```ts
for (const key of [",", ".", ";"]) {
  vim.map(key, (ctx) => {
    ctx.api.insert(ctx.buf, key)
    ctx.api.breakUndo(ctx.view)
  }, { mode: "i" })
}
```

This keeps punctuation with the preceding text; subsequent typing starts a new
undo block. Outside Insert mode, `breakUndo(view)` breaks the buffer's ordinary
automatic typing group. `buffer.breakUndoGroup()` alone does not split an active
explicit Insert group.

Yank/delete/change update the unnamed register, except when using the
black-hole register. Prefix commands with `"a` through `"z` for named registers,
`"+` for the system clipboard, or `"_` to discard cuts. For example, `"ayiw`
yanks the inner word into `a`, `"ap` puts it, and `"_dw` deletes without
changing registers. `await vim.getRegister(name)` reads a register; omit the
name for the unnamed register. Local registers resolve to their stored value
without clipboard IO. `"+"` reads the current clipboard provider on every call.
The method always returns a promise and resolves to `undefined` for an absent
register or unavailable clipboard provider.

No OS clipboard is accessed unless the host supplies a `clipboard` provider:

```ts
import { readClipboard } from "@zaly/tui/edit"

const vim = new Vim({
  opt: { clipboard: "unnamedplus" },
  clipboard: {
    read: readClipboard,
    write: (value) => writeSystemClipboardText(value.text),
  },
  onError: (error) => logger.error(error),
})
```

The write function in this example is host-supplied. `readClipboard` is the
shared target-aware rich reader. The live `vim.opt.clipboard` policy accepts
`""` (the library default, using the internal unnamed register) or `"unnamedplus"`
(using `+` for unqualified register operations). The provider supplies IO;
the option selects routing and does not disable explicit clipboard access.
Explicit named/black-hole registers bypass the default; explicit `"+` always
uses the clipboard provider. `onYank` remains an optional notification hook for
register writes, not the clipboard transport itself. Registers retain a rich
`fragment` alongside exported `text`, so yanking and putting attachments or
collapsed pastes preserves their payloads. Puts allocate fresh object identities.

Clipboard reads can return plain text, a `BufferFragment`, or a register
`{ text, linewise, fragment? }`. Fragments produce characterwise puts and retain
attachment payloads. The provider receives the originating `BufferView`, captured
before queued IO starts. `readClipboard(view)` prepares content using that view's
attachment policy and text-collapse thresholds without consulting widget focus.
Without a view, it reads text only. `input.readClipboard()` is a convenience
wrapper over the same shared function. Repeated Vim puts insert separate
markers; with `registerExtras(vim)`, `zo` expands one under the cursor and `zO`
expands all. Pass `{ collapseText: false }` to
`input.readClipboard()` to leave text uncollapsed for the caller to handle.
Plain text infers linewise puts from a trailing newline; reads matching the Vim
instance's last clipboard write preserve that write's kind. IO is ordered so a put waits
for preceding writes. `vim.waitForIdle()` waits for outstanding clipboard IO and async mapping/put
work across all registered views.
Delayed puts are discarded after intervening editing/navigation, focus loss,
or controller replacement; consecutive `p/P` commands stay ordered.

Search, macros, numbered registers, uppercase register append, blockwise
selection, and `%` matching for comment delimiters/preprocessor directives are
not implemented.

### Optional extras

`new Vim()` registers standard mappings through `registerBuiltins`. Zaly's QOL
mappings are opt-in for embedders and enabled by the Zaly CLI:

```ts
import { Vim, registerExtras } from "@zaly/tui/vim"

const vim = new Vim()
registerExtras(vim)
```

The put, blank-line, and paste-expansion mappings below run in Normal mode:

| Mapping | Placement | Behavior |
| --- | --- | --- |
| `]p` / `[p` | Below / above | Put linewise, matching the first pasted line's indentation to the current line. |
| `>p` / `>P` | Below / above | Put aligned lines, then shift the pasted lines one level right. |
| `<p` / `<P` | Below / above | Put aligned lines, then shift the pasted lines one level left. |
| `]<space>` / `[<space>` | Below / above | Add blank lines, retaining the caret on its current character. |
| `zo` / `zO` | Current marker / all markers | Expand collapsed text pastes without expanding image/file attachments. |

Extras also make the `y` operator retain its pre-yank caret position for motions,
text objects, doubled linewise yanks, and Visual selections. Visual yanks leave
Visual mode but keep the active endpoint's position. Register writes, clipboard
routing, rich fragments, and yank highlighting are unchanged. `Y` uses its
standard forward-yank behavior, which already retains the caret.

Aligned puts preserve relative indentation and empty lines, use the target
view's effective tab and indentation policy, and do not modify their
source register. They accept register prefixes and counts, preserve rich
attachment fragments, and repeat semantically with `.` at the new target's
indentation. Blank-line mappings also accept counts and `.`. Each edit undoes
as one operation. Paste-marker expansion preserves the cursor's logical
location and leaves registers unchanged.

`<A-j>` / `<A-k>` move the current logical line down/up in Normal mode, or
move all lines touched by a Visual selection. Counts specify the distance of
the entire move. The caret's logical column and the Visual selection's kind
and direction are retained, so the shortcut can be repeated. Indentation is
preserved exactly; these mappings do not run a reindent engine. Moving beyond
either boundary is a no-op, not a partial move. Each move is one undo step and
leaves registers and attachment identities/payloads untouched. Insert mode has
no Alt-J/K mapping.

Extras add combined text objects in operator-pending and Visual mode:

- `iq` / `aq`: select inside/around any single-quoted, double-quoted, or backtick pair.
- `ib` / `ab`: select inside/around any `()`, `[]`, or `{}` pair. Angles are not part
  of this alias. Without extras, `b` remains the standard parentheses-only alias.

Inner aliases retain padding; around aliases include the delimiters but do not
absorb adjacent whitespace. Searches prefer a covering pair, otherwise the next
pair, on the reference lines first and then within a 50-line neighborhood.
Counts grow through enclosing pairs or advance to later pairs. Multiline pairs,
escaped delimiters, and rich attachment fragments are supported. These searches
are delimiter-based, not language parsers. Existing `i(`/`i)` and other bracket
mappings retain their regular Vim whitespace behavior.

Extras are excluded from Neovim-clean conformance tests and have separate tests.

### Shared options and function mappings

`Vim` owns options, mappings, registers, clipboard IO, and typed per-view editing
state. One executor operates on explicitly targeted buffers and views. Create
adapters from one instance to share configuration and registers between inputs.
Each view retains its mode, Visual anchor, and insertion undo group; undo
history belongs to its buffer. Pending input belongs to the active command and
is cancelled on deactivation. Separate `Vim` instances isolate configuration
and state. Built-ins use the same `vim.map()` and `vim.api` operations as custom
mappings.

```ts
vim.opt.wrap = true
vim.opt.linebreak = true
vim.opt.leader = " "
vim.opt.timeoutlen = 1000

vim.map("<leader>c", () => "ciw")
vim.map("jj", "<esc>", { mode: "i" })
const remove = vim.map("ic", ({ buf }) => ({
  range: { start: { line: 0, column: 0 }, end: buf.positionAt(buf.length) },
}), { mode: ["v", "o"] })
```

Modes accept `n/i/v/o` or `normal/insert/visual/operator`. Omitted mode means Normal only.
Mapping precedence is node actions (bound targets, then the focus chain), ordinary
user mappings, non-node actions, fallback mappings, then built-ins. Set
`{ default: true }` for a fallback below action bindings and ordinary mappings;
`registerExtras()` uses this option. Within a mapping layer, later registrations
win for identical key sequences. Nonrecursive right-hand sides still execute
built-ins only, excluding extras and action bindings.
Key notation supports literal sequences, `<ctrl-c>`/`<C-c>`, `<esc>`, `<space>`,
and symbolic `<leader>`; changing the leader updates existing mappings.
Angle-bracket keys use the same [modifier and alias rules](../guide/input#key-patterns)
as ordinary bindings. `<M-h>` and `<D-h>` both mean Meta/Super/Command;
`<A-h>` means Alt and remains distinct.
Modifier names are case-insensitive, but character case is preserved:
`<C-h>` is Ctrl+H, while `<C-H>` and `<C-S-h>` are Ctrl+Shift+H.
`<H>`, `<S-h>`, and literal `H` address the same shifted letter. `<Escape>`,
`<CR>`, `<BS>`, `<NL>`, `<Bar>`, `<Bslash>`, and `<lt>` are named aliases.
Explicit shifted punctuation mappings such as `<S-4>` take precedence over
literal text mappings when the terminal supplies the physical key; otherwise
text commands such as `$` continue to use the reported character.
Mappings return cleanup functions. Removing an override reveals the underlying
mapping, and changes apply to existing controllers without resetting editing
state. Input-level layout and editing properties override controller defaults.
The Vim adapter supplies live defaults for standalone views too; it removes its
own binding on detach. Indentation, aligned puts, Tab, and newline operations all
read the target view's effective policy, not separate global values.

Mapping callbacks receive `VimContext`: `vim`, command-bound `api`, `buf`,
`view`, `cursor` (logical `{ line, column }`), `offset`, `count`, `mode`, pending
`operator`, and `yank`. `replaying` identifies a semantic change replay.
In Visual mode, `anchor` identifies the original anchor before linewise
selection bounds expand to whole rows.
Positions are zero-based, with UTF-16 columns and one unit per inline object;
ranges are half-open. `buf.positionAt(offset)` and `buf.offsetAt(position)`
convert between coordinate systems. A linewise range ending at EOF can set
`finalEmpty: true` to include the zero-width last line after a terminal newline;
register capture then includes that line's separator as well.

Callbacks can perform operations through `ctx.api` and return nothing:

```ts
vim.map("q", async (ctx) => {
  const character = await ctx.api.getchar(ctx.view)
  if (character === undefined) return
  const offset = ctx.buf.text.indexOf(character, ctx.offset + 1)
  if (offset !== -1)
    ctx.api.move(ctx.view, ctx.buf.positionAt(offset), { inclusive: true })
}, { mode: ["n", "v", "o"] })
```

`getchar(view, { newline?: boolean })` waits for one literal grapheme rather than
running its mapping. Cancellation or an invalid target yields `undefined`.
Subsequent keys wait until the callback settles. `waitForIdle()` waits for
settling work, but not for a character the user has not supplied yet.

`move(view, position, options)` moves, extends Visual selection, or supplies a
pending operator. `select(view, range)` supplies an explicit selection/range.
A callback that returns nothing after moving the buffer cursor or changing its
selection also supplies that movement/range to a pending operator. Counts,
undo, and semantic `.` replay use the same completion path as returned motions;
character answers are recorded and supplied when the callback is replayed.

`operator(view, fn, motion?)` starts an operator; supplying a motion callback
applies it immediately using that semantic target. The target receives the
combined count and is recorded for `.` just like an ordinary operator motion.
Visual mode uses the active selection instead.

`moveLines(view, delta)` provides the same Normal/Visual line-moving primitive;
it returns `false` for a no-op or unsupported mode, and rejects noninteger deltas.
Positive deltas move down and negative deltas move up. It reorders logical lines
without serializing attachment labels or allocating new object identities.

Other explicit operations include `breakUndo(view)`, `operator(view, fn, motion?)`, `setMode(view, mode,
options)`, `put(view, following?)`, `replace(view, character)`, `repeat(view)`,
`swapSelection(view)`, `restoreSelection(view)`, and `cancel(view)`. Buffer edits
include `insert(buffer, text)`, `insertFragment(buffer, fragment)`, and
`transaction(buffer, fn)`. `put` also accepts `{ following?, transform? }`: a
pure `transform(register, ctx)` callback prepares a derived register without
changing the stored register or the buffer. It runs at the actual target,
including deferred clipboard reads and dot replay.
Attachment/clipboard preparation is shared with the
ordinary Input editing API and is not restricted to Vim mode.

`vim.api` targets the supplied buffer/view; `ctx.api` additionally enforces the
originating command's lifetime. Keep using `ctx.api` after awaiting: cancelled
commands cannot apply late edits to another focused view.

Callbacks can also return one unambiguous structural result:

- A string executes keys, just like a string mapping RHS.
- `{ position, inclusive?, linewise?, column? }` moves, extends Visual selection,
  or supplies a pending operator with its range.
- `{ range }` selects a range or supplies it to a pending operator.
- `{ operator }` begins an operator or applies it to the active selection.
- `{ find: "f" | "F" | "t" | "T" }` waits for a literal target character;
  `{ find: "next" | "previous" }` repeats the remembered character find.
- `{ replace: "character" }` waits for a character to replace the counted
  graphemes or active Visual selection.
- `{ repeat: "change" }` repeats the last recorded change.
- `{ visual: "restore" | "swap" }` restores the previous selection or swaps the
  active endpoint of a Visual selection.
- `{ mode: "insert", insert?: { position, text }, position? }` enters Insert mode.
  The optional insertion runs before the final caret positioning, in the same
  undo group as subsequent typing. Both positions use logical coordinates.
- `undefined` completes the action; cursor/selection effects are interpreted as
  described above.

Operators receive `(range, ctx)` and may return `{ mode, position, record }`.
`record` overrides whether the operation becomes the dot-repeat recipe; by
default it is recorded when the document changes. Valid no-op transforms such
as uppercasing an already-uppercase word can set `record: true`.
The
controller owns counts, repeated operators, mode transitions, and undo.
Functions such as `nextWord`, `innerWord`, `deleteText`, `change`, `yank`,
`characterFind`, `repeatFind`, and `replaceCharacter` are exported from
`@zaly/tui/vim` and can be mapped directly or composed. Character-find memory is
owned by those helpers and shared by views of the same Vim instance.

Plugin variables are separate from typed editor state: `vim.g` is
instance-global, `vim.b(buffer)` is buffer-local, and `vim.w(view)` is view-local.
Each is a mutable string-keyed dictionary; use a plugin-specific key to avoid
collisions. Two views of one buffer share `b` variables but not `w` variables.
`vim.opt` is the live, validated `VimOpt` store. Supply initial values through
`new Vim({ opt: { ... } })`; clipboard providers and notification/error hooks
are separate constructor arguments. `defaultVimOpt` exports the immutable
clean-Neovim-style library defaults. The CLI independently defines its own
editor defaults under `config.vim.opt`: Insert mode, Space leader, `unnamedplus`,
word wrapping, two-column tabs/shifts, rounded shifts, and a 300 ms mapping timeout.

For hosts that only need defaults or validation without loading the editor,
import `defaultVimOpt` or `validateVimOpt` from `@zaly/tui/vim/opt`.

`opt.wrap` and `opt.linebreak` are booleans. Disabling wrapping produces the
view's `"none"` policy; otherwise `linebreak` selects `"word"` or `"char"`.
The generic `BufferView.wrap` option remains the rendering-policy enum, and
explicit per-input rendering settings override the controller defaults.

`opt.initialmode` is `"normal"` by default and affects only newly attached
views. Existing views retain their current modes when it changes. Use
`vim.api.setMode(view, mode)` to change an existing view's mode explicitly.

Pass `{ signal: ac.signal }` to `vim.map()` to unregister the mapping when an
`AbortController` is aborted. An already-aborted signal skips registration;
the returned manual disposer remains available and detaches its abort listener.
A signal shared by several mappings gives the whole set one lifetime.
`registerExtras(vim)` uses this mechanism and returns `() => ac.abort()`.

String RHSs are nonrecursive by default; `{ remap: true }` permits user mapping
expansion with a bounded recursion limit. Ambiguous prefixes wait for
`timeoutlen`; exact shorter mappings run on timeout. Insert-mode prefixes
replay held text on mismatch/timeout, focus loss, or mapping changes. Waiting
for an operator's motion does not itself time out. Async mapping results are
discarded if their originating target changes before completion.

### View state and focus

`vim.attach(view)` initializes a view's typed editing state once for its lifetime.
`vim.focus` is a reactive view getter/setter; set it to an attached view or
`undefined` when keyboard focus changes. Changing focus deactivates the previous
command session, flushing held Insert text, cancelling
pending commands/async results, and finishing insertion undo groups. Blur,
unmount, and adapter replacement use the same deactivation path. Retained views
keep their Insert/Normal/Visual mode and Visual anchors; an incomplete operator
returns to Normal mode. Removing a view permanently disposes its editing state.
Mapping callbacks should use their captured context rather than re-resolve
focus after awaiting. Option/keymap changes invalidate pending prefixes
immediately, replaying held Insert-mode text. Their internal subscriptions end
with the view's lifetime. Observe editing activity through the router's
`input:*` events, which also cover inputs using ordinary keyboard editing.

<!-- widget-reference:start -->
## Props

| Name | Type | Description |
| --- | --- | --- |
| `controller?` | `InputController` | Explicit keyboard controller. Omit to inherit the router default. |
| `placeholder?` | `Reactive<string \| undefined>` | Shown dim when `value` is empty. |
| `width?` | `Size` | Render width. Defaults to `fill`. |
| `wrap?` | `WrapMode` | Logical-line wrapping policy. Defaults to word wrapping. |
| `tabWidth?` | `number` | Tab-stop width in terminal cells. Defaults to 4. |
| `expandTab?` | `boolean` | Insert spaces up to the next tab stop instead of a literal tab. |
| `autoIndent?` | `boolean` | Copy leading indentation when inserting or opening a line. |
| `shiftWidth?` | `number` | Columns per indentation shift; zero follows the effective tab width. |
| `shiftRound?` | `boolean` | Round indentation shifts to a shift-width boundary. |
| `maxHeight?` | `Reactive<number> \| (() => number)` | Maximum visible rows, including an overflow indicator. Defaults to unlimited. |
| `history?` | `readonly InputHistoryEntry[]` | Submitted input history, newest last. |
| `pasteMaxLines?` | `number` | Threshold for showing pasted content as an attachment rather than raw text |
| `pasteMaxChars?` | `number` |  |
| `canAttach?` | `(file: InputAttachment) => boolean` |  |
| `format?` | `(value: string, ctx: { style: StyleBuilder }) => MaybePromise<string>` |  |
| `renderObject?` | `EditingObjectRenderer` |  |
| `validate?` | `(value: string) => boolean` |  |

## Events

```ts
export type InputEvents = BaseEvents & {
  /** Fired when the submitted history changes. */
  history: { history: InputHistoryEntry[]; added: InputHistoryEntry }
  /** Fired when plain Enter is pressed. Payload is the current value. */
  submit: InputValue
  /** Fired when an image, file reference, or long text paste is staged as a marker.
   * Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind`
   * distinguishes images from files. Expanding a paste marker does not emit this event.
   * The `attachment` wrapper keeps its `type` separate from the event discriminator. */
  attach: { attachment: InputAttachment | Paste }
}
```

| Name | Type | Description |
| --- | --- | --- |
| `history` | `{ history: InputHistoryEntry[]; added: InputHistoryEntry }` | Fired when the submitted history changes. |
| `submit` | `InputValue` | Fired when plain Enter is pressed. Payload is the current value. |
| `attach` | `{ attachment: InputAttachment \| Paste }` | Fired when an image, file reference, or long text paste is staged as a marker. Check `attachment.type === "paste"` for collapsed text; otherwise `attachment.kind` distinguishes images from files. Expanding a paste marker does not emit this event. The `attachment` wrapper keeps its `type` separate from the event discriminator. |

## Actions

| Action | Description | Command | Default keys |
| --- | --- | --- | --- |
| `input.cursorDown` | move cursor down one line | — | `down` (non-Vim), `j` (normal), `<Down>` (normal, insert) |
| `input.cursorLeft` | move cursor left | — | `left` (non-Vim) |
| `input.cursorLineEnd` | jump to end of current line | — | `end` (non-Vim), `ctrl-e` (non-Vim) |
| `input.cursorLineStart` | jump to start of current line | — | `home` (non-Vim), `ctrl-a` (non-Vim) |
| `input.cursorRight` | move cursor right | — | `right` (non-Vim) |
| `input.cursorUp` | move cursor up one line | — | `up` (non-Vim), `k` (normal), `<Up>` (normal, insert) |
| `input.deleteCharBack` | delete the character before the cursor | — | `backspace` (non-Vim), `<BS>` (insert) |
| `input.deleteCharForward` | delete the character at the cursor | — | `delete` (non-Vim), `<Del>` (insert) |
| `input.deleteWordBack` | delete the word before the cursor | — | `ctrl-w` (non-Vim), `<C-w>` (insert) |
| `input.insertNewline` | insert a newline at the cursor (copies leading indent) | — | `shift-enter` (non-Vim), `alt-enter` (non-Vim), `ctrl-j` (non-Vim), `<shift-enter>` (normal, insert, visual, operator), `<alt-enter>` (normal, insert, visual, operator), `<ctrl-j>` (normal, insert, visual, operator) |
| `input.insertTab` | insert an indent (two spaces) at the cursor | — | `tab` (non-Vim), `<tab>` (normal, insert, visual, operator) |
| `input.paste` | paste text from the system clipboard, or attach a pasted image | — | `ctrl-v` (non-Vim), `alt-v` (non-Vim), `<ctrl-v>` (normal, insert, visual, operator), `<alt-v>` (normal, insert, visual, operator) |
| `input.redo` | redo the last undone input edit | — | `ctrl-.` (non-Vim), `<ctrl-.>` (normal, insert, visual, operator) |
| `input.submit` | submit the current value | — | `enter` (non-Vim), `<enter>` (normal, insert, visual, operator) |
| `input.undo` | undo the last input edit | — | `ctrl--` (non-Vim), `ctrl-_` (non-Vim), `<ctrl-->` (normal, insert, visual, operator), `<ctrl-_>` (normal, insert, visual, operator) |
<!-- widget-reference:end -->
