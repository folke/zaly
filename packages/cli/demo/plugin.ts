import type { PluginApi } from "@zaly/plugin"

export default function demo(api: PluginApi) {
  api.ui.registerWidget({
    kind: "cwd",
    render: (_, ctx) => ctx.style.success("~/demo"),
    type: "footer",
  })

  api.ui.registerWidget({
    kind: "model",
    render: (_, ctx) => ctx.style.success("openai/gpt-9000"),
    type: "footer",
  })
}
