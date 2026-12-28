# Input & actions

The input layer separates three concerns:

- **Actions** — named intents (`input.cursorLeft`, `menu.next`, `global.quit`). Each registered with a `desc`, optional default keys, and an optional handler.
- **Keymap** — key pattern → action id(s). Multiple actions can share a key; dispatch tries each in order until one consumes.
- **Focus chain** — `renderer.input.focus(node)` / `node.focus()`. The focused node is where key events land; action dispatch walks up from there looking for a handler.

The separation means users rebind keys without patching the widgets that provide the actions.

## Dispatch phases

A key event flows through five phases:

```
phase 0 — bindings on explicit action targets of the focused node
phase 1 — per-node "key-capture" bubble on the focus chain
phase 2 — node action bindings → actions.dispatch
phase 3 — per-node "key" bubble on the focus chain
phase 4 — global action bindings
```

Bound targets such as selects and autocomplete get first refusal for their own
registered actions. Only visible, mounted targets participate, and this phase
does not bubble into their parents. For example, a select bound to an input
handles Up/Down before a Vim controller can interpret those keys as motions.
Keys without a target binding, including Vim `j`/`k`, continue to the controller.

Any phase can consume the event. Capture allows an input controller to interpret
a key before ordinary input action bindings. Node bindings then resolve against
the focused node and its ancestors. Unhandled keys bubble through `key`
listeners, where the default input controller inserts printable text. Global
actions run last. Programmatic action dispatch does not pass through controllers.

## Authoring actions on a widget

```ts
class MyWidget extends Node {
  override actions = {
    "my.do": (): void => {
      /* ... */
    },
    "my.undo": {
      desc: "undo last action",
      keys: ["ctrl-z"],
      fn: (): void => {
        /* ... */
      },
    },
  }
}
```

Two forms:

- **Bare function** — just the handler. Used when metadata already lives in `defaultActions` (bundled widgets use this for `input.*`, `menu.*`).
- **Object form** — `{ desc, keys, fn }`. On mount, the metadata (everything except `fn`) is auto-registered into `ctx.actions` with `extend: false`, so it contributes defaults without clobbering anything the user already configured.

## App-level actions

Register from outside a widget:

```ts
renderer.actions.register({
  "app.commit": {
    name: "commit",
    desc: "commit changes",
    keys: ["ctrl-s"],
    fn: (ctx) => {
      /* ... */
    },
  },
})
```

- `name` — optional display name (used by [`actionsSource`](../widgets/autocomplete) for `/commit`-style completion).
- `desc` — help-screen / command-palette copy.
- `keys` — default key bindings. The router rebuilds its keymap when the catalog changes.
- `fn` — handler. When present, `dispatch(id)` calls it directly (global action). When absent, dispatch walks the focus chain looking for a node with `actions[id]`.

Dispatch programmatically:

```ts
renderer.actions.dispatch("app.commit")
```

Returns `true` when something handled it, `false` otherwise.

## Mode-aware key bindings

Ordinary input uses `keys`. Vim input uses the mode fields, with Vim notation:

```ts
renderer.actions.register({
  "select.next": {
    keys: ["down"],
    normal: ["j", "<Down>"],
    insert: ["<Down>"],
  },
  "select.close": {
    keys: ["esc"],
    normal: ["<Esc>"],
  },
})
```

The mode fields are `normal`, `insert`, `visual`, and `operator`. Supplying any
mode field replaces all Vim defaults for that action; omitted modes have no
binding. Without mode fields, ordinary `keys` become single-key Vim mappings in
every mode. Empty arrays explicitly clear bindings.

Vim mappings support sequences and `<leader>`. They resolve through the same
engine as `vim.map()`: node actions (bound widgets, then the focus chain) precede
ordinary user mappings, then non-node actions, fallback mappings, and built-ins.
Bundled extras use `{ default: true }` to register fallbacks. Literal answers, such as the character following `f`, do
not invoke mappings. Action handlers receive `ctx.count` and `ctx.explicitCount`
from Vim; counted navigation can use the count directly.

`input.mode` is readonly and supplied by `controller.getMode(view)`, or
`undefined` for ordinary input. It reports the individual view's mode, not the
Vim instance's global focus. Programmatic `actions.dispatch()` remains available
in every mode.

Registration resolves authored definitions into `Action.keys` (canonical ordinary
patterns) and `Action.vim` (mode-keyed Vim sequences). Missing properties remain
absent so metadata-only registrations preserve existing bindings. The catalog
has no top-level mode fields.

`whichKey({ node })` limits the action list to that widget but selects shortcuts
using the focused input's live mode; an explicit `mode` overrides that context.
It returns string bindings and suppresses keys claimed by higher-priority
entries. Which-key widgets update on input mode and focus changes.

## Key patterns

Bindings use dash-separated modifiers and one key, such as `ctrl-h` or
`ctrl-shift-h`. Modifier names and named keys are case-insensitive; printable
characters retain their case. Modifier order does not matter.

| Modifier               | Accepted names                              |
| ---------------------- | ------------------------------------------- |
| Control                | `ctrl`, `control`, `c`                      |
| Shift                  | `shift`, `s`                                |
| Alt                    | `alt`, `a`                                  |
| Meta / Super / Command | `meta`, `m`, `super`, `d`, `cmd`, `command` |

