import type { Message } from "@zaly/ai"
import type { Accessor, BufferFragment, EditingObject, EditingObjectRenderer } from "@zaly/tui"

import { justText } from "@zaly/ai"
import { textFragment } from "@zaly/tui"
import { code } from "@zaly/tui/widgets/code"
import { doc } from "@zaly/tui/widgets/doc"
import { widget } from "@zaly/tui/widgets/widget"
import { annotations } from "./annotations.ts"
import { attachments } from "./attachments.ts"
import { bubble } from "./bubble.ts"

/** A complete user message. The outer message factory handles pending-to-saved replacement. */
export const userMessage = widget(
  (props: {
    message: Message<"user">
    pending?: Accessor<boolean>
    cwd?: string
    renderObject?: EditingObjectRenderer
  }) => {
    const message = props.message
    const content = justText(message.content)
    const savedDoc = message.meta?.document as BufferFragment<EditingObject> | undefined
    const body =
      message.kind === "user-bash"
        ? code({
            code: content,
            lang: "bash",
            padding: 0,
            style: "inherit",
            width: "fill",
            wrap: "word",
          })
        : doc({ doc: savedDoc ?? textFragment(content), renderObject: props.renderObject })
    return bubble(
      { pending: props.pending, style: "user" },
      body,
      attachments({ content: message.content, cwd: props.cwd }),
      annotations({ cwd: props.cwd, message })
    )
  }
)
