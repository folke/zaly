# Nodes & state

Every widget in `@zaly/tui` is a `Node`. Nodes have reactive state, a parent/child tree, a lifecycle, and a render hook — most of what you need to know about the framework boils down to understanding this base class.

## State

State is a shallow reactive Proxy. Changing a field tracked by a node's render or layout invalidates that node, which triggers a re-render on the next tick.

```ts
const t = text({ content: "hello" })
t.state.content = "bye" // re-renders next tick
```

Batched writes via `state.set({...})`:

```ts
input.state.set({ cursor: 0, value: "" })
```

> [!IMPORTANT]
> The proxy is _shallow_. Mutating a nested object or array in place (e.g. `state.padding[0] = 1`) does **not** invalidate. Reassign the whole field, or call `this.invalidate()` manually after the mutation.

## Stream groups

Set `state.group` to a string or reactive string accessor to group consecutive
visible stream blocks. The stream assigns each block a read-only, reactive
`node.groupIdx`: the first block is `0`, the next matching block is `1`, and so
on. A custom widget can use `groupIdx > 0` to omit repeated headers or spacing.

Blocks with `visible: false` do not increment or break a run. A visible block
without a group, or with a different group, starts a new run. Array factories
group their top-level children across entry boundaries; an empty array adds no
boundary. Ordinary descendants inside a block do not get independent indexes.
Nodes outside the stream have index `0`.

Grouping metadata survives suspension without retaining widget instances. An
unseen lazy entry is an unknown boundary until materialized; the stream does not
load history merely to discover groups. Suspended metadata reflects its last
materialized state and is refreshed when revived. Already committed native
scrollback rows keep their rendered appearance.

## Lifecycle

Nodes emit four lifecycle events:

| event     | when                                            |
| --------- | ----------------------------------------------- |
| `mount`   | attached to a surface — `ctx` is now available. |
| `unmount` | detached. Clean up timers / subscriptions here. |
| `focus`   | became the focused node (input router).         |
| `blur`    | lost focus.                                     |

```ts
input({ placeholder: "type…" })
  .on("mount", () => console.log("attached"))
  .on("unmount", () => console.log("gone"))
```

## MountCtx

When a node mounts, it receives a `MountCtx` via `this.ctx`:

```ts
interface MountCtx {
  surface: "stream" | "ui" | "overlay"
  overlay: { open; close }
  input: { bind; focus; blur }
  actions: Actions // registry
}
```

This is the scoped handle into renderer services — widgets use it to open overlays, move focus, register actions, or look up other nodes by `id`. Undefined before mount and after unmount.

## Render

Subclasses implement `_render(ctx): string[] | Promise<string[]>`. The base class wraps it with caching:

```ts
class Hello extends Node<{ who: string }> {
  protected _render(ctx: RenderCtx): string[] {
    return [`hello, ${this.state.who}`]
  }
}
```

`ctx` carries the resolved theme, an ambient style builder (`ctx.style`), the target width, and a monotonic `version` used for cache invalidation on resize / theme swap. See [Render pipeline](../advanced/render-pipeline) for how ticks are composed.

> [!TIP]
> For one-off custom widgets, use the [`widget()` factory](../widgets/widget) instead of subclassing — it handles the state proxy, render wiring, and event emitter for you.

## The tree

Nodes form a parent / child tree via `add`, `remove`, `splice`, and `clear`:

```ts
const b = new Box({})
b.add(text("one"))
b.add(text("two"))
```

- `node.parent` — `undefined` for roots.
- `node.children` — readonly array.
- `splice(start, deleteCount, ...items)` — the full primitive.

Children already parented elsewhere are automatically detached from their old parent first. Adding a node to itself is rejected (would cycle on traversal).

## IDs and focus

```ts
input({}).focus()
```

- `node.id` — stable, read-only numeric identity.
- `.focus()` / `.blur()` — move the router's focus. Deferred until mount when called pre-mount.

## See also

- [Reactivity](./reactivity) — signals that flow through state and subscribe nodes.
- [Invalidation](../advanced/invalidation) — the cache + cascade internals.
