import type { ImageInfo } from "../../src/image/info.ts"

import sharp from "sharp"
import { describe, expect, test } from "vitest"
import { imageCompress, imageConvert, isWritable } from "../../src/image/convert.ts"

const svg = (id: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><text>${id}</text></svg>`
  )

const fakeImage = (format: ImageInfo["format"], data = Buffer.from([1, 2, 3])): ImageInfo => ({
  data,
  format,
  height: 1,
  path: "/tmp/fake-source",
  type: "image",
  width: 1,
})

describe("isWritable", () => {
  test("recognizes formats sharp can write", () => {
    expect(isWritable(fakeImage("png"))).toBe(true)
    expect(isWritable(fakeImage("jpeg"))).toBe(true)
    expect(isWritable(fakeImage("webp"))).toBe(true)
    expect(isWritable(fakeImage("gif"))).toBe(false)
    expect(isWritable({ data: Buffer.from("text"), format: "plain", type: "text" } as any)).toBe(
      false
    )
  })
})

describe("imageConvert", () => {
  test("returns the source unchanged when its format already matches", async () => {
    const img = fakeImage("png")
    const out = await imageConvert(img, "png")
    expect(out).toBe(img)
  })

  test("returns the source unchanged when its format is in the list", async () => {
    const img = fakeImage("webp")
    const out = await imageConvert(img, ["png", "webp"])
    expect(out).toBe(img)
  })

  test("does not invoke sharp when no conversion is needed", async () => {
    // If sharp were loaded for a no-op conversion, this would throw on
    // systems without the optional dep installed. The fact that this
    // resolves cleanly is the assertion.
    const img = fakeImage("jpeg")
    await expect(imageConvert(img, "jpeg")).resolves.toBe(img)
  })

  test.each([
    [20, 10, 1024, 512],
    [4000, 2000, 2896, 1448],
    [1038, 3216, 1038, 3216],
  ])("rasterizes a %ix%i SVG at a bounded size with alpha", async (width, height, w, h) => {
    const data = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><circle cx="5" cy="5" r="4"/></svg>`
    )
    const out = await imageConvert(fakeImage("svg", data), "png")
    expect(out).toMatchObject({ format: "png", height: h, width: w })
    expect(await sharp(out!.data).metadata()).toMatchObject({ hasAlpha: true, height: h, width: w })
  })

  test.each([
    [4000, 4000],
    [200, 10_000],
    [10_000, 20_000],
  ])("bounds SVG pixel count and long edges for %ix%i images", async (width, height) => {
    const data = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="red"/></svg>`
    )
    const out = await imageConvert(fakeImage("svg", data), "png")
    const metadata = await sharp(out!.data).metadata()
    expect(metadata.width).toBeLessThanOrEqual(8192)
    expect(metadata.height).toBeLessThanOrEqual(8192)
    expect(metadata.width * metadata.height).toBeLessThanOrEqual(4_194_304)
    expect(metadata.width / metadata.height).toBeCloseTo(width / height, 2)
  })

  test("does not change the pixel dimensions of raster conversions", async () => {
    const jpeg = await sharp({ create: { background: "red", channels: 3, height: 10, width: 20 } })
      .jpeg()
      .toBuffer()
    await expect(imageConvert(fakeImage("jpeg", jpeg), "png")).resolves.toMatchObject({
      format: "png",
      height: 10,
      width: 20,
    })
  })
})

describe("imageCompress", () => {
  test("returns small writable images unchanged without loading sharp", async () => {
    const img = fakeImage("webp")
    await expect(imageCompress(img, { maxBytes: img.data.length })).resolves.toBe(img)
  })

  test("compresses non-writable images through jpeg fallback", async () => {
    const img = fakeImage("svg", svg(`compress-${Date.now()}`))
    const out = await imageCompress(img, { maxBytes: 1, maxDimension: 5, quality: 60 })
    expect(out.format).toBe("jpeg")
    expect(out.data.length).toBeGreaterThan(0)
    expect(out.path).toContain("zaly-image-compress-")
  })
})
