import type { ResolvedConfig } from "./types.ts"

export function defaultEditor(env = process.env): string | undefined {
  return [env.EDITOR, env.VISUAL].map((value) => value?.trim()).find(Boolean)
}

// oxlint-disable-next-line sort-keys
export const defaultSettings = {
  editor: defaultEditor(),
  permissions: {
    preset: "permissive",
  },
  reasoning: "medium",
  trust: "ask",
  ui: {
    copyOnSelect: true,
    footer: {
      left: [
        "spinner vim zaly",
        "status",
        "scroll",
        "tasks",
        "cwd branch",
        "context",
        "usage",
        "*",
      ],
      right: ["model reasoning"],
    },
    header: ["logo welcome", "*"],
    images: true,
    listHeight: 10,
    renderer: "fullscreen",
    sessionTree: ["assistant", "reasoning", "tools"],
    shiki: "auto",
    theme: "tokyonight-moon",
    transparent: false,
    treeHeight: 30,
    viewCycle: ["preview", "full", "compact"],
    // oxlint-disable-next-line sort-keys
    views: {
      preview: { mode: "preview", tool: { read: "compact" } },
      compact: { mode: "compact" },
      full: { mode: "full", tool: { read: "preview" } },
    } as const,
  },
  compaction: {
    backgroundEnabled: true,
    backgroundThreshold: 0.9,
    enabled: true,
    keepTokens: 20_000,
    reasoning: "medium",
    summaryTokens: 10_000,
    threshold: 0.95,
  },
  masking: {
    delta: 0.25,
    enabled: true,
    keepTurns: 40,
    minTokens: 50,
    target: 0.5,
  },
  skills: {
    actionPrefix: "skill:",
    actions: true,
    enabled: true,
  },
  bash: { env: {} },
  commands: {
    actionPrefix: "",
    bash: true,
    expr: true,
  },
  system: {
    git: ["git"],
    npm: process.versions.bun ? ["bun"] : ["npm"],
  },
  search: { provider: "auto" },
  tools: ["*"],
  vim: {
    enabled: false,
    extras: true,
    opt: {
      autoindent: true,
      clipboard: "unnamedplus",
      expandtab: false,
      initialmode: "insert",
      joinspaces: false,
      leader: " ",
      linebreak: true,
      shiftround: true,
      shiftwidth: 2,
      tabwidth: 2,
      timeoutlen: 300,
      wrap: true,
    },
  },
} satisfies ResolvedConfig

export const defaultTools = [
  "bash",
  "edit",
  "read",
  "write",
  "fetch",
  "find",
  "grep",
  "session_search",
  // "agent_send",
  // "agent_spawn",
  // "subagent",
  "task_list",
  "task_poll",
  "task_stop",
  // "wakeup",
  "search",
] as const
