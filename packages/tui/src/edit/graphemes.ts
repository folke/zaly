let segmenter: Intl.Segmenter | undefined

function getSegmenter(): Intl.Segmenter {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" })
  return segmenter
}

/** Shared segmentation without initializing ICU merely by importing an editing module. */
export const graphemes = {
  resolvedOptions: () => getSegmenter().resolvedOptions(),
  segment: (input: string) => getSegmenter().segment(input),
}
