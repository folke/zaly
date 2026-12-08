import type { AnyTool, ToolCollection } from "@zaly/agent"
import type { Streamable, Tool, ToolDef, ToolReturn } from "@zaly/ai"
import type { TObject } from "typebox/type"
import type { Plugin } from "../plugin.ts"

import { defineTool } from "@zaly/ai"

export class ToolsApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #tools(): ToolCollection {
    return this.#plugin.host.tools
  }

  async load(tools?: AnyTool[]): Promise<Tool[]> {
    return this.#tools.load(tools)
  }

  list(): AnyTool[] {
    return this.#tools.list()
  }

  register<
    Params extends TObject,
    Result extends ToolReturn | Streamable,
    Meta extends object = object,
  >(def: ToolDef<Params, Result, Meta>): ReturnType<typeof defineTool<Params, Result, Meta>> {
    this.#plugin.assertActive()
    const ret = defineTool(def)
    this.#plugin.cleanup(this.#tools.register(ret))
    return ret
  }
}
