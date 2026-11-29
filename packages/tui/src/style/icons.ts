import type { AnyStyle } from "./types.ts"

export type Icon = {
  symbol: string
  style?: AnyStyle
}
export type IconName = keyof typeof defaults
export type IconConfig = Partial<Record<IconName, string | Icon>>

const defaults = {
  checked: {
    style: "mdListChecked",
    symbol: "[x]",
  },
  hr: "─",
  quote: "┃",
  unchecked: {
    style: "mdListUnchecked",
    symbol: "[ ]",
  },
} as const satisfies Record<string, string | Icon>

export class Icons {
  #icons = new Map<string, Icon>()

  constructor(icons: IconConfig = {}) {
    for (const name of Object.keys(defaults) as IconName[]) {
      const base = defaults[name]
      const icon = icons[name] ?? base
      this.#icons.set(
        name,
        typeof icon === "string"
          ? { style: typeof base === "string" ? undefined : base.style, symbol: icon }
          : icon
      )
    }
  }

  get(name: IconName): Icon | undefined {
    return this.#icons.get(name)
  }

  has(name: string): name is IconName {
    return this.#icons.has(name)
  }
}
