export function entryAt(ends: readonly number[], start: number): number {
  let lo = 0
  let hi = ends.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (ends[mid] <= start) lo = mid + 1
    else hi = mid
  }
  return lo
}

export type HistoryCursor = { index: number; offset: number }

type Viewport = {
  tail: number
  tailRows: number
  height: number
  stable: () => boolean
  load: (index: number) => Promise<number>
}

export async function historyBottom({
  tail,
  tailRows,
  height,
  stable,
  load,
}: Viewport): Promise<HistoryCursor> {
  let index = tail
  let offset = tailRows - height
  while (offset < 0 && index > 0 && stable()) {
    // oxlint-disable-next-line no-await-in-loop
    offset += await load(--index)
  }
  return { index, offset: Math.max(0, offset) }
}

/** Resolve a row-relative move and measure enough entries to cover the viewport. */
export async function measureViewport(
  viewport: Viewport,
  cursor: HistoryCursor
): Promise<HistoryCursor | undefined> {
  const { tail, tailRows, height, stable, load } = viewport
  let { index, offset } = cursor
  while (offset < 0 && index > 0 && stable()) {
    // oxlint-disable-next-line no-await-in-loop
    offset += await load(--index)
  }
  offset = Math.max(0, offset)

  let covered = 0
  for (let i = index; i <= tail && stable(); i++) {
    // oxlint-disable-next-line no-await-in-loop
    const rows = i === tail ? tailRows : await load(i)
    if (i === index && rows <= offset && i < tail) {
      index++
      offset -= rows
      continue
    }
    covered += i === index ? rows - offset : rows
    if (covered >= height) return { index, offset }
  }
  if (stable()) await historyBottom(viewport)
}
