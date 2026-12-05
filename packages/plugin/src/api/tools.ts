import type { AnyTool, ToolCollection } from "@zaly/agent"
import type { StaticOf, Tool, ToolDef } from "@zaly/ai"
import type { Static, TObject, TSchema } from "typebox/type"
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

  register<Params extends TObject, Result extends TSchema = TSchema, Meta extends object = object>(
    def: ToolDef<Params, Result, Meta>
  ): Tool<Static<Params>, StaticOf<Result>, Meta> {
    this.#plugin.assertActive()
    const ret = defineTool(def)
    this.#plugin.cleanup(this.#tools.register(ret))
    return ret
  }
}
