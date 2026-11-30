# Zaly backlog

## Next up

- [ ] Remove the CLI postinstall shebang rewrite. Keep the published `zaly` bin on Node, document `bunx --bun -p @zaly/cli zaly`, and verify both paths with a packed install.
- [ ] Review what the model sees after session resume and compaction. `session_search` already covers retrieving masked tool results.

## UI and terminal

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
- [ ] Expand swarms beyond spawn and direct messages if needed: shared rooms, and ownership of swarm creation and lifetime.
- [ ] Support PDF and image attachments in assistant messages; image generation is a separate idea.

## Plugins, providers, and maintenance

- [ ] Identify missing plugin hooks on top of the existing registration and event APIs.
- [ ] Revisit plugin install/update helpers. A GitHub ref-SHA check could skip a full fetch on unchanged `gh:` packs; no extra registry is needed just for updates.
- [ ] Revisit Google/Gemini and GitHub Copilot OAuth support. Clarify any remaining Codex/OpenAI model-catalog overlap separately from the existing Codex sign-in.
- [ ] Consider `zaly doctor` for config, auth, runtime, and terminal diagnostics.
- [ ] Check whether Proton Pass's agent integration is useful here.
- [ ] Refactor utility modules or remove internal barrel imports when there is a concrete dependency or maintenance benefit.
- [ ] Add regression tests as specific gaps are found. Revisit Tree-sitter only if Shiki leaves a concrete highlighting gap.

## Standalone distribution (deferred)

- [ ] Prototype `bun build --compile` Release assets for supported platforms. Smoke-test the Shiki worker, plugins, and image conversion without a checkout or `node_modules`.
- [ ] Keep Sharp on both runtimes for now. Revisit `Bun.Image` for standalone raster images only once there is a viable SVG rasterizer that doesn't require a browser. SVG support matters more than matching every other Sharp input format.
- [ ] Start with direct downloads or a package manager that selects the executable. Defer npm platform packages and a launcher until there is demand for compiled builds on npm.
