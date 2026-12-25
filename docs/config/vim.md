---
outline: [2, 3]
---

# Vim Mode

Edit prompts with Vim motions, operators, text objects, registers, and repeatable
changes. Vim mode applies to the composer and the text inputs in dialogs and
pickers—not to the conversation transcript or your external editor.

Zaly implements a focused subset of Vim editing. It does not embed Neovim, read
your `vimrc`/`init.lua`, or load Vim plugins.

## Enable Vim mode

Choose **Vim Mode** in `/config`, or add this to
`~/.config/zaly/config.json`:

```json
{
  "vim": {
    "enabled": true
  }
}
```

Use `/reload` after editing configuration files manually. Vim mode is disabled by
default. See [Config Files](./index.md) for project configuration and path overrides.

Inputs start in **Insert mode**, so you can type immediately. Press `Esc` to enter
Normal mode, then `i` to resume typing. The default footer shows the focused input's mode
and pending operator; the terminal cursor is a bar in Insert mode and a block in
Normal and Visual modes.

Each input retains its own mode and undo history. Mappings, registers, the last
character find, and the last repeatable change are shared between Vim inputs.
Moving focus cancels incomplete commands, so a partially typed operator or
character find does not continue in another input.

## Modes and everyday editing

| Mode             | What it does                                                      | Common transitions                                                  |
| ---------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| Insert           | Type and edit text.                                               | `Esc` enters Normal.                                                |
| Normal           | Navigate and start editing commands.                              | `i`, `a`, `I`, `A`, `o`, `O` enter Insert; `v`/`V` enter Visual.    |
| Visual           | Select characters or whole lines, then apply an operator.         | `v` selects characters; `V` selects lines; `Esc` returns to Normal. |
| Operator-pending | Wait for the motion or text object after an operator such as `d`. | Complete the command, or press `Esc` to cancel.                     |

`Enter` keeps its application meaning, such as submitting the composer or
accepting a picker item. Use `Shift+Enter`, `Alt+Enter`, or `Ctrl+J` for a newline
in the composer. See [Keybindings](../reference/keybindings.md) and `/help` for
application shortcuts.

Escape first leaves Insert/Visual mode or cancels an incomplete command. When
already idle in Normal mode, an application's Normal-mode Escape binding can
close the picker or stop a running turn.

### Insert-mode movement

Insert-mode Left/Right and Home/End use Vim's movement helpers. Left/Right stop
at logical line boundaries; Right and End can reach the insertion position after
the last character. Up/Down use the input's vertical actions: move by wrapped
screen rows, then browse submitted history at the input boundary. Printable
motion keys such as `hjkl`, `0`, `$`, and Space remain text in Insert mode.

Insert `Ctrl+E` copies the character at the same display column from the line
below; `Ctrl+Y` copies from the line above. They do not invoke ordinary end-of-line
or application copy actions.

### Motions

