import { readFile } from "node:fs/promises"
import { basename } from "node:path"
import { defineRoutes } from "vitepress"
import { widgetPages } from "../../.vitepress/widget-pages.ts"

export default defineRoutes({
  watch: `../../../packages/tui/docs/widgets/{${widgetPages.join(",")}}.md`,
  paths(files) {
    return Promise.all(
      files.map(async (file) => {
        const markdown = await readFile(file, "utf8")
        return {
          params: { widget: basename(file, ".md") },
          content: markdown.replace(
            /\]\(\.\.\/((?:guide|demos)\/[\w-]+)(#[^)]+)?\)/g,
            "](https://github.com/folke/zaly/blob/main/packages/tui/docs/$1.md$2)"
          ),
        }
      })
    )
  },
})
