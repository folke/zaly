import type {
  CustomEntry,
  Session,
  SessionInfo,
  SessionListOpts,
  SessionNode,
} from "@zaly/agent/session"
import type { Plugin } from "../host/plugin.ts"

import { BUILTIN_STATE, listSessions, loadSession } from "@zaly/agent/session"
import { normPath, safeStatAsync } from "@zaly/shared"

/** Location accepted when switching; complete SessionInfo values can be passed directly. */
export type SessionTarget = Pick<SessionInfo, "path"> &
  Partial<Pick<SessionInfo, "id" | "dir" | "workspace">>

export class SessionApi {
  #plugin: Plugin

  constructor(plugin: Plugin) {
    this.#plugin = plugin
  }

  get #session(): Session {
    this.#plugin.assertLoaded()
    if (!this.#plugin.agent) throw new Error("No active agent")
    return this.#plugin.agent.session
  }

  get id(): string {
    return this.#session.id
  }

  get dir(): string {
    return this.#session.dir
  }

  get path(): string | undefined {
    return this.#session.path
  }

  /** Directory this session is associated with for listing and discovery.
   * Does not load configuration/resources from it or change the current cwd. */
  get workspace(): string {
    return this.#session.settings.workspace ?? this.#plugin.config.paths.cwd
  }

  get head(): string | undefined {
    return this.#session.head
  }

  /** Search migrated nodes newest-first. Defaults to the active compaction window. */
  async nodes(opts: Parameters<Session["nodes"]>[0] = {}): Promise<SessionNode[]> {
    return this.#session.nodes(opts)
  }

  /** Effective branch-relative state; built-in kinds may be read but not overwritten. */
  getState(kind: string): Record<string, unknown> | undefined {
    return this.#session.getState(kind)
  }

  async setState(kind: string, data: Record<string, unknown>): Promise<string> {
    this.#plugin.assertActive()
    if (Object.values(BUILTIN_STATE).some((value) => value === kind)) {
      throw new Error(`Cannot overwrite built-in session state ${JSON.stringify(kind)}`)
    }
    return this.#session.setState(kind, data)
  }

  /** Append ordered user-only data. Kinds are shared, not plugin-namespaced. */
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

  /** Activate an existing session without taking ownership away from the host. */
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

  /** Activate another node in this session through the host's cancellable replay path. */
  async checkout(head: string): Promise<boolean> {
    this.#plugin.assertActive()
    return this.#plugin.host.switchSession(this.#session, { head })
  }
}
