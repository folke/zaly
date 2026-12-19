import type { ConfigScope, ResourcePack, ResourcePackFilter, ResourceType } from "@zaly/config"
import type { AnyStyle, RenderCtx } from "@zaly/tui"
import type { Option } from "@zaly/tui/widgets/select"
import type { McpDefinition } from "../../core/mcp.ts"

export type ResourceView = ResourcePackFilter & { type?: "pack" | "mcp" }

export type ResourceItem = Option & {
  render: (ctx: RenderCtx) => string
  icon?: (color: AnyStyle, ctx: RenderCtx) => string
  enabled?: boolean
  scope?: ConfigScope
  open?: () => Promise<void>
  iconOffset?: number
  children?: ResourceItem[]
} & (
    | { kind: "root" | "project" | "user" | "packs" | "mcp-servers" }
    | { kind: "mcp"; definition: McpDefinition }
    | { kind: "pack"; pack: ResourcePack }
    | { kind: "type"; type: ResourceType }
    | { kind: "resource"; path: string }
  )

export const icons = {
  checked: "[x]",
  disabled: "○",
  enabled: "●",
  partial: "◓",
  unchecked: "[ ]",
}

export function resourceGroup(item: ResourceItem): ResourceItem {
  return {
    ...item,
    get enabled() {
      return this.children?.some((c) => c.enabled) ?? false
    },
    set enabled(value: boolean) {
      const current = this.enabled
      if (current === value) return
      for (const child of this.children ?? []) {
        if (child.enabled !== undefined) child.enabled = value
      }
    },
    icon(color: AnyStyle, ctx: RenderCtx) {
      const s = ctx.style
      const children = (this.children ?? []).filter((child) => child.enabled !== undefined)
      const count = children.length
      const enabled = children.filter((c) => c.enabled).length
      return s.add(color)(
        // oxlint-disable-next-line no-nested-ternary
        enabled === 0 ? icons.disabled : enabled === count ? icons.enabled : icons.partial
      )
    },
  }
}
