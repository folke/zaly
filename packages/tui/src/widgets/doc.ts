import type { RenderCtx } from "../core/ctx.ts"
import type { Reactive } from "../core/reactive.ts"
import type { StyleState } from "../core/state.ts"
import type { BufferFragment, TextBuffer } from "../edit/buffer.ts"
import type { EditingObject, EditingObjectRenderer } from "../edit/edit.ts"
import type { BufferView } from "../edit/view.ts"
import type { WrapMode } from "../layout/text.ts"

import { Node } from "../core/node.ts"
import { effect, unwrap } from "../core/reactive.ts"

export interface DocState extends StyleState {
  doc: Reactive<BufferFragment<EditingObject> | string>
  renderObject?: EditingObjectRenderer
  wrap?: WrapMode
  tabWidth?: number
}

/** Read-only structured text, with the same object layout and rendering hook as Input. */
export class Doc extends Node<DocState> {
  #buffer?: TextBuffer<EditingObject>
  #view?: BufferView<EditingObject>
  #dirty = true

  constructor(state: DocState) {
    super(state)
    effect(() => {
      unwrap(this.state.doc) // track
      this.#dirty = true
    })
  }

  async #doc(): Promise<BufferFragment<EditingObject>> {
    const d = unwrap(this.state.doc)
    if (typeof d !== "string") return d
    const { textFragment } = await import("../edit/document.ts")
    return textFragment(d)
  }

  protected async _render(ctx: RenderCtx): Promise<string[]> {
    const [{ TextBuffer }, { BufferView }, { editingObjectText }] = await Promise.all([
      import("../edit/buffer.ts"),
      import("../edit/view.ts"),
      import("../edit/edit.ts"),
    ])

    const props = this.state
    this.#buffer ??= new TextBuffer<EditingObject>()
    this.#view ??= new BufferView(this.#buffer, {
      objectText: ({ data, id }) => editingObjectText(data, id),
      get tabWidth() {
        return props.tabWidth
      },
      get wrap() {
        return props.wrap
      },
    })

    if (this.#dirty) {
      this.#dirty = false
      const source = await this.#doc()
      this.#buffer.editDocument(source)
      this.#buffer.resetUndo()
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
