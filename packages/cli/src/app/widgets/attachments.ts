import type { Content, FilePart } from "@zaly/ai"

import { isAttachment, toParts } from "@zaly/ai"
import { normPath, prettyPath } from "@zaly/shared"
import { memo } from "@zaly/tui"
import { fileUrl, hyperlink } from "@zaly/tui/ansi"
import { each } from "@zaly/tui/widgets/each"
import { image } from "@zaly/tui/widgets/image"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"

/** Shared attachment presentation for user messages and tool results. */
export const attachments = widget(
  (props: { content: Content | (() => Content | undefined) | undefined; cwd?: string }) => {
    const parts = memo(() =>
      toParts((typeof props.content === "function" ? props.content() : props.content) ?? "")
        .filter(isAttachment)
        .filter((part) => part.source.type !== "base64" || part.source.data.length > 0)
    )
    return each({
      children: (part) => {
        const info = attachmentInfo(part, props.cwd)
        if (part.type === "image") return image({ alt: info.name, src: info.src })
        const target = part.source.type === "file" ? fileUrl(part.source.path, props.cwd) : info.src
        return text(({ style }) =>
          style.dim(
            `📄 ${part.source.type === "base64" ? info.name : hyperlink(target, info.name)}`
          )
        )
      },
      items: parts,
    })
  }
)

function attachmentInfo(part: FilePart, cwd?: string): { src: string; name: string } {
  const source = part.source
  if (source.type === "file")
    return { name: prettyPath(normPath(cwd, source.path), cwd), src: normPath(cwd, source.path) }
  if (source.type === "url") return { name: source.url, src: source.url }
  return {
    name: part.type === "image" ? "[Image attachment]" : `[File ${part.mime}]`,
    src: `data:${part.mime};base64,${source.data}`,
  }
}
