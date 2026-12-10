import { defineConfig } from "tsdown"
import replacePlugin from "unplugin-replace/vite"
import pkg from "./package.json" with { type: "json" }

export default defineConfig({
  entry: {
    main: "src/main.ts",
    zaly: "bin/zaly.ts",
  },
  exports: {
    bin: {
      zaly: "./bin/zaly.ts",
    },
  },
  plugins: [replacePlugin({ __VERSION__: JSON.stringify(pkg.version) })],
  outputOptions: {
    plugins: [
      {
        name: "fix-shebang",
        renderChunk(code, chunk) {
          if (chunk.name === "zaly") {
            return code.replace(/^#![^\n]*/, "#!/usr/bin/env node")
          }
        },
      },
    ],
  },
})
