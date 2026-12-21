# Interface

## Display modes

The default is fullscreen. To preserve native terminal scrollback instead:

```sh
zaly --renderer scrollback
```

Or set `ui.renderer` in [configuration](../config/index.md). No terminal
customization is required to get started.

## Composer

The input at the bottom is where you write messages. **Enter** submits;
**Shift+Enter**, **Alt+Enter**, or **Ctrl+J** inserts a newline. See
[keybindings](../reference/keybindings.md) if a shortcut doesn’t work.
In tmux, if Shift+Enter is not distinct from Enter, try `set -s extended-keys on`
in your tmux config. The outer terminal also needs to report modified keys.

Type `/` for action completion and `@` to reference project files.

Use `/history` to pick an earlier input. Press **Ctrl+V** to attach a clipboard
image when the selected model accepts images. If your terminal captures Ctrl+V
for its own text paste (as Windows Terminal does by default), use **Alt+V**.

## Messages and tool previews

The history shows your messages, model responses, reasoning when enabled, and
tool calls. A pending tool has not yet completed. Completed calls can show
previews such as changed lines, file excerpts, or command output.

Set `ui.mode` to `compact`, `preview`, or `full` to choose the initial widget detail
level. **Ctrl+O** changes the detail level for the current session.

Some tools are collapsed to reduce noise. By default, `read` is collapsed: its
call header still shows the file and returned line range. Configure
`ui.collapsedTools` to choose which tool results stay collapsed. Expanded `read`
and `fetch` results show image attachments inline on supported terminals and a
text placeholder otherwise.

## Pickers and commands

Commands such as `/model`, `/theme`, `/resume`, and `/resources` open interactive
pickers. Type to filter and follow the visible controls. **Esc** closes the active
interaction where handled, or stops the agent. `/help` shows active keybindings.

[The command reference](../reference/commands.md) lists built-ins. Custom commands,
skills, and plugins can add more actions to completion.

## Scrolling and copying

Page Up/Page Down scroll history, and Home/End jump to its ends when the history
bindings handle those keys. The composer also uses cursor-motion keys, so focus
and context matter. Use `/scroll-top` and `/scroll-bottom` as explicit alternatives.

Long drafts grow to about a third of the terminal height, then scroll to keep
the cursor visible. **↑/↓** move through wrapped rows and recall input history
only at the top or bottom of the draft.

Mouse selection and clipboard behavior depend on the terminal. `ui.copyOnSelect`
is enabled by default; Ctrl+Y copies the selection or composer input. See
[keybindings](../reference/keybindings.md) for the underlying action IDs.

Long pastes appear as a `[Pasted text …]` marker. With the cursor immediately
after that marker, paste the same text again to expand it in place without
inserting a second copy.

## Edit a draft in an external editor

Press **Ctrl+G** in the composer to edit your draft, or run `/edit` to start
with an empty draft. Save and close the editor to return to Zaly; the draft
isn’t sent until you press Enter. Collapsed text
pastes expand in the editor. Keep file and image markers for attachments you
want to send.

Recent user and assistant messages appear below the “Anything below this line is
for reference only” heading, newest first. If the separator is present, only the
text above it comes back into the composer. If you replace the whole buffer or
remove the separator, Zaly imports all the saved text, including any reference
text you left in the buffer.

Zaly uses `editor` from your **user config**, then `$EDITOR`, then `$VISUAL`.
Set a command such as `"editor": "nvim"` or `"editor": "code --wait"`. Zaly
adds `--wait` for `code` and `code-insiders` if it’s missing. Other GUI editors
may need their own wait flag so Zaly doesn’t read the draft before you finish.
Project settings and the working directory’s `.env` don’t select the editor.

## Status and visibility

Model choice and reasoning effort affect future requests; changing them does not
restart an already-running model response. Reasoning display is controlled by
`ui.reasoning`, separately from the model's reasoning effort.

Use `/session` for session information and `/context` to inspect what the agent
currently has available. These are useful when understanding an unfamiliar
session or reporting an issue.
