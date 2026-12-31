/** Pele's generated SVG subset, not a general CSS cascade implementation. */
const attributes = new Set([
  "fill",
  "stroke",
  "color",
  "stop-color",
  "flood-color",
  "lighting-color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "rx",
  "ry",
])

function decode(value: string): string {
  return value.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (entity, name: string) => {
    if (name.startsWith("#"))
      return String.fromCodePoint(
        Number.parseInt(name.slice(name[1] === "x" ? 2 : 1), name[1] === "x" ? 16 : 10)
      )
    return (
      ({ amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' } as Record<string, string>)[name] ??
      entity
    )
  })
}

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")

function declarations(style: string): [string, string][] {
  const out: [string, string][] = []
  let start = 0
  let depth = 0
  let quote = ""
  for (let i = 0; i <= style.length; i++) {
    const c = style[i]
    if (quote) {
      if (c === quote && style[i - 1] !== "\\") quote = ""
    } else if (c === '"' || c === "'") quote = c
    else if (c === "(") depth++
    else if (c === ")") depth--
    else if ((c === ";" && depth === 0) || i === style.length) {
      const part = style.slice(start, i)
      const colon = part.indexOf(":")
      if (colon !== -1) out.push([part.slice(0, colon).trim(), part.slice(colon + 1).trim()])
      start = i + 1
    }
  }
  if (depth !== 0 || quote) throw new Error("Unbalanced SVG style")
  return out
}

/** Resolve nested var() calls with fallbacks, preserving quoted literal text. */
export function resolveSvgValue(
  value: string,
  variables: ReadonlyMap<string, string>,
  stack: string[] = [],
  budget = { remaining: 2048 }
): string {
  if (stack.length > 32 || value.length > 16_384) throw new Error("SVG variable expansion limit")
  let out = ""
  let quote = ""
  for (let i = 0; i < value.length;) {
    const c = value[i]!
    if (quote) {
      out += c
      if (c === quote && value[i - 1] !== "\\") quote = ""
      i++
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      out += c
      i++
      continue
    }
    if (!value.startsWith("var(", i)) {
      out += c
      i++
      continue
    }
    if (--budget.remaining < 0) throw new Error("SVG variable expansion limit")
    let depth = 1
    let comma = -1
    let end = i + 4
    let innerQuote = ""
    for (; end < value.length; end++) {
      const char = value[end]
      if (innerQuote) {
        if (char === innerQuote && value[end - 1] !== "\\") innerQuote = ""
      } else if (char === '"' || char === "'") innerQuote = char
      else if (char === "(") depth++
      else if (char === ")" && --depth === 0) break
      else if (char === "," && depth === 1 && comma === -1) comma = end
    }
    if (depth !== 0) throw new Error("Unclosed SVG variable")
    const name = value.slice(i + 4, comma === -1 ? end : comma).trim()
    if (!/^--[\w-]+$/.test(name) || stack.includes(name))
      throw new Error("Invalid or cyclic SVG variable")
    const replacement =
      variables.get(name) ?? (comma === -1 ? undefined : value.slice(comma + 1, end))
    if (replacement === undefined) throw new Error(`Unknown SVG variable: ${name}`)
    out += resolveSvgValue(replacement, variables, [...stack, name], budget)
    if (out.length > 16_384) throw new Error("SVG variable expansion limit")
    i = end + 1
  }
  return out
}

/** Bake Pele root variables into presentation attributes and inline styles only. */
export function standaloneMermaidSvg(
  svg: string,
  palette: Readonly<Record<string, string>>
): string {
  const root = /^<svg\b[^>]*>/.exec(svg)?.[0]
  if (!root || /<(?:script|foreignObject|style|image)\b/i.test(svg))
    throw new Error("Unsupported diagram SVG")
  const rootStyle = /\bstyle="([^"]*)"/.exec(root)?.[1] ?? ""
  const variables = new Map(Object.entries(palette))
  for (const [name, value] of declarations(decode(rootStyle)))
    if (name.startsWith("--")) variables.set(name, value)
  const budget = { remaining: 100_000 }
  const resolved = (value: string) => {
    const result = resolveSvgValue(decode(value), variables, [], budget)
    if (/\b(?:calc|color-mix|light-dark|oklab|oklch|lab|lch|hwb|color)\s*\(/i.test(result))
      throw new Error("Unsupported diagram CSS expression")
    return result
  }
  const resolvedSvg = svg.replace(/<(?:[^<>"']|"[^"]*"|'[^']*')*>/g, (tag, offset: number) => {
    let radius = ""
    const output = tag.replace(
      /([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g,
      (attribute, name: string, quoted: string) => {
        const value = quoted.slice(1, -1)
        if (name === "style") {
          const style: string[] = []
          for (const [property, raw] of declarations(decode(value))) {
            if (property.startsWith("--")) {
              if (offset !== 0) throw new Error("Unsupported scoped diagram variable")
              continue
            }
            const computed = resolved(escape(raw))
            // SVG 1.1 rasterizers do not consistently implement CSS geometry properties.
            if ((property === "rx" || property === "ry") && /^<rect\b/.test(tag)) {
              if (!/^\d+(?:\.\d+)?(?:px)?$/.test(computed))
                throw new Error("Unsupported diagram radius")
              if (!new RegExp(`\\b${property}=`).test(tag))
                radius += ` ${property}="${computed.replace(/px$/, "")}"`
            } else style.push(`${property}:${computed}`)
          }
          return style.length ? `style="${escape(style.join(";"))}"` : ""
        }
        if (!attributes.has(name)) return attribute
        return `${name}="${escape(resolved(value))}"`
      }
    )
    return radius ? output.replace(/\/?>(?=$)/, `${radius}$&`) : output
  })
  // Use transparent gaps in the connector lines instead of colored label boxes.
  // The text and routing stay put; the old background bounds provide the mask geometry.
  const gaps: string[] = []
  const unboxed = resolvedSvg.replace(
    /(<g\b[^>]*\bclass="(?:[^"]*\s)?pele-edge-label(?:\s[^"]*)?"[^>]*>\s*)(<rect\b[^>]*\/?>)/g,
    (_match, group: string, rect: string) => {
      const gap = rect.replace(
        /\s(x|y|width|height)="([^"]*)"/g,
        (_attribute, dimension: string, raw: string) => {
          const value = Number(raw)
          if (!Number.isFinite(value)) throw new Error("Invalid diagram label geometry")
          const delta = dimension === "x" || dimension === "y" ? -4 : 8
          return ` ${dimension}="${Math.round((value + delta) * 100) / 100}"`
        }
      )
      gaps.push(gap.replace(/\sfill="[^"]*"/, ' fill="black"'))
      return group
    }
  )
  if (!gaps.length) return resolvedSvg
  const viewBox = /\bviewBox="([^"]*)"/.exec(root)?.[1]?.split(/\s+/).map(Number)
  if (viewBox?.length !== 4 || viewBox.some((n) => !Number.isFinite(n)))
    throw new Error("Invalid diagram viewBox")
  const [x, y, width, height] = viewBox
  const id = "zaly-label-gaps"
  const masked = unboxed.replace(
    /<g\b[^>]*\bclass="(?:[^"]*\s)?pele-(?:edges|casings)(?:\s[^"]*)?"[^>]*>/g,
    (group) => group.replace(/>$/, ` mask="url(#${id})">`)
  )
  const bounds = `x="${x}" y="${y}" width="${width}" height="${height}"`
  return masked.replace(
    /^<svg\b[^>]*>/,
    (svgRoot) =>
      `${svgRoot}<defs><mask id="${id}" maskUnits="userSpaceOnUse" ${bounds}><rect ${bounds} fill="white"/>${gaps.join("")}</mask></defs>`
  )
}
