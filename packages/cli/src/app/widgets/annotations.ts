import type { Message } from "@zaly/ai"
import type { FileRef } from "../composer/files.ts"

import { fileUrl, hyperlink } from "@zaly/tui/ansi"
import { each } from "@zaly/tui/widgets/each"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

/** Submission annotations are message metadata, independent of the live composer. */
export const annotations = widget((props: { message: Message<"user">; cwd?: string }) => {
  const refs = (props.message.meta?.fileRefs ?? []) as FileRef[]
  return each({
    children: (ref, index) =>
      text(({ style }) => {
        const prefix = index() === refs.length - 1 ? "└╴" : "├╴"
        const link = hyperlink(fileUrl(ref.path, props.cwd), ref.ref)
        return `${style.border(prefix)}${style.primary.bold("read")}(${style.success(`"${link}"`)})`
      }),
    items: refs,
  })
})
