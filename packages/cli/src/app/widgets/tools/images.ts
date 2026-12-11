import type { Content } from "@zaly/ai"

import { toParts } from "@zaly/ai"
import { memo } from "@zaly/tui"
import { each } from "@zaly/tui/widgets/each"
import { image } from "@zaly/tui/widgets/image"
import { widget } from "@zaly/tui/widgets/widget"

export const toolImages = widget((content: () => Content | undefined) => {
  const images = memo(() => {
    const parts = toParts(content() ?? "")
    const ret: { mime: string; data: string }[] = []
    for (const part of parts) {
      if (part.type !== "image" || part.source.type !== "base64" || !part.source.data) continue
      ret.push({ data: part.source.data, mime: part.mime })
    }
    return ret
  })

  return each({
    children: (img) =>
      image({ alt: "[Image attachment]", src: `data:${img.mime};base64,${img.data}` }),
    items: images,
  })
})
