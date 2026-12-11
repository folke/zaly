# Tool results and task updates

- [ ] task:update event + task:done, task:start
- [ ] backgrounded

Replace output-schema-based tool results and the tool-owned `Streamable` protocol with inferred result envelopes, ordinary async execution, and push updates owned by the task harness.

## 1. Introduce the new tool result types

- [ ] Use `foo.ts` as the inference sketch and settle the public types in `@zaly/ai`.
  - [ ] Allow bare `Content` (string or content-part array) as a shorthand.
  - [ ] Allow mutually exclusive envelopes: `{ content, meta? }`, `{ result, meta? }`, or `{ error, meta? }`.
  - [ ] Keep `result` a JSON object; do not allow bare JSON objects as model-facing results.
  - [ ] Infer structured `result` and `meta` from the actual callback return type, including async callbacks and return unions.
  - [ ] Keep tool-specific data under `meta`, not arbitrary top-level fields.
- [ ] Normalize returns into `ResolvedToolResult`.
  - [ ] Always provide model-facing `content`; convert structured `result` to JSON content and retain the typed `result` alongside it.
  - [ ] Normalize returned `AiError` / `ErrorInfo` and caught exceptions into the error outcome.
  - [ ] Use `error` as the discriminant: success retains its inferred required fields; failures allow metadata to be absent because execution may have thrown before producing it.
  - [ ] Include `partial?: boolean`: `true` for non-final updates, `false` or omitted for final results. The harness sets this, not tool authors.
  - [ ] Serialize only model-facing content through provider adapters. `meta` stays model-hidden; do not accidentally serialize the entire envelope.
- [ ] Remove tool output schemas and their runtime validation.
  - [ ] Remove the result-schema generic/property, compiled result validator, and associated API plumbing.
  - [ ] Keep parameter schemas, coercion/defaults, and argument validation unchanged.
  - [ ] Leave validation of untrusted external output at its own boundary (for example an MCP adapter).
  - [ ] Wrap existing plain-object tool returns in `{ result: ... }` where they are intended for the model.
- [ ] Carry inferred result/meta types through tool utilities, `ToolResultPart`, hooks, and renderer-facing types.
  - [ ] Preserve the `tool:result` / core `tool-result-before` contract: modifications happen before the ordinary renderer notification and persistence.
  - [ ] Keep synthetic-call behavior explicit rather than silently broadening hook scope.
- [ ] Add type tests for shorthand content, structured results, inferred metadata, async/union returns, error narrowing, and rejected mixed envelopes.
- [ ] Update runtime tests and regenerate intentional API reports.

## 2. Replace `ctx.meta` with returned metadata

- [ ] Audit every `ctx.meta` read/write, including built-ins, plugin tools, subagents, tests, and docs.
- [ ] Return metadata in the result envelope instead of assigning it through `ctx.meta`.
  - [ ] Preserve file-tool metadata used by renderers and context masking, including original content, paths, mtimes, and changed ranges.
  - [ ] Preserve bash sandbox violations and full-output-file information.
  - [ ] Preserve subagent/session references and any other task-related metadata.
- [ ] Remove the mutable `ctx.meta` slot and the runner's metadata-injection plumbing once callers have migrated.
- [ ] Preserve metadata availability for backgrounded work.
  - [ ] Final-return metadata alone is not available in a background placeholder.
  - [ ] Identify metadata that can be supplied early through `ctx.update` in step 3; do not assume completion can amend the original persisted result.
- [ ] Check existing persisted sessions and renderer fallbacks; no gratuitous changes to the stored `meta` field.
- [ ] Verify tools, permissions/preflight, rendering, masking, and result hooks still receive the expected data.

## 3. Replace `Streamable` with task-owned updates

- [ ] Make the full `call()` promise represent the execution lifetime, including long-running work.
- [ ] Add a typed `ctx.update(update)` callback.
  - [ ] Accept the new return shapes and normalize updates to `ResolvedToolResult` with `partial: true`.
  - [ ] Support metadata-only progress updates without requiring model-facing content/result.
  - [ ] Updates are replacement snapshots, not implicit merges or append deltas.
  - [ ] Ignore updates after the call settles.
  - [ ] Normalize the final return or exception with `partial: false` and settle the task.