| Keys                           | Movement                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `h`, `j`, `k`, `l`; arrow keys | Left, down, up, right. See [wrapped lines and extras](#wrapped-lines-and-extras) for vertical movement. |
| `w`, `b`, `e`; `W`, `B`, `E`   | Move by words or whitespace-separated WORDs.                                                            |
| `ge`, `gE`                     | End of the previous word or WORD.                                                                       |
| `0`, `^`, `$`, `g_`            | Line start, first nonblank, line end, last nonblank.                                                    |
| `+`, `-`, `_`                  | First nonblank on a following, preceding, or counted line.                                              |
| `gg`, `G`                      | First or last line; a count selects a line.                                                             |
| `gj`, `gk`                     | Down/up by wrapped screen rows.                                                                         |
| `f{char}`, `F{char}`           | Find a character forward/backward on the current line.                                                  |
| `t{char}`, `T{char}`           | Stop just before/after that character.                                                                  |
| `;`, `,`                       | Repeat the last character find, or repeat it in the opposite direction.                                 |
| `{`, `}`; `(`, `)`             | Previous/next paragraph or sentence.                                                                    |
| `%`                            | Matching `()`, `[]`, or `{}` delimiter; `50%` jumps halfway through the draft.                          |
| `N\|`                          | Go to terminal-cell column `N`, counting from one.                                                      |

Counts compose with motions and operators: `3w` advances three words, `d2w`
deletes two words, and `2d3w` applies six word motions. The character after
`f`/`F`/`t`/`T` is literal: `fj` finds the letter `j`, even if `j` has a mapping.

### Changes, selections, and text objects

| Keys                                 | Edit                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `d`, `c`, `y` + motion/object        | Delete, change, or yank a range. Change enters Insert mode.                      |
| `dd`, `cc`, `yy`                     | Delete, change, or yank whole lines.                                             |
| `x`, `X`; `s`, `S`                   | Delete forward/backward; substitute characters or whole lines.                   |
| `D`, `C`, `Y`                        | Delete/change/yank through the end of the line.                                  |
| `i`, `a`, `I`, `A`                   | Insert before/after the cursor, at the first nonblank, or at line end.           |
| `o`, `O`                             | Open an indented line below/above and enter Insert.                              |
| `r{char}`                            | Replace characters without entering Insert; accepts a count or Visual selection. |
| `p`, `P`                             | Put after/before the cursor, or replace a Visual selection.                      |
| `>`, `<` + motion/object; `>>`, `<<` | Indent/unindent a range or whole lines.                                          |
| `J`, `gJ`                            | Join lines with Vim spacing, or without added spacing.                           |
| `gu`, `gU`, `g~` + motion/object     | Lowercase, uppercase, or toggle case. Double the final key for whole lines.      |
| `~`; Visual `u`, `U`, `~`            | Toggle characters; transform the selection's case.                               |
| Visual `o`/`O`; `gv`                 | Swap selection endpoints; restore the previous Visual selection.                 |
| `u`, `Ctrl+R`; `.`                   | Undo, redo, repeat the last change.                                              |

Combine an operator with a text object, or select the object in Visual mode:

- `iw`/`aw`, `iW`/`aW`: inside/around a word or WORD.
- `ip`/`ap`, `is`/`as`: inside/around a paragraph or sentence.
- `i(`/`a(`, `i[`/`a[`, `i{`/`a{`, `i<`/`a<`: inside/around paired delimiters.
  Closing delimiters are aliases, and balanced objects support nesting.
- `i"`/`a"`, `i'`/`a'`, and inner/around backticks: quoted text on the current line.
- With extras enabled, `iq`/`aq` select any quote kind and `ib`/`ab` select any of
  `()`, `[]`, or `{}`. Without extras, `b` is the parentheses alias.

For example, `ciw` replaces a word, `da(` deletes a parenthesized expression,
`yip` copies a paragraph, and `gUiw` uppercases a word. Angle-bracket objects match
paired delimiters, not HTML/XML elements. Text objects are delimiter-based, not
language-aware parsers.

### Undo and repeat

An Insert session is one undo group until you leave Insert mode. Change plus its
following inserted text undoes together. Extras split prose undo groups after
commas, periods, and semicolons; the full insertion still remains repeatable.

`.` repeats the last recorded change at the current cursor, including insertions,
operators, replacements, and rich puts. A count overrides the recorded count.
Visual repeats adapt their recorded motions/text objects to the new location.
Each repeat is one undoable edit. A repeated clipboard put reads the clipboard
again rather than reusing an old snapshot.

## Registers, clipboard, and attachments

Zaly defaults to `vim.opt.clipboard: "unnamedplus"`: ordinary yanks/cuts write to
the system clipboard, and `p`/`P` read its current content.

| Prefix/example | Register                                                                      |
| -------------- | ----------------------------------------------------------------------------- |
| `yiw`, `p`     | The default register: system clipboard under `unnamedplus`.                   |
| `"ayiw`, `"ap` | Named register `a`; named registers `a`–`z` are independent of the clipboard. |
| `"+yiw`, `"+p` | Explicit system clipboard access, regardless of the default policy.           |
| `"_dw`         | Black-hole register: discard the cut without changing registers.              |

Set `"clipboard": ""` under `vim.opt` to keep ordinary operations in the internal
unnamed register. Explicit `"+` operations still use the system clipboard.
Clipboard reads need a supported provider; an empty/unavailable clipboard leaves
the draft unchanged. Vim clipboard edits do not emit a notification for every edit.

Registers preserve attachment objects and collapsed pastes, not just their visible
labels. Clipboard `p`/`P` uses the same content preparation as ordinary input paste,
including supported image/file attachments and long-text collapse. Pasting rich
content creates fresh markers. Clipboard reads are ordered; moving, editing, or
changing focus before a delayed put completes can cancel that put.

In Visual mode, `p` replaces the selection and saves the removed content in the
default register. `P` replaces it without changing that register. An explicitly
named source register remains unchanged.

## Wrapped lines and extras

`vim.extras` is enabled by default. Set it to `false` for the standard mapping set:

```json
{
  "vim": {
    "enabled": true,
    "extras": false
  }
}
```

Vim's built-in `j`/`k` move by logical lines; `gj`/`gk` move by wrapped screen
rows. At the Vim mapping layer, extras make uncounted `j`/`k` and Up/Down use
screen rows in Normal and Visual mode; an explicit count requests logical lines.

Zaly's default input vertical actions take precedence in Normal and Insert mode.
They use screen-row movement and browse submitted history at the boundary, rather
than using extras' counted-motion behavior. Set both `input.cursorUp` and
`input.cursorDown` to `{ "insert": [] }` in `keymap` to opt those actions out of
all Vim modes and use native Vim/extras movement instead of history navigation.

Extras also provide:

| Mapping                | Behavior                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `]p`, `[p`             | Put linewise below/above, matching the first pasted line's indentation.                                      |
| `>p`, `>P`; `<p`, `<P` | Put aligned lines below/above, then indent or unindent the pasted lines.                                     |
| `]<Space>`, `[<Space>` | Add counted blank lines below/above without moving the caret off its current character.                      |
| `zo`, `zO`             | Expand the current collapsed text paste, or all collapsed text pastes; image/file attachments stay attached. |
| `Alt+J`, `Alt+K`       | Move logical lines down/up in Normal or Visual mode, retaining indentation and selection.                    |
| Visual `>`, `<`        | Shift indentation and reselect the Visual area.                                                              |
| `iq`/`aq`, `ib`/`ab`   | Combined quote/bracket text objects.                                                                         |
| Insert `,`, `.`, `;`   | End the current prose undo block after the punctuation.                                                      |

Extras keep the caret in place when yanking backward, text objects, whole lines,
or Visual selections. Aligned puts preserve relative indentation and rich
attachments, accept counts/register prefixes, and support `.`. Alt-line moves do
not reindent and leave registers unchanged. They have no Insert-mode binding.

Extras are fallback mappings below action bindings and ordinary user mappings.
A bound picker handles Normal-mode `j`/`k` and Up/Down as item navigation. Input
vertical actions also outrank extras; extras apply when no higher-priority
binding handles the key.

## Configure shortcuts

Use `keymap` in `config.json` for action bindings. There is no separate Vim keymap
namespace or extra wrapper around each action's configuration:

```json
{
  "keymap": {
    "app.copy": ["ctrl-y"],
    "select.next": {
      "keys": ["down", "ctrl-n"],
      "normal": ["j", "<Down>"],
      "insert": ["<Down>", "<C-n>"]
    },
    "select.prev": {
      "keys": ["up", "ctrl-p"],
      "normal": ["k", "<Up>"],
      "insert": ["<Up>", "<C-p>"]
    },
    "select.close": {
      "keys": ["esc"],
      "normal": ["<Esc>"]
    },
    "app.help": {
      "normal": ["<leader>?"]
    }
  }
}
```

- A string or string array is shorthand for ordinary `keys`.
- `keys` uses ordinary chord notation, such as `ctrl-n` or `shift-enter`.
- `normal`, `insert`, `visual`, and `operator` use Vim notation and accept sequences.
- If **any mode field is supplied**, those fields completely define the action's
  Vim bindings. Omitted modes have no binding—even when ordinary `keys` exist.
- With **no mode fields**, ordinary `keys` also supplies single-key mappings in
  every Vim mode.
- Empty arrays explicitly clear bindings: `[]` clears ordinary keys and their
  Vim fallbacks; `{ "normal": [] }` clears Vim bindings while preserving ordinary keys.

The `select.close` example deliberately binds Escape only in Normal mode under
Vim. Otherwise a keys-only Escape binding would override Vim's Insert-mode Escape.

Ordinary horizontal cursor and line-boundary actions opt out of Vim using an empty mode field, such as
`{ "insert": [] }`. This prevents their `keys` from overriding native arrows or
Home/End in any Vim mode; it does not disable Vim's own mappings. Picker navigation
still has explicit mode bindings. `Ctrl+U`/`Ctrl+D` scroll the streaming conversation
area, including while the composer is focused in Insert or Normal mode.
PageUp/PageDown also retain their application bindings.

Action lookup uses the focused input's own mode. Mapping precedence is:

1. Node actions: bound widgets first, then the focused node and its ancestors.
2. Ordinary user/plugin Vim mappings.
3. Non-node actions, such as global application handlers.
4. Fallback Vim mappings, including bundled extras.
5. Built-ins.

One Vim resolver owns sequences: an action bound to bare `j` does not steal the `j` in `gj` or literal
`fj`. Vim counts reach action handlers; select next/previous handlers use them for
counted item navigation. Higher-priority custom mappings can change the result.

`/help` shows Vim bindings and a mode column when Vim is enabled. Without Vim it
shows ordinary shortcuts without that column. Which-key hints follow the focused
input's mode. Programmatic action execution is not restricted by binding modes.

### Key notation and prefixes

Write literal sequences as `gj`, `ciw`, or `jk`. Angle brackets represent a single
special key or chord: `<Esc>`, `<CR>`, `<Tab>`, `<BS>`, `<Down>`, `<C-r>`, `<A-j>`.

`<leader>` defaults to **Space** in Zaly. Change `vim.opt.leader` to another key or
sequence; existing mappings expand the live value. `<A-h>` means Alt, while
`<M-h>` and `<D-h>` mean Meta/Super/Command. `<C-h>` and `<C-H>` differ: the latter
includes Shift. `<lt>` and `<gt>` address literal angle brackets in notation.

Ambiguous mapping prefixes wait for `timeoutlen` milliseconds. An exact shorter
mapping can run when that timeout expires. Insert-mode prefixes hold text while
waiting and replay it on mismatch or timeout, so a `jk` escape mapping does not
lose a lone `j`. Waiting for an operator's motion does not itself time out.
Terminal support varies, particularly for Alt, shifted keys, and modified Enter.

## Options

Put persistent preferences under `vim.opt` in your user or trusted project config:

```json
{
  "vim": {
    "enabled": true,
    "extras": true,
    "opt": {
      "initialmode": "insert",
      "leader": " ",
      "clipboard": "unnamedplus",
      "wrap": true,
      "linebreak": true,
      "autoindent": true,
      "expandtab": false,
      "shiftwidth": 2,
      "tabwidth": 2,
      "shiftround": true,
      "joinspaces": false,
      "timeoutlen": 300
    }
  }
}
```

These are Zaly's defaults, not the standalone Vim library defaults.

| Option        | Default         | Meaning                                                                                    |
| ------------- | --------------- | ------------------------------------------------------------------------------------------ |
| `initialmode` | `"insert"`      | Mode for newly attached inputs: `"insert"` or `"normal"`. Existing inputs keep their mode. |
| `leader`      | `" "`           | Space; expands `<leader>` in mappings. Cannot contain `<leader>` itself.                   |
| `clipboard`   | `"unnamedplus"` | System clipboard for default register operations; `""` uses the internal unnamed register. |
| `wrap`        | `true`          | Wrap input text. `false` disables wrapping.                                                |
| `linebreak`   | `true`          | Prefer word boundaries when wrapping; `false` wraps at any character.                      |
| `autoindent`  | `true`          | Copy leading indentation for newlines and opened lines.                                    |
| `expandtab`   | `false`         | Use spaces instead of tabs for typed Tab and indentation shifts.                           |
| `shiftwidth`  | `2`             | Indentation columns per shift; `0` uses the input's effective tab width.                   |
| `tabwidth`    | `2`             | Display width of tabs, at least one column.                                                |
| `shiftround`  | `true`          | Round shifts to shift-width boundaries.                                                    |
| `joinspaces`  | `false`         | Add a second space after sentence punctuation when joining with `J`.                       |
| `timeoutlen`  | `300`           | Mapping-prefix timeout in milliseconds; zero is allowed.                                   |

Option changes and toggling extras update the active Vim instance without
resetting modes, registers, or undo history. Explicit per-input rendering/editing
options override shared defaults. Disabling Vim removes the modal controller;
re-enabling creates a new Vim instance.

## Customize with a plugin

Use a plugin for mappings that execute keys, compute motions, or call application
actions. Create **`~/.config/zaly/plugins/vim.ts`**:

```ts [~/.config/zaly/plugins/vim.ts]
import type { PluginApi } from "@zaly/plugin"

export default function vim(api: PluginApi) {
  if (!api.ui.interactive) return

  // Insert-mode chord: jk returns to Normal mode.
  api.vim.map("jk", "<Esc>", {
    desc: "Normal mode",
    mode: "insert",
  })

  // These motions also work with selections and operators, such as dL.
  api.vim.map("H", "^", {
    desc: "First nonblank",
    mode: ["normal", "visual", "operator"],
  })
  api.vim.map("L", "$", {
    desc: "End of line",
    mode: ["normal", "visual", "operator"],
  })

  // Omitted mode means Normal only. Space c changes the current word.
  api.vim.map("<leader>c", "ciw", { desc: "Change word" })

  // Use braces: this callback completes without returning execAction's boolean.
  api.vim.map(
    "<leader>?",
    () => {
      api.ui.execAction("app.help")
    },
    { desc: "Show help" }
  )
}
```

Enable Vim mode before loading this plugin, then run `/reload`. Plugin mapping
registrations are removed automatically on unload/reload; you do not need to
register their disposers yourself. A returned disposer can remove a mapping early.
Plugins load from the configured user directory, which can differ from
`~/.config/zaly`; see [Paths](../reference/paths.md).

Without an active Vim instance, `api.vim.map()` is a no-op. If you enable Vim after
loading the plugin, or disable and re-enable it, use `/reload` to install its
mappings on the active instance. Mappings are shared by all Vim inputs, not just
the composer. Node action bindings take precedence, so a global editing mapping
does not replace a picker's local navigation. Use action `keymap` configuration
to customize those widget bindings.

String right-hand sides are **nonrecursive** by default: they execute built-ins
without expanding custom or action mappings. Set `{ remap: true }` to opt into
mapping expansion; recursion is bounded. `{ default: true }` registers a fallback
below action bindings and ordinary mappings; bundled extras use this option.
Mode options accept full names or
`n`, `i`, `v`, `o`; omitting the option means Normal only.

### Function mappings

Inside your plugin factory, callbacks can use the originating buffer/view,
counts, and command-bound operations. This motion finds the next occurrence of a
literal character anywhere later in the draft; it works with a count, Visual
selection, or an operator:

```ts
api.vim.map(
  "<leader>f",
  async (ctx) => {
    const character = await ctx.api.getchar(ctx.view)
    if (character === undefined) return

    let offset = ctx.offset
    for (let i = 0; i < ctx.count; i++) {
      offset = ctx.buf.text.indexOf(character, offset + 1)
      if (offset === -1) return
    }
    ctx.api.move(ctx.view, ctx.buf.positionAt(offset), { inclusive: true })
  },
  {
    desc: "Find in draft",
    mode: ["normal", "visual", "operator"],
  }
)
```

`getchar` consumes a literal grapheme rather than invoking its mapping. Escape or
focus loss cancels the request. Keep using `ctx.api` after awaiting: it is bound
to the original command, so a cancelled callback cannot apply late edits to a
different focused input. Cursor/selection effects can supply a pending operator;
recorded character answers are available to semantic `.` replay.

Callbacks can also return key strings, motion/range results, or an operator. See
[the TUI Vim reference](https://zaly.dev/tui/widgets/input#shared-options-and-function-mappings)
for result shapes, custom operators, buffer/view operations, and coordinate rules.

### Inspecting state and options

The plugin facade exposes:

- `api.vim.mode`: the focused Vim input's mode, or `undefined` without one.
- `api.vim.operator`: pending operator `{ keys, desc? }`, without its count or
  subsequent motion keys, or `undefined`.
- `api.vim.focus`: the focused `BufferView`, or `undefined`.
- `api.vim.maps`: registered Vim mappings; action bindings live in the action catalog.
- `await api.vim.getRegister("a")`: a register value, including rich fragments
  when present. Reading `"+"` consults the current system clipboard.
- `api.vim.opt`: live validated options. Prefer `config.json` for persisted settings.

Runtime option writes are shared state, not plugin-owned registrations: unloading
a plugin does not automatically restore previous option values. Config refreshes
apply changed configuration values without overwriting unrelated runtime-only
option changes. See the [Plugin API](../reference/plugin-api.md#api-vim) and
[plugin lifecycle](../extend/plugin-lifecycle.md#lifetime-and-ownership) for details.

## Scope and limitations

Supported editing includes characterwise/linewise Visual mode, the motions and
operators above, named/default/clipboard/black-hole registers, and semantic repeat.
It is not a full Vim command environment: search, macros, numbered registers,
uppercase register append, blockwise selection, and comment/preprocessor delimiter
matching with `%` are not implemented. Vimscript, Lua configuration, Ex commands,
and Neovim plugins are not supported. Native viewport scrolling commands such as
Normal-mode `Ctrl+U`/`Ctrl+D`/`Ctrl+E`, and Insert-mode `Ctrl+U`/`Ctrl+D` editing,
are not implemented. Zaly assigns `Ctrl+U`/`Ctrl+D` to streaming-area scrolling
instead.

For application shortcuts, check `/help`; for the complete default action list,
see [Keybindings](../reference/keybindings.md). For embedding Zaly's editor rather
than configuring the CLI, see the [TUI Input reference](https://zaly.dev/tui/widgets/input#vim-editing).
