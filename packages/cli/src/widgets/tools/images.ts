import type { Content } from "@zaly/ai"

import { toParts } from "@zaly/ai"
import { effect } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { image } from "@zaly/tui/widgets/image"
import { widget } from "@zaly/tui/widgets/widget"

export const toolImages = widget((content: () => Content | undefined) => {
  const preview = box({})
  effect(() => {
    const images = toParts(content() ?? "").flatMap((part) => {
      // Preview the bytes already returned by the tool, without another file read or fetch.
      if (part.type !== "image" || part.source.type !== "base64" || !part.source.data) return []
      return [
        image({ alt: "[Image attachment]", src: `data:${part.mime};base64,${part.source.data}` }),
      ]
    })
    preview.splice(0, preview.children.length, ...images)
  })
  return preview
})