- [ ] Move observation and freshness tracking into Tasks.
  - [ ] Keep the latest normalized result as task-owned state; `structuredClone` accepted snapshots so tools cannot mutate them after submission.
  - [ ] Keep a detached last-model-delivered baseline, cloned when the initial response or `task_poll` delivers a snapshot.
  - [ ] Record the pre-`tool:result`-hook snapshot as that baseline, so hook transformations do not create perpetual false freshness.
  - [ ] `task_poll` returns the latest snapshot when it differs by `isDeepStrictEqual`; otherwise return a no-updates response.
  - [ ] `task_list` freshness inspection must not consume output or advance the baseline.
  - [ ] Live renderer observation never advances the model-delivery baseline.
  - [ ] Distinguish no snapshot yet from an intentionally empty result.
  - [ ] Completion delivery must happen even if content/meta are unchanged; transitioning from partial to final is meaningful.
- [ ] Preserve harness-owned backgrounding.
  - [ ] Keep the grace window; the first update does not itself force backgrounding.
  - [ ] At grace expiry, return the latest snapshot plus task state, or a running placeholder if no snapshot exists.
  - [ ] Do not automatically inject every update into the conversation. Updates feed live views and polling; background completion still produces the final system message.
  - [ ] Keep `tool:result` for model-facing tool-result delivery, not every live revision. Background completion messages remain a separate task path.
  - [ ] Use the execution `ctx.signal` for cancellation, replacing tool-owned `abort()` callbacks.
- [ ] Migrate bash and the other streamable tools, including subagents.
  - [ ] Bash pushes bounded output snapshots, retaining the full-output-file link when one exists.
  - [ ] Throttle/coalesce noisy stdout updates; do not emit a snapshot for every byte or line by default.
  - [ ] Polling now returns a changed snapshot, not an incremental stdout delta. Update tool descriptions and tests accordingly.
  - [ ] Renderers do not subscribe directly to bash's `TextStream` or consume its line iterator.
- [ ] Remove `Streamable`, `isStreamable`, and the old `poll` / `hasNew` / `done` / `abort` integration once all callers have migrated.
- [ ] Revisit task identity and renderer lookup.
  - [ ] Make the tool-call/task association available at allocation time, before the first result is delivered.
  - [ ] Decide whether to unify task and tool-call IDs or retain an explicit `callId`; check provider ID uniqueness and existing persisted references before changing semantics.
- [ ] Wire live task results to the existing renderer path.
  - [ ] Expose the latest result, `partial`, and task lifecycle state without tool-specific polling/stream protocols.
  - [ ] Keep backgrounded/running distinct from successfully completed, independently of sticky/pending placement.
  - [ ] Keep the persisted result the model received separate from the live display snapshot.
  - [ ] On replay/restart, render persisted data without pretending an old task is still attached or automatically tailing its files.
- [ ] Test fast completion, grace expiry, queued calls, cancellation, errors, ignored late updates, snapshot ownership, unchanged polls, freshness, and final delivery.
- [ ] Test renderer attachment during execution and continued updates after backgrounding, without changing model polling state.
- [ ] Run Node/Bun suites, regenerate API/export reports, and verify packed-package imports after public API changes.

## Later, once the core path is working

- [ ] Broaden tool renderer registration into task-aware rendering, rather than introducing a second competing bubble for the same execution.
- [ ] Decide the public read-only task view and task lifecycle notifications (`task:start`, `task:update`, `task:done`). These are distinct from actionable `tool:call` / `tool:result` hooks.
- [ ] Consider cached equality/revision bookkeeping only if profiling justifies it; start with `isDeepStrictEqual`.
- [ ] Revisit durable task-completion records if replay needs final background-task status. Do not duplicate full output into the session by default.
