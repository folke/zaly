import type { Node } from "../core/node.ts"
import type { BufferView, BufferViewOptions } from "../edit/view.ts"
import type { Actions } from "../input/actions.ts"
import type { RoutedKey } from "../input/router.ts"
import type { CursorStyle } from "../renderer/terminal.ts"
import type { VimMode } from "../vim/types.ts"

export type { CursorStyle } from "../renderer/terminal.ts"

/** Per-input key interpretation. Modal capture owns action resolution; ordinary input uses the router. */
export interface InputController {
  /** Read the target view's live mode without consulting global focus. */
  getMode?: (view: BufferView) => VimMode | undefined
  readonly viewOptions?: Omit<BufferViewOptions, "width" | "objectText">
  attach?: (view: BufferView) => void
  focus?: (view: BufferView) => void
  unmount?: (view: BufferView) => void
  /** Native terminal cursor shape. Defaults to a bar for ordinary text input. */
  readonly cursorStyle?: CursorStyle
  capture?: (key: RoutedKey, view: BufferView, context?: { actions: Actions; node: Node }) => void
  detach?: (view: BufferView) => void
  /** Cancel focus-sensitive work without replacing the controller or its mode. */
  blur?: (view: BufferView) => void
  key: (key: RoutedKey, view: BufferView) => void
}

/** Create an independent keyboard adapter for each inheriting input. */
export type InputControllerFactory = () => InputController

/** Ordinary typing leaves shortcuts to action dispatch and inserts unbound printable text. */
export const defaultInputController: InputController = {
  cursorStyle: "bar",
  key(key, view) {
    if (key.text === undefined || key.ctrl || key.alt || key.meta) return
    view.buffer.insert(key.text, "typing")
    key.stop()
  },
}
