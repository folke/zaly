# Sessions & state

## Sessions and state

`api.session` always resolves the current session, even when the facade is cached.
Identity getters expose `id`, `path`, `dir`, `head`, and `workspace`. The workspace
is an association for listing/discovery, not a request to load its config/resources
or change cwd.

Use `nodes({ scope, filter, limit })` for newest-first migrated nodes; scope defaults
to `active`, with `branch` and `full` available explicitly. `getState(kind)` and
`setState(kind, data)` access branch-relative checkpointed state. Kinds are shared,
not automatically plugin-namespaced; built-in kinds exported as `BUILTIN_STATE`
may be read but cannot be overwritten through the plugin facade. `addCustom()`
appends user-only timeline data and permits any kind. This is separate from
`api.state`, whose user/project/session-scoped storage does not rewind on checkout.

`list()` returns `SessionInfo` metadata without loading histories. `new({ workspace })`,
`switch(target)`, and `checkout(nodeId)` use host-controlled, cancellable activation
and replay, returning `false` on cancellation. A switch target requires `path` and
optionally supplies `id`, `dir`, and `workspace`; complete list results work directly.
Mutations/navigation are rejected during disposal; inspection remains available to
cleanup callbacks until disposal completes.
