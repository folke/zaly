import { defineConfig } from "tsdown"

export default defineConfig({
  copy: ({ outDir }) => [
    {
      from: [
        "../../docs/**/*.md",
        "!../../docs/nav.md",
        "!../../docs/public/**",
        String.raw`!../../docs/**/\[*\].md`,
      ],
      to: `${outDir}/docs`,
      flatten: false,
    },
    {
      from: [`../tui/docs/widgets/*.md`],
      to: `${outDir}/docs/tui/widgets`,
    },
  ],
  entry: {
    health: "src/health.ts",
    index: "src/index.ts",
    mcp: "src/tools/mcp.ts",
    session: "src/session/index.ts",
    "session/claude": "src/session/claude.ts",
  },
})
