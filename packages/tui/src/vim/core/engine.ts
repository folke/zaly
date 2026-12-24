import { startUndo, finishUndo, breakUndo } from "../editing/history.ts"
import { startInsertion, finishInsertion, entryAgain } from "../editing/insertion.ts"
import { moveLines } from "../editing/lines.ts"
import { applyOperator } from "../editing/operators.ts"
import { paste, replaceSelection, put } from "../editing/put.ts"
import { repeatVisual, repeatChange } from "../editing/repeat.ts"
import {
  select,
  extendSelection,
  storeVisual,
  rememberVisual,
  syncVisualHistory,
  visualTarget,
  selectExtent,
} from "../editing/selections.ts"
import { startOperator, setMode, visualAction } from "../editing/transitions.ts"
import {
  initialize,
  getMode,
  getOperator,
  getCursorStyle,
  deactivate,
  captureKey,
  handleKey,
  handleToken,
  armTimer,
  flushPrefix,
  clearPrefix,
  replay,
  feed,
} from "./execute.ts"
import {
  runMapping,
  context,
  applyResult,
  offsetRange,
  resetColumn,
  registerName,
  report,
  cancel,
  mappedTarget,
} from "./mapping.ts"

/** One stateless operation table shared by every Vim instance and target. */
export const engine = {
  applyOperator,
  applyResult,
  armTimer,
  breakUndo,
  cancel,
  captureKey,
  clearPrefix,
  context,
  deactivate,
  entryAgain,
  extendSelection,
  feed,
  finishInsertion,
  finishUndo,
  flushPrefix,
  getCursorStyle,
  getMode,
  getOperator,
  handleKey,
  handleToken,
  initialize,
  mappedTarget,
  moveLines,
  offsetRange,
  paste,
  put,
  registerName,
  rememberVisual,
  repeatChange,
  repeatVisual,
  replaceSelection,
  replay,
  report,
  resetColumn,
  runMapping,
  select,
  selectExtent,
  setMode,
  startInsertion,
  startOperator,
  startUndo,
  storeVisual,
  syncVisualHistory,
  visualAction,
  visualTarget,
}
export type VimEngine = typeof engine
