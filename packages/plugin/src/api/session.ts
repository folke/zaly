import type {
  CustomEntry,
  Session,
  SessionListOpts,
  SessionNode,
  SessionNodesOpts,
} from "@zaly/agent/session"
import type { Simplify } from "@zaly/shared"
import type { Plugin } from "../host/plugin.ts"

import { BUILTIN_STATE, listSessions, loadSession } from "@zaly/agent/session"
import { normPath, safeStatAsync } from "@zaly/shared"

export type SessionInfo = {
  /** uuidv7 session id. Absent for non-managed external paths until the
   *  session is loaded — the file's session-start node carries the
   *  authoritative id. */
  id: string
  /** Absolute path to the session file. Typically within `zalyPaths.sessions`. */
  path: string
  /** Data directory used for session artifacts */
  dir: string
  /** The session's workspace containing its .zaly/ resources */
  workspace: string
}

export type SessionSnapshot = Readonly<
  Simplify<
    Omit<SessionInfo, "path" | "workspace"> & {
      head?: string
      path?: string
      workspace?: string
    }
  >
>

/** Location accepted when switching; complete SessionInfo values can be passed directly. */
export type SessionTarget = Simplify<Pick<SessionInfo, "path"> & Partial<SessionInfo>>

/** Inspect and navigate the current session. A cached facade follows session changes. */
export class SessionApi {
  #plugin: Plugin

  /** @internal */
  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #session(): Session {
    this.#plugin.assertLoaded()
    if (!this.#plugin.agent) throw new Error("No active agent")
    return this.#plugin.agent.session
  }

  /** The current session's unique ID. */
  get id(): string {
    return this.#session.id
  }

  /** The session's directory, distinct from its associated workspace. */
  get dir(): string {
    return this.#session.dir
  }

  /** The session history file path, if assigned. */
  get path(): string | undefined {
    return this.#session.path
  }

  /**
   * Whether an active session is available to read or update. This can already
   * be true during plugin activation on reload. It does not imply the model is
   * ready or transcript replay is complete. Listen for `session:ready` to
   * refresh session- or branch-specific state even when this flag stays true.
   */
  get ready(): boolean {
    return !!this.#plugin.ctx
  }

  /**
   * Directory associated with the session for listing and discovery. This does
   * not load its configuration or resources, or change the current cwd.
   */
  get workspace(): string {
    return this.#session.settings.workspace ?? this.#plugin.config.paths.cwd
  }

  /** The current branch head's node ID, or `undefined` if the session has no nodes. */
  get head(): string | undefined {
    return this.#session.head
  }

  /**
   * Search migrated nodes newest-first. Scope defaults to the `active`
   * compaction window; use `branch` for branch history or `full` for all nodes.
   * An explicit `head` is only supported with `branch`.
   */
  async nodes(opts: SessionNodesOpts = {}): Promise<SessionNode[]> {
    return this.#session.nodes(opts)
  }

  /**
   * Read a detached snapshot of branch-relative state, including built-in kinds.
   * The optional type argument describes the expected shape; it does not validate stored data.
   */
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- caller supplies the expected state shape
  getState<T extends object = Record<string, unknown>>(kind: string): T | undefined {
    return this.#session.getState(kind) as T | undefined
  }

  /**
   * Replace branch-relative state for a kind and return the new node ID.
   * Kinds are shared across plugins; built-in kinds cannot be overwritten.
   */
  async setState(kind: string, data: Record<string, unknown>): Promise<string> {
    this.#plugin.assertActive()
    if (Object.values(BUILTIN_STATE).some((value) => value === kind)) {
      throw new Error(`Cannot overwrite built-in session state ${JSON.stringify(kind)}`)
    }
    return this.#session.setState(kind, data)
  }

  /** Append a timeline node outside model context and return its ID. Kinds are shared. */
  async addCustom(entry: CustomEntry): Promise<string> {
    this.#plugin.assertActive()
    return this.#session.addCustom(entry)
  }

  /** List metadata only; does not load session histories. */
  async list(opts: SessionListOpts = {}): Promise<SessionInfo[]> {
    this.#plugin.assertLoaded()
    return listSessions(opts)
  }

  /** Create and activate a session. Returns false if the host switch hook cancels. */
  async new(opts: { workspace?: string } = {}): Promise<boolean> {
    this.#plugin.assertActive()
    return this.#activate({ workspace: opts.workspace ?? this.workspace })
  }

  /** Activate an existing session by path. Returns `false` if the host switch hook cancels. */
  async switch(target: SessionTarget): Promise<boolean> {
    this.#plugin.assertActive()
    const path = normPath(target.path)
    const stat = await safeStatAsync(path)
    if (!stat?.isFile()) throw new Error(`Session file not found: ${path}`)
    return this.#activate({ ...target, path })
  }

  async #activate(target: Partial<SessionInfo>): Promise<boolean> {
    this.#plugin.assertActive()
    const host = this.#plugin.host
    if (!host.agent) throw new Error("No active agent")
    const session = await loadSession(target)
    try {
      this.#plugin.assertActive()
    } catch (error) {
      await session.close()
      throw error
    }
    return host.switchSession(session)
  }

  /** Check out a node through the host's replay path. Returns `false` if the switch hook cancels. */
  async checkout(head: string): Promise<boolean> {
    this.#plugin.assertActive()
    return this.#plugin.host.switchSession(this.#session, { head })
  }
}
