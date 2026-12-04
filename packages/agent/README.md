# @zaly/agent

Agent runtime used by zaly.

`@zaly/agent` owns the conversation/session loop, tool execution, permissions,
long-running task tracking, compaction, masking, skills, and subagents. It is UI
agnostic and is used by [`@zaly/cli`](../cli).

> [!WARNING]
> Alpha package. Public APIs are not frozen.

## Install

```sh
bun add @zaly/agent @zaly/ai typebox
```

Most users should install [`@zaly/cli`](../cli) instead.

## What it provides

- **Agent loop** — streams model output, dispatches tool calls, resumes after
  tool results, and stops on clear stop reasons.
- **Sessions** — JSONL-backed conversation/session storage with compaction and
  navigation support.
- **Tools** — built-in tool runtime, permissions, preflight checks, long-running
  task registry, and task polling/abort support.
- **Context management** — token scoring, compaction, masking, and recent-turn
  preservation for long sessions.
- **Skills and subagents** — reusable instructions and delegated agent runs.

## Minimal shape

```ts
import { createAgent } from "@zaly/agent"

const agent = await createAgent({
  model,
  tools,
})

agent.send({ role: "user", content: "Help me fix the tests" })
await agent.run()
```

For provider/model loading and tool definitions, see [`@zaly/ai`](../ai).

## Edit snapshots

Successful edit results include `meta.original` and either `meta.patch` or
`meta.content`. Patches are single-file, zero-context unified diffs against the
exact original, including its line endings and final-newline state. New edits
store whichever representation is smaller; older sessions retain full `content`.
Consumers can reconstruct the new text with standard unified-patch tooling or
pass either representation to `@zaly/tui/widgets/diff`. No session migration is needed.

## Custom timeline entries

```ts
await agent.session.addCustom({ kind: "build-report", data: { passed: 42, failed: 0 } })
```

Custom entries contain JSON-serializable data, advance the branch head, and emit the
normal `node` event. They persist in the session DAG but never appear in `messages`
or `branch()` and never enter model context. They are ordered occurrences, not
session-settings snapshots; transcript rendering is a separate concern.

## Session searches

`session.find({ scope, filter, limit })` returns actual DAG nodes, newest-first,
with node-local migrations and no settings decoration. Scope defaults to
`"active"` (current compaction window and retained tail); `"branch"` walks the
selected head's full ancestry, and `"full"` searches every branch. Filters run after
migration, and limits count matches. Non-positive limits return no nodes.

Compaction records remain `type: "compact"`; searches never substitute summary
messages. Use `session.messages` or `session.branch()` for chronological message
projections. `session.nodes()` is the full-scope search without a filter. Only
`session-settings` nodes carry a settings payload; searches never resolve ancestors
for decoration or migration. New nodes persist `v: 1`; legacy nodes without `v` are
migrated idempotently on read, independently of historical settings.

Storage backends expose `scan()`, an async iterable of newest-first raw batches.
Each cursor snapshots local appends at first iteration and may stop early without
closing the shared reader. Ancestor lookups can read ahead; other cursors still see
those cached batches. Query filtering, limits, and migrations belong only
to `Session.find()`.

## License

MIT © Folke Lemaitre
