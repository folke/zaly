# Surfaces

The renderer owns three independent surfaces, each with its own paint strategy. Widgets live on exactly one of them. Knowing which surface you're targeting is the single biggest decision shaping how your UI behaves.

## Stream

```ts
renderer.stream.append(() => markdown("**hello**"))
```

`stream.append(create, opts?)` adds one entry and returns nothing. The factory can return one node or an array of nodes; `[]` adds no rows. Use a signal to update a widget you’ve appended.

- `scrollback` defaults to `true`. In normal-screen mode, eligible rows eventually enter native terminal scrollback and cannot be changed there. Fullscreen never writes to native scrollback.
- All factories run on demand. The stream paints the viewport first, then prepares remaining native history in batches between frames. Keep any state that receives live updates outside the factory.
- `scrollback: false` creates a virtual-only entry. Its factory runs when the viewport needs it, in either terminal mode. Jumping from the bottom to the top doesn’t load the entries in between. Scroll totals are estimates until all entries have been measured.
- `revive: true` lets the stream recreate a finalized widget when it comes back into view. This updates only the virtual view; it never reorders the entry or writes it to native scrollback again.
- A scrollback entry with `sticky: true` stays at the end of the mutable stream, after non-sticky entries. Sticky entries keep their original append order. Non-sticky entries keep their displayed order; when an entry stops being sticky, it joins the end of the non-sticky section before any remaining sticky entries. Array entries move as a unit when any top-level child is sticky. Rows already committed to native scrollback, including a partially committed entry, remain pinned.

## UI

```ts
renderer.ui.add(box({ padding: [0, 1] }, text("footer")))
```

Sticky footer, pinned at the bottom of the viewport via `DECSTBM` (set top/bottom margins). Auto-sizes to its content height (capped at `uiMaxHeight`, default one-third of the terminal rows).

- **Reflows on resize.** `SIGWINCH` bumps `ctx.version`, clears caches, and re-renders against the new width. `DECSTBM` is reissued for the new row count.
- **Single root Box.** `renderer.ui.add(child)` appends to a single column-layout root. Nest deeper with `box({ flexDirection: "row" }, ...)` as needed.
- **Best for:** input composer, status bar, progress indicators, anything that must stay visible while the stream keeps scrolling.

## Overlay

```ts
const panel = overlay({ x: 4, y: 2, border: "rounded" }, text("hi"))
renderer.overlay.open(panel)
// ... later
renderer.overlay.close(panel)
```

Absolute-positioned floating panels. Painted _after_ stream + UI, at `(y, x)` via direct cursor moves.

- **Computed positions.** `x` and `y` accept a number or a zero-argument function. Position functions run untracked after active overlays are measured, so they can use current `renderHeight` values. They do not subscribe to signals or request frames themselves; invalidate the overlay surface when only positioning data changes.
- **Not part of scroll geometry.** Overlays never ride in `DECSTBM`; they just paint over whatever the other surfaces drew.
- **Scrollback safety.** Rows covered by an overlay are marked stale in the stream's mirror — when the stream next grows via `\n`-at-`scrollBottom`, it rewrites those rows first so overlay bytes don't leak into scrollback.
- **Closing repaints the uncovered cells.** The overlay surface remembers what was underneath and re-emits it, so you don't need a full tree re-render to clear a modal.
- **Best for:** confirm dialogs, command palettes, transient help, tooltips.

## Paint order

Per tick: `stream < ui < overlay`. Surfaces render in parallel via `Promise.all`, but their paint closures execute serially inside one `terminal.sync(...)` block — so later surfaces always land on top of earlier ones' bytes, atomically.

## See also

- [Direct-mode rendering](../advanced/direct-mode) — why the surfaces look like this.
- [Render pipeline](../advanced/render-pipeline) — the tick flow in detail.
