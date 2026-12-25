# Building terminal UI

## Mode-aware shortcuts

Actions declare ordinary shortcuts in `keys` and Vim mappings in mode fields:

```ts
api.ui.registerAction({
  id: "example.next",
  keys: ["down"],
  normal: ["j", "<Down>"],
  insert: ["<Down>"],
  fn: () => {
    /* ... */
  },
})
```

Mode fields are `normal`, `insert`, `visual`, and `operator`; their strings use
Vim notation, including sequences and `<leader>`. Supplying any mode field fully
defines the action's Vim bindings: omitted modes have no binding. Without mode
fields, `keys` also supplies single-key mappings in every Vim mode. Empty arrays
explicitly disable bindings.

Vim resolves action mappings together with its other mappings. Node actions
(bound widgets, then the focus chain) precede ordinary user/plugin Vim mappings,
which precede non-node actions, fallback mappings such as extras, and built-ins. Literal input such as the
character after `f` bypasses mappings. Handlers receive Vim's `ctx.count` and
`ctx.explicitCount` when invoked through a Vim mapping.

`api.ui.execAction()` remains available in every mode. `/help` shows Vim mappings
and a mode column with Vim enabled; without Vim it shows ordinary `keys` and no
mode column. Commands remain listed even without an applicable shortcut.

## Transcript widgets

Register a renderer with `api.ui.registerWidget()`. Message renderers match
`message.kind`. Untagged system messages use `system` as their lookup key;
untagged messages of other roles are not eligible for an override:

```ts
api.ui.registerWidget({
  type: "message",
  kind: "notice",
  render: ({ message }, { style }) =>
    style.info(typeof message.content === "string" ? message.content : "Notice"),
})
```

A matching renderer replaces the whole message's default presentation.
`message.meta.visible: false` still hides it. Read `props.message` inside render
callbacks to observe pending messages being replaced with their committed values.
The host handles pending/sticky state; renderers do not subscribe to token deltas.

Use `type: "session:custom"` or `type: "session:state"` to render records written
through `api.session.addCustom()` or `api.session.setState()`. These renderers
match the record's `kind` and receive `{ node }`. State records render as
individual timeline entries, not one continually replaced widget per kind.
Unregistered record kinds stay hidden.

Message and session record renderers can match an exact kind, a regular
expression, or a predicate receiving `{ message }` or `{ node }`. Tool
renderers match tool names by exact string or regular expression. Higher
`priority` wins (default `10`); the newest matching registration wins ties.

A tool renderer can override the call preview, the result body, or both. For
example, use a reactive JSON result renderer to inspect tool output:

```ts
import { memo } from "@zaly/tui"
import { code } from "@zaly/tui/widgets/code"

api.ui.registerWidget({
  type: "tool",
  kind: /.*/,
  result: (props) =>
    code({ code: memo(() => JSON.stringify(props.result, null, 2) ?? ""), lang: "json" }),
})
```

When registering your own tool, you can pass `{ call, result }` as the second
argument to `api.tools.register()` to infer renderer props from the tool definition.

Stream widgets receive the resolved view mode in `props.mode`: `compact`,
`preview`, `full`, or `hidden`. The host hides stream blocks configured as
`hidden`; widget renderers do not need to implement hiding. Layout widgets
receive the active view name through `props.view`, also available as
`api.ui.state.view`. View rules match registered message kinds, not ordinary
user messages or assistant replies.

Live records and session replay use the same renderers. Replay currently uses
renderers already registered when it starts; late plugin registration does not
retroactively replace history.

## UI slots

Register a widget with `type: "ui"` and choose where it belongs using `kind`:

| Kind           | Placement                                              |
| -------------- | ------------------------------------------------------ |
| `ui:above`     | Above the composer panel                               |
| `footer:above` | Between the composer and status line, inside the panel |
| `footer:below` | Below the status line, inside the panel                |
| `ui:below`     | Below the panel, outside its background and padding    |

Multiple widgets can share a slot. Higher priority renders first, with newer
registrations breaking ties. For example:

```ts
api.ui.registerWidget({
  type: "ui",
  kind: "footer:above",
  render: () => "Working tree review in progress",
})
```

## Dialogs and one-off output

Use `api.ui.input()` to ask for text or `api.ui.confirm()` to ask for a yes/no
answer. Both return `undefined` if dismissed or if there is no terminal dialog
service; a confirmation answered with **No** returns `false`.

Use `api.ui.overlay()` for a custom dialog. Pass a widget factory so Zaly can
create it in the overlay's render scope. The method returns a handle in the
terminal UI and `undefined` in headless mode. Call `close()` to remove the
overlay and unmount its widget. Plugin unload closes any overlays left open.

```ts
import { text } from "@zaly/tui/widgets/text"

const dialog = api.ui.overlay(() => text("Build details"))
// Close programmatically when needed; Escape also closes the dialog.
dialog?.close()
```

Use `api.ui.append()` for one-off transcript output. Awaiting it waits for
insertion, not rendering. Entries use a bubble by default; set `bubble: false`
to omit it. They are not saved, replayed, or sent to the model. For output that
should survive replay, write a custom session record and register its renderer.

```ts
await api.ui.append({ render: () => "Build complete.", bubble: "success" })
```

## In-app notifications

`api.ui.notify()` accepts text or reactive text and returns a handle with
`close()` when a terminal UI is available. Notifications are ordered by severity,
highest first, then by append order within the same severity. Notifications that
do not fit wait until space is available, and their timeout counts only while
visible. A single oversized notification is clipped to the available height.

Use an `id` to replace an existing notification, including a queued or closing
one. Replacement preserves its handle and append order, applies the new options,
and restarts its timeout. Changing its level updates its severity position.

```ts
const notice = api.ui.notify("Building…", { id: "build", timeout: 10_000 })
api.ui.notify("Build complete", { id: "build", level: "success" })
notice?.close()
```

Closing a notification removes its content immediately. If notifications below it
need to move, its reserved space collapses briefly before `onClose` runs. Closing
is idempotent. `keep` can defer expiry; reactive predicates are observed directly,
and other predicates are checked periodically after the timeout expires.

## Terminal notifications

Use `api.ui.terminal` to set the terminal's window or tab title or request a
notification from the terminal emulator. Both methods are no-ops in headless
mode. Terminal notifications are best-effort; use `api.ui.notify()` for an
in-app notification instead.

```ts
api.ui.terminal.setTitle("zaly · review")
api.ui.terminal.notify("Review complete")
```

Subscribe to `terminal:focus` and `terminal:blur` to react when the terminal
window or tab gains or loses focus. These events are separate from widget
focus. They report changes from the emulator, not the initial focus state,
and never fire in headless mode.
