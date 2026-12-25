import type { MaybePromise } from "@zaly/shared"
import type { BufferPosition, TextBuffer } from "../input/buffer.ts"
import type { BufferView } from "../input/view.ts"
import type { VimApi } from "./api.ts"
import type { VimRegister, VimRegisterOptions } from "./registers.ts"
import type { Vim } from "./vim.ts"

export type VimMode = "normal" | "insert" | "visual" | "operator"
export type VimModeName = VimMode | "n" | "i" | "v" | "o"
export type VimPosition = BufferPosition
/** Half-open logical positions. Text columns use UTF-16; objects occupy one unit. */
export type VimRange = {
  start: VimPosition
  end: VimPosition
  linewise?: boolean
  /** Include the zero-width final empty line after a terminal newline. Linewise only. */
  finalEmpty?: boolean
}
export type VimContext = {
  readonly vim: Vim
  readonly api: VimApi
  readonly buf: TextBuffer
  readonly view: BufferView
  count: number
  cursor: VimPosition
  /** Original Visual anchor, before linewise selection normalization. */
  readonly anchor?: VimPosition
  /** Flat logical offset, for searches and buffer operations. */
  offset: number
  explicitCount: boolean
  mode: VimMode
  readonly replaying?: boolean
  operator?: VimOperator
  column?: number
  linewise: boolean
  /** Write to the command's selected register. */
  yank: (value: VimRegister) => void
}

/** Register transformation evaluated at the put's target, including semantic replay. */
export type VimPutTransform = (register: Readonly<VimRegister>, ctx: VimContext) => VimRegister
export type VimPutOptions = {
  following?: boolean
  transform?: VimPutTransform
}

export type VimState = {
  readonly mode?: VimMode
  readonly operator?: Readonly<{
    readonly keys: string
    readonly desc?: string
  }>
}

export type VimMotionResult = {
  position: VimPosition
  inclusive?: boolean
  linewise?: boolean
  column?: number
}

export type VimOperatorResult = {
  /** Override whether this operation is recorded for dot-repeat, including valid no-op transforms. */
  record?: boolean
  mode?: "normal" | "insert" | "visual"
  position?: VimPosition
} | void

export type VimOperator = (range: VimRange, ctx: VimContext) => VimOperatorResult

export type VimResult =
  | string
  | VimMotionResult
  | { range: VimRange }
  | { operator: VimOperator }
  | { mode: "normal" | "visual"; position?: VimPosition; linewise?: boolean }
  | {
      mode: "insert"
      position?: VimPosition
      /** Insert before positioning the caret, in the same undo group as subsequent typing. */
      insert?: { position: VimPosition; text: string }
    }
  | { put: "before" | "after" }
  /** Find a following target key, or repeat the Vim instance's last character find. */
  | { find: "f" | "F" | "t" | "T" | "next" | "previous" }
  /** Replace the next count graphemes, or the Visual selection, with a following target key. */
  | { replace: "character" }
  /** Repeat the last recorded semantic edit at the current cursor. */
  | { repeat: "change" }
  /** Restore the previous Visual selection or swap its active endpoint. */
  | { visual: "restore" | "swap" }
  | void

export type VimModeResult = Extract<VimResult, { mode: string }>

export type VimMapping = string | ((ctx: VimContext) => MaybePromise<VimResult>)

export type VimMapOptions = {
  /** Fallback mapping below action bindings and ordinary user mappings. */
  default?: boolean
  /** Unregister this mapping when the signal is aborted. */
  signal?: AbortSignal
  mode?: VimModeName | readonly VimModeName[]
  remap?: boolean
  desc?: string
}

export type VimMap = {
  readonly default?: boolean
  readonly id: number
  readonly keys: string
  readonly mode: VimMode
  readonly mapping: VimMapping
  readonly remap: boolean
  readonly desc?: string
}

export type VimOpt = {
  /** Copy leading indentation for newlines and opened lines. */
  autoindent: boolean
  leader: string
  /** Route unqualified register operations to the internal unnamed register or +. */
  clipboard: "" | "unnamedplus"
  /** Initial mode for newly attached views; changing this does not change existing modes. */
  initialmode: "normal" | "insert"
  wrap: boolean
  /** Prefer word boundaries when wrapping is enabled. */
  linebreak: boolean
  tabwidth: number
  /** Indentation columns; zero uses the target view's tab width. */
  shiftwidth: number
  expandtab: boolean
  shiftround: boolean
  joinspaces: boolean
  timeoutlen: number
}

export type VimOptions = VimRegisterOptions & {
  opt?: Partial<VimOpt>
}
