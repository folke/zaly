import type { AnyTool, ToolCollection } from "@zaly/agent"
import type { Tool, ToolDef, ToolReturn } from "@zaly/ai"
import type { Static, TObject } from "typebox/type"
import type { Plugin } from "../host/plugin.ts"
import type { ToolWidget } from "../types.ts"

import { defineTool } from "@zaly/ai"

/** Discover and load agent tools, or register new tool definitions. */
export class ToolsApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #tools(): ToolCollection {
    return this.#plugin.host.tools
  }

  /**
   * Load the tools named explicitly, or the resolved active tools if omitted.
   * Explicit names are used as-is; the promise rejects if any is unknown.
   */
  async load(tools?: AnyTool[]): Promise<Tool[]> {
    return this.#tools.load(tools)
  }

  /** List names of all built-in and registered tools, including inactive tools. */
  list(): AnyTool[] {
    return this.#tools.list()
  }

  /**
   * Register a tool definition with a TypeBox parameter schema. Requires an
   * active plugin. The tool contributes to the default set unless `default`
   * is `false`; registration does not change the active selection.
   *
   * @param def - The tool definition, including its parameter schema and implementation.
   * @param widget - Optional terminal rendering overrides for the tool's call preview,
   * result body, or bubble style. Renderer props are inferred from the tool definition.
   * @returns A function that unregisters the tool and any associated widget early.
   * Both are removed automatically when the plugin unloads.
   */
  register<Params extends TObject, Result extends ToolReturn>(
    def: ToolDef<Params, Result>,
    widget?: NoInfer<Pick<ToolWidget<Tool<Static<Params>, Result>>, "call" | "result">>
  ): () => void {
    this.#plugin.assertActive()
    const ret = defineTool(def)
    const cleanup = [this.#plugin.cleanup(this.#tools.register(ret))]
    if (widget) {
      cleanup.unshift(
        this.#plugin.api.ui.registerWidget({
          call: widget.call,
          desc: ret.desc,
          kind: ret.name,
          result: widget.result,
          type: "tool",
        })
      )
    }
    return () => cleanup.forEach((fn) => fn())
  }
}