An uppercase ASCII letter implies Shift: `C-H`, `Ctrl-Shift-h`, and
`ctrl-shift-H` all canonicalize to `ctrl-shift-h`, distinct from `ctrl-h`.
This applies with every modifier. Punctuation does not imply a particular
Shift combination: `!` and `shift-1` remain distinct, since layouts differ.
Duplicate modifiers (including aliases such as `c-ctrl-h`) are rejected.

Named-key aliases include `Escape` → `esc`, `BS` → `backspace`,
`CR` / `Return` → `enter`, `Del` → `delete`, and `Ins` → `insert`.
`Space`, `lt`, `Bslash`, and `Bar` name space, `<`, `\`, and `|` respectively.
`NL` / `NewLine` name `ctrl-j`. Aliases work after modifiers too:
`Ctrl-Escape` canonicalizes to `ctrl-esc`.

Keyboard events expose `alt` and `meta` as distinct flags. `meta` covers the
Windows/Linux Super key, macOS Command, and terminal Meta. Extended CSI reports
fold both Kitty's Super bit (8) and Meta bit (32) into `meta`, including modified
arrows and function keys. `super`, `cmd`, `command`, and `d` are aliases for
`meta`; `<M-h>` and `<D-h>` therefore address the same binding, distinct from
Alt+H. Legacy input cannot represent every distinction, such as Ctrl+H versus
Backspace or Ctrl+Shift+H versus Ctrl+H. Bindings remain distinct even when a
terminal cannot report them.

## Global key bindings

For quick one-offs where a named action would be overkill:

```ts
const unbind = renderer.bind("ctrl-s", () => {
  save()
  return true // consume
})
```

Fires after focused-node listeners and keymap actions. Returning `true` marks the event consumed. Call the returned `unbind()` to detach.

## Keymaps

Action `.keys` entries are the single source of truth for default bindings — the registry builds the router's keymap from them. To override, configure per-action:

```ts
renderer.actions.register({ "my.undo": { keys: ["ctrl-z"] } })
```

The registry's `onChange` hook rebuilds the router's keymap index.

## Clipboard

The [`input`](../widgets/input) widget's `input.paste` action queries the OS clipboard directly via the platform's native tool. Press `ctrl-v`, or `alt-v` if the terminal captures `ctrl-v` for its own text paste.

The `clipboard` module exposes the same capability for app-level use.

```ts
import { clipboard } from "@zaly/tui/clipboard"

// Read the richest content the OS has. Returns undefined when the
// clipboard isn't reachable.
const content = await clipboard.read()
if (content?.kind === "text") console.log(content.text)
if (content?.kind === "image") console.log("image at", content.path)
if (content?.kind === "files") console.log("files:", content.paths)

// Or narrow the probe to one kind — useful when you only care about text.
const text = await clipboard.read("text")

// Write plain text back.
await clipboard.write("hello")

// Clear the cached provider (useful after changing sessions).
clipboard.reset()
```

### Content shape

`clipboard.read()` returns a discriminated union so listeners can pattern-match without parsing MIME strings:

| kind    | payload                               | notes                                                           |
| ------- | ------------------------------------- | --------------------------------------------------------------- |
| `text`  | `{ text: string }`                    | The common case.                                                |
| `image` | `{ path: string, type: "image/png" }` | Image bytes written to a temp PNG — the caller takes ownership. |
| `files` | `{ paths: string[] }`                 | Real filesystem paths, e.g. from a file manager copy.           |

### Provider detection

The detection order mirrors Neovim's clipboard provider:

1. **macOS** → `pbpaste` + `osascript` (image probe).
2. **Wayland** → `wl-paste`.
3. **X11** → `xsel`, falling back to `xclip`.
4. **WSL** → `win32yank.exe` (if installed).
5. **Windows** → PowerShell `Get-Clipboard`.

The chosen provider is cached per process. `clipboard.reset()` clears the cache.

### SSH and OSC 52

Under SSH, `clipboard.write(text)` uses **OSC 52** instead of a native tool so the write routes through the user's local terminal — otherwise you'd be writing to the remote box's clipboard, which isn't what the user wants.

> [!NOTE]
> OSC 52 is fire-and-forget. Some terminals gate it behind a prompt or disable it entirely (Neovim disables it outside SSH by default for the same reason). `@zaly/tui` only engages OSC 52 when running under SSH.

### Input attachments

When the clipboard holds an image or file references, the [`input`](../widgets/input) widget's `input.paste` action doesn't try to stuff binary data into the buffer. Instead it emits an `attach` event with a discriminated payload — listeners decide how to handle it (upload, embed, render inline, …):

```ts
input({ placeholder: "…" }).on("attach", ({ attachment }) => {
  if (attachment.type === "paste") return
  if (attachment.kind === "image") stream.append(image(attachment.path))
  if (attachment.kind === "file") stream.append(markdown(`*attached:* \`${attachment.path}\``))
})
```

Short text pastes go inline at the cursor. Long text pastes become a marker and emit
`attach` with `{ attachment: { type: "paste", text } }`. Paste the same text again
with the cursor immediately after the marker to expand it without emitting another
`attach` event.

## See also

- [Autocomplete](../widgets/autocomplete) — builds on the action registry for slash-command completion.
- [Input widget](../widgets/input) — the text input whose editing commands live in this system.
