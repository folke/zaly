# Keybindings

Default bindings, grouped by action context. A key can mean different things in the composer, a picker, or message history. Terminal support for modified keys varies. `/help` shows the active bindings, including customizations and plugins.

**Enter** submits. **Shift+Enter**, **Alt+Enter**, and **Ctrl+J** insert a
newline in the composer. Zaly supports the Kitty keyboard protocol for extended
keys on compatible terminals. If a shortcut doesn’t work, check that your
terminal isn’t intercepting it or mapping it to another action.

Override bindings with the `keymap` setting using these action IDs. Each entry
accepts a chord, a list of chords, or an object with ordinary `keys` and Vim mode
fields:

```json
{
  "keymap": {
    "app.copy": ["ctrl-y"],
    "select.next": {
      "keys": ["down", "ctrl-n"],
      "normal": ["j", "<Down>"],
      "insert": ["<Down>", "<C-n>"]
    },
    "select.close": {
      "keys": ["esc"],
      "normal": ["<Esc>"]
    }
  }
}
```

Mode fields use Vim notation, including multi-key sequences and `<leader>`.
Supplying any mode field completely defines the action's Vim bindings; omitted
modes have no binding. Without mode fields, ordinary chords also supply mappings
in every Vim mode. Empty arrays disable bindings. `/help` selects ordinary or
Vim shortcuts according to the enabled editor integration.

<!-- keys:start -->
| Action | Keys | Description |
| --- | --- | --- |
| `app.cancel` | `ctrl-c` (non-Vim), `<ctrl-c>` (normal, insert, visual, operator) | Clear the composer, close the picker, or press twice to exit zaly. |
| `app.copy` | `ctrl-y` (non-Vim) | Copy (yank) the current selection or composer input to the clipboard. |
| `app.scroll-bottom` | `end` (non-Vim), `ctrl-down` (non-Vim), `<C-Down>` (normal, insert) | Scroll to the bottom of the message history. |
| `app.scroll-down` | `pagedown` (non-Vim), `ctrl-d` (non-Vim), `<pagedown>` (normal, insert, visual, operator), `<ctrl-d>` (normal, insert, visual, operator) | Scroll down in the message history. |
| `app.scroll-top` | `home` (non-Vim), `ctrl-up` (non-Vim), `<C-Up>` (normal, insert) | Scroll to the top of the message history. |
| `app.scroll-up` | `pageup` (non-Vim), `ctrl-u` (non-Vim), `<pageup>` (normal, insert, visual, operator), `<ctrl-u>` (normal, insert, visual, operator) | Scroll up in the message history. |
| `app.stop` | `esc` (non-Vim), `<Esc>` (normal) | Stop the current agent turn or running tool batch. |
| `app.suspend` | `ctrl-z` (non-Vim), `<ctrl-z>` (normal, insert, visual, operator) | Suspend zaly to the shell; run fg to resume (Unix only). |
| `app.view` | `ctrl-o` (non-Vim), `<ctrl-o>` (normal, insert, visual, operator) | Cycle through the stream views |
| `composer.edit` | `ctrl-g` (non-Vim), `<ctrl-g>` (normal, insert, visual, operator) | Edit the draft in an external editor. |
| `composer.history` | `ctrl-r` (non-Vim), `<C-r>` (insert) | Browse and pick from recent composer inputs. |
| `input.cursorDown` | `down` (non-Vim), `j` (normal), `<Down>` (normal, insert) | move cursor down one line |
| `input.cursorLeft` | `left` (non-Vim) | move cursor left |
| `input.cursorLineEnd` | `end` (non-Vim), `ctrl-e` (non-Vim) | jump to end of current line |
| `input.cursorLineStart` | `home` (non-Vim), `ctrl-a` (non-Vim) | jump to start of current line |
| `input.cursorRight` | `right` (non-Vim) | move cursor right |
| `input.cursorUp` | `up` (non-Vim), `k` (normal), `<Up>` (normal, insert) | move cursor up one line |
| `input.deleteCharBack` | `backspace` (non-Vim), `<BS>` (insert) | delete the character before the cursor |
| `input.deleteCharForward` | `delete` (non-Vim), `<Del>` (insert) | delete the character at the cursor |
| `input.deleteWordBack` | `ctrl-w` (non-Vim), `<C-w>` (insert) | delete the word before the cursor |
| `input.insertNewline` | `shift-enter` (non-Vim), `alt-enter` (non-Vim), `ctrl-j` (non-Vim), `<shift-enter>` (normal, insert, visual, operator), `<alt-enter>` (normal, insert, visual, operator), `<ctrl-j>` (normal, insert, visual, operator) | insert a newline at the cursor (copies leading indent) |
| `input.insertTab` | `tab` (non-Vim), `<tab>` (normal, insert, visual, operator) | insert an indent (two spaces) at the cursor |
| `input.paste` | `ctrl-v` (non-Vim), `alt-v` (non-Vim), `<ctrl-v>` (normal, insert, visual, operator), `<alt-v>` (normal, insert, visual, operator) | paste text from the system clipboard, or attach a pasted image |
| `input.redo` | `ctrl-.` (non-Vim), `<ctrl-.>` (normal, insert, visual, operator) | redo the last undone input edit |
| `input.submit` | `enter` (non-Vim), `<enter>` (normal, insert, visual, operator) | submit the current value |
| `input.undo` | `ctrl--` (non-Vim), `ctrl-_` (non-Vim), `<ctrl-->` (normal, insert, visual, operator), `<ctrl-_>` (normal, insert, visual, operator) | undo the last input edit |
| `picker.next` | `ctrl-n` (non-Vim), `<ctrl-n>` (normal, insert, visual, operator) | move to the next item that matches the query |
| `picker.prev` | `ctrl-p` (non-Vim), `<ctrl-p>` (normal, insert, visual, operator) | move to the previous item that matches the query |
| `select.accept` | `enter` (non-Vim), `<enter>` (normal, insert, visual, operator) | select the active item |
| `select.close` | `esc` (non-Vim), `<Esc>` (normal) | close |
| `select.complete` | `tab` (non-Vim), `<tab>` (normal, insert, visual, operator) | complete the active item |
| `select.first` | `home` (non-Vim), `<home>` (normal, insert, visual, operator) | jump to the first item |
| `select.last` | `end` (non-Vim), `<end>` (normal, insert, visual, operator) | jump to the last item |
| `select.next` | `down` (non-Vim), `j` (normal), `<Down>` (normal, insert) | move to the next item |
| `select.page-down` | `pagedown` (non-Vim), `ctrl-d` (non-Vim), `<PageDown>` (normal, insert) | move down one page |
| `select.page-up` | `pageup` (non-Vim), `ctrl-u` (non-Vim), `<PageUp>` (normal, insert) | move up one page |
| `select.prev` | `up` (non-Vim), `k` (normal), `<Up>` (normal, insert) | move to the previous item |
<!-- keys:end -->
