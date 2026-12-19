---
layout: home

hero:
  text: Code your coding agent.
  tagline: "<span>Instant resume.</span> <span>Native terminal UI.</span> <span>TypeScript plugins.</span>"
  actions:
    - theme: brand
      text: Get started
      link: /guide/
    - theme: alt
      text: GitHub
      link: https://github.com/folke/zaly
---

<script setup>
import HomeDemo from './.vitepress/theme/HomeDemo.vue'
</script>

<div class="home-details">
<section class="home-detail">
<div>

<p class="home-label">01 / Extend</p>

## Change what it does and how it looks

**TypeScript plugins** can change both what the agent does and what you see in the
terminal. Add a tool, a command with a picker, or a live widget in the composer
panel or footer. Save the file, run `/reload`, and keep going.

**No TypeScript needed** for [command templates](./extend/commands.md) and
[skills](./extend/skills.md). Turn repeated prompts into commands with arguments,
or give the agent instructions it can load when it needs them.

[Build a plugin →](./extend/building-plugins.md)

</div>
<div class="home-example">

Ask zaly to write your next plugin or command template.

::: code-group

```ts [footer.ts]
// Show the last event type in the footer
const [event, setEvent] = signal<string>("")
api.events.onAny(({ type }) => setEvent(type))
api.ui.registerWidget({
  type: "footer",
  kind: "event",
  render: (_, ctx) => ctx.style.success(`🗓️ ${event()}`),
  visible: () => event() !== "",
})
```

```ts [debug-tools.ts]
let debug = false

// Toggle debug rendering with `/debug-tools`
api.ui.registerAction({
  cmd: "debug-tools",
  id: "debug-tools",
  desc: "Toggle tools debug rendering",
  fn: () => api.ui.notify("Debug tools " + ((debug = !debug) ? "enabled" : "disabled")),
})

// Render the raw tool result as JSON when debug is enabled
api.ui.registerWidget({
  type: "tool",
  kind: () => debug, // match all tools when debug is enabled
  result: (props) =>
    code({
      code: memo(() => JSON.stringify(props.result, undefined, 2)),
      lang: "json",
    }),
})
```

```handlebars [review.md]
---
description: Review current code changes
args:
  staged:
    type: boolean
    desc: Whether to review staged files only
---

Can you review my
{{staged ? "staged" : "local"}}
changes?
{{_}}

{{#if staged}}
  !`git diff --staged`
{{else}}
  !`git status -s`
{{/if}}
```

```ts [notify.ts]
api.events.on("agent:end", () => {
  if (!api.terminal.focused) {
    api.terminal.notify("zaly finished working")
  }
})
```

:::

</div>
</section>
<section class="home-detail">
<div>

<p class="home-label">02 / Sessions</p>

## Built for long-running sessions

**Pick up where you left off.** Open zaly in your project and your last
conversation is right there, ready to continue.

**Keep working as it grows.** zaly sets older tool output aside and summarizes
earlier messages in the background. The full session stays searchable, so zaly
can look up details it needs.

**Go back without starting over.** Revisit an earlier message in `/tree` and try
a different direction. The original conversation branch stays intact. This
changes the conversation, not your files.

[Explore sessions and context →](./guide/sessions.md)

</div>
<div class="home-example">

Session with **35,000+ messages** and **4,300** in the active conversation.

<HomeDemo lazy title="context" src="/demos/context.cast" label="zaly demo: resume a long-running session and inspect model context" />

</div>
</section>
<section class="home-detail">
<div>

<p class="home-label">03 / Control</p>

## Choose how zaly runs

**[Permissions](./config/permissions.md)** control which files tools can read or write and which network hosts they can reach. Shell commands run in an OS-level sandbox on Linux and macOS.

**[MCP through Code Mode.](./config/mcp.md#how-the-agent-discovers-tools)** Discover tools on demand instead of loading every schema into the prompt. Combine calls in sandboxed JavaScript, filter large responses, and return only the results that matter. Each tool call still follows your permission rules.

**[Run it from a script.](./reference/cli.md)** Use `zaly -p` without opening the interactive UI.

</div>
<div class="home-example">

Request Rust output, with syntax highlighting when stdout is a terminal.

<HomeDemo lazy title="print" src="/demos/print.cast" label="zaly demo: generate a syntax-highlighted Rust function from the command line" />

</div>
</section>
</div>
