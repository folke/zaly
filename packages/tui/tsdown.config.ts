import { defineConfig } from "tsdown"

export default defineConfig({
  deps: {
    // `#ansi` (string-width / slice-ansi / wrap-ansi) is pervasive; `#md`
    // (marked, ~100ms cold) is only pulled by the markdown widget. Keeping
    // both external lets the main bundle stay lean and defers marked until
    // `await import("#md")` actually runs.
    neverBundle: ["#md"],
  },
  entry: {
    "completion/*": "src/widgets/completion/*.ts",
    "md.bun": "src/runtime/md.bun.ts",
    "md.node": "src/runtime/md.node.ts",
    "services/*": "src/services/*.ts",
    "shiki/server": "src/shiki/server.ts",
    "vim/opt": "src/vim/opt.ts",
    "widgets/*": "src/widgets/*.ts",
    ansi: "src/style/ansi.ts",
    clipboard: "src/input/clipboard.ts",
    edit: "src/edit/index.ts",
    health: "src/health.ts",
    index: "src/index.ts",
    keys: "src/input/keys.ts",
    markdown: "src/markdown/index.ts",
    queries: "src/input/queries.ts",
    renderer: "src/renderer/index.ts",
    shiki: "src/shiki/index.ts",
    style: "src/style/index.ts",
    text: "src/layout/text.ts",
    themes: "src/themes/registry.ts",
    vim: "src/vim/index.ts",
  },
  exports: {
    // `ansi`/`md` are entries only so tsdown emits them as separate
    // chunks (for `publishConfig.imports` to point at). They're not
    // part of the public surface.
    exclude: ["md.*", "shiki/server"],
  },
})
