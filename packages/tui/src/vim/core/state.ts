import type { Emitter } from "@zaly/shared"
import type { Node } from "../../core/node.ts"
import type { Signal } from "../../core/reactive.ts"
import type { TextBuffer } from "../../input/buffer.ts"
import type { BufferView } from "../../input/view.ts"
import type { ChangeTarget, InsertChange, OperatorChange, VimChanges } from "../editing/change.ts"
import type { VisualSelection } from "../editing/visual.ts"
import type { VimRegisters } from "../registers.ts"
import type { VimContext, VimMap, VimMode, VimOperator, VimOptions } from "../types.ts"
import type { Vim } from "../vim.ts"
import type { VimEngine } from "./engine.ts"

import { signal } from "../../core/reactive.ts"

export type OffsetRange = { start: number; end: number; linewise?: boolean; finalEmpty?: boolean }
export type CommandInput = { count: number; explicit: boolean; target?: ChangeTarget }
export type ClipboardPutBatch = {
  buffer: TextBuffer
  generation: number
  revision: number
  snapshot: ReturnType<TextBuffer["snapshot"]>
  tail: Promise<void>
}

/** Retained, typed editor state. Plugin variables are kept separately. */
export type VimViewState = {
  mode: Signal<VimMode>
  visualAnchor?: number
  visualAnchorByte?: number
  visualLine: boolean
  visualHistory?: { value: VisualSelection; lines: TextBuffer["lines"]; text: string }
  visualSnapshots: WeakMap<TextBuffer["lines"], VisualSelection>
  visualProgram?: {
    entry: Exclude<VimMap["mapping"], string>
    answers?: string[]
    steps: { target: ChangeTarget; count: number; explicit: boolean }[]
  }
  endInsert?: () => void
  insertUndo?: { at: number; cursor: number; lines: TextBuffer["lines"]; split: boolean }
  insertion?: {
    recipe: InsertChange | OperatorChange
    before: ReturnType<TextBuffer["snapshot"]>
    anchor: number
    modified: boolean
    newlines: number
  }
}

/** Transient input execution, cleared when its target is deactivated. */
export type CommandInvocation = { ctx: VimContext; map: VimMap; input: CommandInput }

export type VimCommand = {
  ctx: VimContext
  parent?: VimCommand
  finished?: boolean
  replayAnswers?: string[]
  map: VimMap
  input: CommandInput
  cursor: number
  selection: TextBuffer["selection"]
  revision: number
  lines: TextBuffer["lines"]
  motion?: { inclusive?: boolean; linewise?: boolean; column?: number }
  range?: { start: number; end: number; linewise?: boolean; finalEmpty?: boolean }
  operated?: boolean
  suspended: boolean
  async?: boolean
  controller: AbortController
  answers: string[]
  waiting?: { resolve: (value: string | undefined) => void; newline: boolean }
  queue: { token: string; builtin: boolean; replay?: () => void }[]
}

export type VimSession = {
  command?: VimCommand
  pendingOperations: Set<Promise<void>>
  generation: number
  putBatch?: ClipboardPutBatch
  awaitingRegister: boolean
  selectedRegister?: string
  operator?: {
    apply: VimOperator
    origin: VimMap["mapping"]
    keys: readonly string[]
    notation: string
    desc?: string
    count: number
    anchor: number
    lines: TextBuffer["lines"]
    explicitCount: boolean
  }
  count: string
  sequence: string[]
  prefix?: { exact?: VimMap; builtin: boolean; buffer: TextBuffer }
  timer?: ReturnType<typeof setTimeout>
  replaying: boolean
  feedDepth: number
}

export type VimShared = {
  registers: VimRegisters
  changes: VimChanges
  events: Emitter<{ change: Record<string, never> }>
  onError?: VimOptions["onError"]
  track: (pending: Promise<void>, waiting?: () => boolean) => void
}

export type VimTarget = {
  actionMaps?: readonly (VimMap & { sequence: readonly string[]; node?: Node })[]
  vim: Vim
  view: BufferView
  state: VimViewState
  session: VimSession
  shared: VimShared
  engine: VimEngine
}

export function createTarget(
  vim: Vim,
  view: BufferView,
  shared: VimShared,
  engine: VimEngine
): VimTarget {
  return {
    engine,
    session: {
      awaitingRegister: false,
      count: "",
      feedDepth: 0,
      generation: 0,
      pendingOperations: new Set(),
      replaying: false,
      sequence: [],
    },
    shared,
    state: {
      mode: signal<VimMode>(vim.opt.initialmode),
      visualLine: false,
      visualSnapshots: new WeakMap(),
    },
    view,
    vim,
  }
}

export const MAX_COUNT = 1_000_000
export function validMode(mode: unknown): mode is "normal" | "insert" | "visual" {
  return mode === "normal" || mode === "insert" || mode === "visual"
}
