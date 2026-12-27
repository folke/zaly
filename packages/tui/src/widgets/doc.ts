import type { RenderCtx } from "../core/ctx.ts"
import type { Reactive } from "../core/reactive.ts"
import type { StyleState } from "../core/state.ts"
import type { BufferFragment } from "../input/buffer.ts"
import type { EditingObject, EditingObjectRenderer } from "../input/edit.ts"
import type { WrapMode } from "../layout/text.ts"

import { Node } from "../core/node.ts"
import { unwrap } from "../core/reactive.ts"
import { TextBuffer } from "../input/buffer.ts"
import { editingObjectText } from "../input/edit.ts"
import { BufferView } from "../input/view.ts"

export interface DocState extends StyleState {
  doc: Reactive<BufferFragment<EditingObject>>
  renderObject?: EditingObjectRenderer
  wrap?: WrapMode
  tabWidth?: number
}

/** Read-only structured text, with the same object layout and rendering hook as Input. */
export class Doc extends Node<DocState> {
  readonly #buffer = new TextBuffer<EditingObject>()
  readonly #view: BufferView<EditingObject>
  #source?: BufferFragment<EditingObject>

  constructor(state: DocState) {
    super(state)
    const props = this.state
    this.#view = new BufferView(this.#buffer, {
      objectText: ({ data, id }) => editingObjectText(data, id),
      get tabWidth() {
        return props.tabWidth
      },
      get wrap() {
        return props.wrap
      },
    })
  }

  protected _render(ctx: RenderCtx): string[] {
    const source = unwrap(this.state.doc)
    if (source !== this.#source) {
      this.#buffer.editDocument(source)
      this.#buffer.resetUndo()
      this.#source = source
    }
    this.#view.configure({ width: ctx.width })
    const content = this.#view.formatObjects(
      (text, object) =>
        this.state.renderObject?.(object.data, { style: ctx.style }) ?? ctx.style.accent(text)
    )
    return this.#view.render(content).map((row) => ctx.style.add(this.state)(row))
  }
}

export function doc(state: DocState): Doc {
  return new Doc(state)
}
