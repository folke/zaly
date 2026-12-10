import type { AnyTool, ToolCollection } from "@zaly/agent"
import type { Tool, ToolDef, ToolReturn } from "@zaly/ai"
import type { TObject } from "typebox/type"
import type { Plugin } from "../host/plugin.ts"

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
   * is `false`; registration does not change the active selection. The tool
   * is removed when the plugin unloads.
   *
   * @returns A function that unregisters the tool early.
   */
  register<Params extends TObject, Result extends ToolReturn>(
    def: ToolDef<Params, Result>
  ): () => void {
    this.#plugin.assertActive()
    const ret = defineTool(def)
    return this.#plugin.cleanup(this.#tools.register(ret))
  }
}
