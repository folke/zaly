import { defineConfig } from "tsdown"

export default defineConfig({
  entry: {
    index: "src/index.ts",
    widgets: "src/widgets.ts",
    host: "src/host/index.ts",
  },
})
