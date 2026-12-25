import type { CursorStyle } from "../renderer/terminal.ts"
import type { ActionMode } from "./actions.ts"
import type { RoutedKey } from "./router.ts"
import type { BufferView, BufferViewOptions } from "./view.ts"

export type { CursorStyle } from "../renderer/terminal.ts"

/** Per-input key interpretation. Capture follows bound action targets but precedes ordinary input actions. */
export interface InputController {
  /** Read the target view's live mode without consulting global focus. */
  getMode?: (view: BufferView) => ActionMode
  readonly viewOptions?: Omit<BufferViewOptions, "width" | "objectText">
  attach?: (view: BufferView) => void
  focus?: (view: BufferView) => void
  unmount?: (view: BufferView) => void
  /** Native terminal cursor shape. Defaults to a bar for ordinary text input. */
  readonly cursorStyle?: CursorStyle
  capture?: (key: RoutedKey, view: BufferView) => void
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
