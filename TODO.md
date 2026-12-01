# Zaly backlog

## Next up

- [ ] perms
  - [ ] env rules
  - [ ] add perm rule changes to agent notifier
  - [ ] validate sandbox rules
  - [ ] read patterns
  - [x] get failures after bash. show to agent and user
  - [x] tool for agent to ask for exatr perms or skip sandbox
  - [x] git status
  - [x] auto trust project setting changes from within zaly
  - [x] project settings with changed rev just silently doesnt load it
  - [x] .git for write

- [ ] health | doctor

- [ ] Add headless mode: one-shot prompt or stdin input, text and JSON output, and a non-interactive permission policy that never auto-approves a prompt.
- [ ] Finish the MCP client. Start from the WIP on the `mcp` branch and route MCP tools through the existing validation, permissions, and task lifecycle.
- [ ] Rework permissions so uncertain operations aren't auto-approved, and let users persist accepted rules in the intended scope.
- [ ] Add Kitty keyboard protocol support, especially reliable Shift+Enter, while keeping legacy terminal input working.
- [ ] Finish subagents and swarms, with the focus on inter-agent messaging. `subagent`, `agent_spawn`, `agent_send`, and `wakeup` are off by default today.
- [ ] Expose tool-call hooks through the existing plugin event API.
- [ ] Send a desktop notification when the agent finishes a turn and Zaly isn't focused.

### Plugin prerequisite

- [ ] Fix Jiti resolving `@zaly/*` to `dist/` and giving plugins separate copies of registries and reactive primitives. Verify shared instances in a packed install before relying on plugins for integrations.

## UI and terminal

- [ ] Add composer undo.
- [ ] Consider showing the active node's details in the `/tree` picker.
- [ ] Check whether long composer drafts need mouse-wheel scrolling in addition to cursor-following.
- [ ] Reproduce tool-result wrapping issues before changing the general renderer.
- [ ] Add an input dialog widget; consider more widgets as specific use cases arise.
- [ ] Consider a left border for user messages and dimmer context lines in diffs.
- [ ] Consider a simpler Markdown rendering mode and Vim-style input editing.
- [ ] Assess configurable icons / optional Nerd Font icons. Styled icons and shortcodes already exist.
- [ ] Consider per-surface renderer options, initial widget creation timing, and idle renderer performance.
- [ ] Review ANSI theme behavior, punctuation/delimiter styles, and whether the style builder should keep ANSI support.
- [ ] Explore component primitives beyond the existing `show` widget, especially suspense and error boundaries.
- [ ] Explore opening ANSI scrollback in Neovim: `ls -la --color=always | nvim +"lua vim.api.nvim_open_term(0, {})"`.

## Sessions and agent

- [ ] Decide whether to support forking into a separate session, beyond navigating branches in `/tree`.
- [ ] Define the scope of a dedicated session plugin API beyond existing session events.
- [ ] Consider concurrent sessions and rotation for very long session logs.
- [ ] Recheck context usage estimates: first response, last reported usage, and tokens added since that response.
- [ ] Improve live tool previews: verify whether any widget starts late and which tool results still need incremental rendering. Tool-call argument deltas and streaming dispatch already exist.
- [ ] Consider persistent per-agent tool state and agent-facing file-change notifications.
- [ ] Check whether agents need project and resource paths beyond the working directory and the resources already included in context.
- [ ] Decide whether agents should have access to any of Zaly's API.
- [ ] Review what the model sees after session resume and compaction. `session_search` already covers retrieving masked tool results.
- [ ] Support PDF and image attachments in assistant messages; image generation is a separate idea.

## Plugins, providers, and maintenance

- [ ] Remove the CLI postinstall shebang rewrite. Keep the published `zaly` bin on Node, document `bunx --bun -p @zaly/cli zaly`, and verify both paths with a packed install.
- [ ] Revisit plugin install/update helpers. A GitHub ref-SHA check could skip a full fetch on unchanged `gh:` packs; no extra registry is needed just for updates.
- [ ] Revisit Google/Gemini and GitHub Copilot OAuth support. Clarify any remaining Codex/OpenAI model-catalog overlap separately from the existing Codex sign-in.
- [ ] Consider `zaly doctor` for config, auth, runtime, and terminal diagnostics.
- [ ] Check whether Proton Pass's agent integration is useful here.
- [ ] Refactor utility modules or remove internal barrel imports when there is a concrete dependency or maintenance benefit.
- [ ] Add regression tests as specific gaps are found. Revisit Tree-sitter only if Shiki leaves a concrete highlighting gap.

## Lower priority

- [ ] Revisit file checkpoints and undo. Keep file restore separate from `/tree` navigation; it needs a diff preview and conflict detection so it doesn't overwrite changes from another tab or editor.
- [ ] Revisit live bash output only if background task snapshots and completion notifications leave a concrete gap.
- [ ] Defer iTerm2 images. Prefer Kitty graphics with Unicode placeholders over adding another positioned-image path.

## Standalone distribution (deferred)

- [ ] Prototype `bun build --compile` Release assets for supported platforms. Smoke-test the Shiki worker, plugins, and image conversion without a checkout or `node_modules`.
- [ ] Keep Sharp on both runtimes for now. Revisit `Bun.Image` for standalone raster images only once there is a viable SVG rasterizer that doesn't require a browser. SVG support matters more than matching every other Sharp input format.
- [ ] Start with direct downloads or a package manager that selects the executable. Defer npm platform packages and a launcher until there is demand for compiled builds on npm.
