import { defineConfig } from "vitepress"
import { groupIconMdPlugin, groupIconVitePlugin } from "vitepress-plugin-group-icons"
import { widgetPages } from "./widget-pages.ts"

export default defineConfig({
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
    logo: { light: "/logo/wordmark-light.svg", dark: "/logo/wordmark-dark.svg", alt: "zaly" },
    siteTitle: false,
    nav: [
      { text: "Guide", link: "/guide/" },
      { text: "Configuration", link: "/configuration/" },
      { text: "Extend", link: "/extend/" },
      { text: "Reference", link: "/reference/cli" },
      { text: "Developer", link: "/developer" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/" },
          { text: "Installation & terminals", link: "/guide/installation" },
          { text: "Interface", link: "/guide/interface" },
          { text: "Conversation & tasks", link: "/guide/conversation" },
          { text: "Sessions & context", link: "/guide/sessions" },
          { text: "Troubleshooting", link: "/guide/troubleshooting" },
        ],
      },
      {
        text: "Configuration",
        items: [
          { text: "Configuration files", link: "/configuration/" },
          { text: "Authentication & models", link: "/configuration/models" },
          { text: "Permissions", link: "/configuration/permissions" },
          { text: "Resources & appearance", link: "/configuration/resources" },
        ],
      },
      {
        text: "Extend zaly",
        items: [
          { text: "Overview", link: "/extend/" },
          { text: "Project instructions", link: "/extend/instructions" },
          { text: "Command templates", link: "/extend/commands" },
          { text: "Skills", link: "/extend/skills" },
          {
            text: "Plugins",
            collapsed: true,
            items: [
              { text: "Using Plugins", link: "/extend/plugins" },
              { text: "Building Plugins", link: "/extend/building-plugins" },
              { text: "Lifecycle & events", link: "/extend/plugin-lifecycle" },
              { text: "Sessions & state", link: "/extend/plugin-state" },
              { text: "Building terminal UI", link: "/extend/plugin-ui" },
            ],
          },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "CLI", link: "/reference/cli" },
          { text: "Slash commands", link: "/reference/commands" },
          { text: "Keybindings", link: "/reference/keybindings" },
          { text: "Settings", link: "/reference/settings" },
          { text: "Tools", link: "/reference/tools" },
          { text: "Paths & environment", link: "/reference/paths" },
        ],
      },
      {
        text: "API Reference",
        items: [
          { text: "Plugin API", link: "/reference/plugin-api" },
          { text: "Plugin Events", link: "/reference/plugin-events" },
          {
            text: "Widgets",
            collapsed: true,
            items: widgetPages.map((name) => ({ text: name, link: `/tui/widgets/${name}` })),
          },
        ],
      },
      { text: "Developer resources", link: "/developer" },
    ],
    search: { provider: "local" },
    socialLinks: [{ icon: "github", link: "https://github.com/folke/zaly" }],
    editLink: { pattern: "https://github.com/folke/zaly/edit/main/docs/:path" },
    footer: { message: "Released under the MIT License.", copyright: "Copyright © Folke Lemaitre" },
  },
})
