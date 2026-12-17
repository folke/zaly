import type { DefaultTheme } from "vitepress"

import { defineConfig } from "vitepress"
import { groupIconMdPlugin, groupIconVitePlugin } from "vitepress-plugin-group-icons"
import cli from "../../packages/cli/package.json" with { type: "json" }
import { widgetPages } from "./widget-pages.ts"

export default defineConfig<DefaultTheme.Config & { runtime: { bun: string; node: string } }>({
  title: "zaly",
  description: "Terminal coding agent with instant resume and TypeScript plugins.",
  cleanUrls: true,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/logo/mark.svg" }],
    [
      "link",
      {
        rel: "preload",
        href: "/fonts/geist-1.8.1/Geist-Variable.woff2",
        as: "font",
        type: "font/woff2",
        crossorigin: "anonymous",
      },
    ],
  ],
  srcExclude: ["nav.md"],
  sitemap: { hostname: "https://zaly.dev" },
  markdown: {
    // theme: { light: "github-light", dark: "tokyo-night" },
    config(md) {
      md.use(groupIconMdPlugin)
    },
  },
  vite: {
    plugins: [
      groupIconVitePlugin({
        customIcon: {
          bun: "logos:bun",
          npm: "logos:npm-icon",
          pnpm: "logos:pnpm",
          yarn: "logos:yarn",
        },
      }),
    ],
  },
  themeConfig: {
    runtime: {
      bun: cli.engines.bun.replace(/^>=\s*/, ""),
      node: cli.engines.node.replace(/^>=\s*/, ""),
    },
    logo: { light: "/logo/wordmark-light.svg", dark: "/logo/wordmark-dark.svg", alt: "zaly" },
    siteTitle: false,
    nav: [
      { text: "Guide", link: "/guide/" },
      { text: "Config", link: "/config/" },
      { text: "Extend", link: "/extend/" },
      { text: "Reference", link: "/reference/cli" },
      { text: "Developer", link: "/developer" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting Started", link: "/guide/" },
          { text: "Interface", link: "/guide/interface" },
          { text: "Conversation & Tasks", link: "/guide/conversation" },
          { text: "Sessions & Context", link: "/guide/sessions" },
          { text: "Troubleshooting", link: "/guide/troubleshooting" },
        ],
      },
      {
        text: "Config",
        items: [
          { text: "Config Files", link: "/config/" },
          { text: "Authentication & Models", link: "/config/models" },
          { text: "Permissions", link: "/config/permissions" },
          { text: "MCP Servers", link: "/config/mcp" },
          { text: "Resources & Appearance", link: "/config/resources" },
        ],
      },
      {
        text: "Extend",
        items: [
          { text: "Overview", link: "/extend/" },
          { text: "Project Instructions", link: "/extend/instructions" },
          { text: "Command Templates", link: "/extend/commands" },
          { text: "Skills", link: "/extend/skills" },
          {
            text: "Plugins",
            collapsed: true,
            items: [
              { text: "Using Plugins", link: "/extend/plugins" },
              { text: "Building Plugins", link: "/extend/building-plugins" },
              { text: "Lifecycle & Events", link: "/extend/plugin-lifecycle" },
              { text: "Sessions & State", link: "/extend/plugin-state" },
              { text: "Building Terminal UI", link: "/extend/plugin-ui" },
            ],
          },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "CLI", link: "/reference/cli" },
          { text: "Slash Commands", link: "/reference/commands" },
          { text: "Keybindings", link: "/reference/keybindings" },
          { text: "Settings", link: "/reference/settings" },
          { text: "Tools", link: "/reference/tools" },
          { text: "Paths & Environment", link: "/reference/paths" },
        ],
      },
      {
        text: "API",
        items: [
          { text: "Plugin API", link: "/reference/plugin-api" },
          { text: "Plugin Events", link: "/reference/plugin-events" },
          {
            text: "Widgets",
            collapsed: true,
            items: widgetPages.map((name) => ({
              text: name.charAt(0).toUpperCase() + name.slice(1),
              link: `/tui/widgets/${name}`,
            })),
          },
        ],
      },
      { text: "Developers", link: "/developer" },
    ],
    search: { provider: "local" },
    socialLinks: [{ icon: "github", link: "https://github.com/folke/zaly" }],
    editLink: { pattern: "https://github.com/folke/zaly/edit/main/docs/:path" },
    footer: { message: "Released under the MIT License.", copyright: "Copyright © Folke Lemaitre" },
  },
})
