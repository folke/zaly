import type { PermissionPresetName } from "./presets.ts"
import type { CheckResult, FileAccess, ResourceAccess, Rule, Verdict } from "./types.ts"

import { normPath } from "@zaly/shared"
import { fileHandler } from "./handlers/files.ts"
import { permissionPresets } from "./presets.ts"

export type PermissionOptions = {
  /** Session cwd — anchor for resolving relative paths and the default
   *  spawn cwd for bash subprocesses. Pinned at construction; the agent
   *  never mutates `process.cwd()`, and there's no `cd` tool. Defaults
   *  to `process.cwd()`. */
  cwd?: string
  /** Named preset — supplies a baseline rule set. Explicit `rules` win
   *  over preset rules on conflict (first-match-wins resolution; user
   *  rules are listed before preset rules at construction). */
  preset?: PermissionPresetName
  rules?: Rule[] | Partial<Record<Verdict, string[] | undefined>>
  /** Initial workspace list. `cwd` is auto-added so the user doesn't
   *  have to repeat it. Pass paths absolute (or relative — they'll be
   *  resolved against `cwd`). */
  workspaces?: readonly string[]
}

/** Owns per-session file permissions and approved rules. */
export class PermissionManager {
  readonly cwd: string
  #rules: Rule[] = []
  #sensitiveRules: Rule[] = []
  #workspaces: string[]

  constructor(opts?: PermissionOptions) {
    this.cwd = normPath(opts?.cwd)
    if (opts?.rules) {
      const more = Array.isArray(opts.rules) ? opts.rules : parseRules(opts.rules)
      this.#rules.push(...more)
      this.#sensitiveRules.push(...more)
    }
    if (opts?.preset) {
      const rules = parseRules(permissionPresets[opts.preset].rules)
      this.#rules.push(...rules)
      this.#sensitiveRules.push(
        ...rules.filter((r) => opts.preset === "yolo" || r.policy !== "allow")
      )
    }
    this.#workspaces = (opts?.workspaces ?? []).map((p) => normPath(this.cwd, p))
    // Auto-include cwd so users don't have to repeat it. Listed first so
    // longest-prefix lookup in handlers stays predictable.
    if (!this.#workspaces.includes(this.cwd)) this.#workspaces.unshift(this.cwd)
  }

  // ── Workspaces ──────────────────────────────────────────────────────

  get workspaces(): readonly string[] {
    return this.#workspaces
  }

  addWorkspace(path: string): void {
    const abs = normPath(this.cwd, path)
    if (!this.#workspaces.includes(abs)) this.#workspaces.push(abs)
  }

  removeWorkspace(path: string): void {
    const abs = normPath(this.cwd, path)
    const i = this.#workspaces.indexOf(abs)
    if (i !== -1) this.#workspaces.splice(i, 1)
  }

  // ── Rules ───────────────────────────────────────────────────────────

  get rules(): readonly Rule[] {
    return this.#rules
  }

  /** Unsupported or malformed rules, including legacy Bash and tool rules. */
  get invalidRules(): readonly Rule[] {
    return this.#rules.filter((r) => r.scope !== "read" && r.scope !== "write")
  }

  addRule(rule: Rule): void {
    this.#rules.unshift(rule)
    this.#sensitiveRules.unshift(rule)
  }

  // ── Dispatch ────────────────────────────────────────────────────────

  check(request: ResourceAccess): CheckResult {
    const scope = request.kind
    const matchesScope = (rule: Rule): rule is Rule<FileAccess> => rule.scope === scope
    return fileHandler.validate(request.path, {
      cwd: this.cwd,
      rules: this.#rules.filter(matchesScope),
      scope,
      sensitiveRules: this.#sensitiveRules.filter(matchesScope),
      workspaces: this.#workspaces,
    })
  }
}

/** Parse Claude-Code-style permission config (a verdict-keyed map of
 *  pattern strings) into structured `Rule<string>[]`.
 *
 *  Pattern shapes accepted:
 *    "Read(src/**)" → { scope: "read", pattern: "src/**" }
 *    "Write"        → { scope: "write", pattern: "*" }   // bare name = scope-wide
 *
 *  Scopes are normalized to lower-case so config can use either
 *  TitleCase ("Read") or lowercase ("read") interchangeably.
 *
 *  Malformed entries are pushed verbatim so `manager.invalidRules`
 *  surfaces them — typos in the scope ("Raed(...)") are caught the same way. */
export function parseRules(rules: Partial<Record<Verdict, string[] | undefined>>): Rule[] {
  const ret: Rule[] = []
  for (const policy of Object.keys(rules) as Verdict[]) {
    const patterns = rules[policy]
    if (!Array.isArray(patterns)) continue
    for (const raw of patterns) {
      const m = raw.match(/^(\w+)(?:\((.+)\))?$/)
      if (m) {
        const [, scope, pat = "*"] = m
        ret.push({ pattern: pat, policy, scope: scope.toLowerCase() })
      } else {
        // Truly malformed — preserve verbatim so invalidRules surfaces it.
        ret.push({ pattern: raw, policy, scope: "invalid" })
      }
    }
  }
  return ret
}
