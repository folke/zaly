import type { SessionNode } from "./types.ts"

/**
 * Storage backend for a `Session`'s DAG.
 *
 * The store is the source of truth for nodes. `Session` reads through
 * the store for chain walks, and writes new nodes via `write()`.
 *
 * Implementations:
 *   - `MemoryStore` — `Map<uuid, SessionNode>`, no persistence. Used
 *     by tests and ephemeral / in-process sessions.
 *   - `JsonlStore` — append-only JSONL file. Lazily reads newest-first
 *     batches and shares their cache across independent scan cursors.
 *
 * Async by design — even `get()` may involve I/O for backends that don't
 * cache the full DAG in memory. Callers that need synchronous reads
 * should pre-warm via `Session`'s chain walk (which populates Session's
 * own caches as it goes).
 *
 * `root` is the most recently appended node. Loading a store sets `root`
 * from the last persisted record. The in-memory state must reflect an
 * append before `write()` resolves, so reads after awaiting the write
 * see the new root.
 */
export interface SessionStore {
  /** The most recently appended node — drives chain walks. Undefined
   *  for an empty store. */
  readonly root: SessionNode | undefined

  /** Lookup by uuid. Returns undefined for unknown ids. */
  get: (id: string) => Promise<SessionNode | undefined>

  /** Append a node. Becomes the new root before the returned promise resolves. */
  write: (node: SessionNode) => Promise<void>

  /** Optional flush + cleanup hook — called by `Session.close()`. */
  close?: () => Promise<void>

  /** Raw batches in newest-first append order. Each cursor sees the local writes
   *  present at first iteration and may stop early without closing the shared reader.
   *  Consumers may call get() between batches; read-ahead by another consumer
   *  must not cause this cursor to skip nodes. Session supplies query semantics. */
  scan: () => AsyncIterable<readonly SessionNode[]>
}
