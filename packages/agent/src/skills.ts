import type { MetaPart, TextPart, Tool, ToolContext } from "@zaly/ai"
import type { Agent } from "./agent.ts"

import { AiError, defineTool, extractToolResults } from "@zaly/ai"
import { safeStatAsync } from "@zaly/shared"
import { glob } from "@zaly/shared/glob"
import { readFile } from "node:fs/promises"
import { isDeepStrictEqual } from "node:util"
import { dirname } from "pathe"

export type SkillMeta = {
  name: string
  mtime: number
  desc: string
  path: string
  unchanged?: boolean
}

export type SkillTool = Tool<
  { name: string },
  { content: (MetaPart | TextPart)[]; meta: SkillMeta }
>

/**
 * Agent Skills support — discovery, catalog, and the activation tool.
 *
 * Locations scanned (subdirectories containing `SKILL.md`):
 *   - `${cwd}/.agent/skills/`         — project
 *   - `${homedir()}/.agent/skills/`   — user (cross-project)
 *
 * Project shadows user on name collision.
 *
 * Progressive disclosure (per the Agent Skills spec):
 *   - Catalog (name + description) lives in the tool's schema /
 *     description. The model sees this from the start.
 *   - Body of the SKILL.md is loaded only when the tool is invoked.
 *   - References (files under the skill's directory) are *enumerated*
 *     at activation, not read — the model reads them via the `read`
 *     tool when its instructions call for it.
 *
 * Lifecycle:
 *   - Construct with `new Skills({ cwd })` — no I/O yet.
 *   - Call `await skills.load()` to populate the catalog. Idempotent;
 *     re-call to pick up newly installed skills (`/reload-plugins`).
 *   - `skills.tool` returns the current activation tool, or undefined
 *     when the catalog is empty. Lazily built; invalidated on reload.
 */

export interface SkillEntry {
  name: string
  desc: string
  mtime: number
  body: string
  /** Absolute path to the SKILL.md file. */
  path: string
  /** Absolute path to the skill's base directory (parent of SKILL.md).
   *  Used as the workspace anchor for permissions and as the root for
   *  resolving references. */
  dir: string
}

export interface SkillsOptions {
  /** SKILL.md paths, sorted from highest to lowest precedence. */
  paths?: string[]
}

export class Skills {
  readonly catalog = new Map<string, SkillEntry>()
  #tool?: Promise<SkillTool>
  #opts: SkillsOptions

  protected constructor(opts: SkillsOptions = {}) {
    this.#opts = opts
  }

  static async load(opts?: SkillsOptions): Promise<Skills> {
    return new Skills(opts).reload()
  }

  /** (Re)scan project + user `.agent/skills/` directories. Wipes the
   *  current catalog and the cached tool, then repopulates. Safe to
   *  call mid-session — agent uses `this.tool` per-step so the next
   *  request after reload picks up the change. */
  async reload(): Promise<this> {
    this.catalog.clear()
    this.#tool = undefined
    const paths = this.#opts.paths ?? []
    // Load all skills in parallel, but add them to the catalog in order so
    // that the first one wins on name collision.
    const skills = await Promise.all(paths.map(async (path) => await this.#load(path)))
    for (const skill of skills)
      if (skill && !this.catalog.has(skill.name)) this.catalog.set(skill.name, skill)
    return this
  }

  async #load(path: string): Promise<SkillEntry | undefined> {
    if (!path.endsWith("SKILL.md")) return
    const dir = dirname(path)
    try {
      const { meta, mtime, body } = await readSkill(path)
      if (!meta.name || !meta.description || this.catalog.has(meta.name)) return
      return {
        body,
        desc: meta.description,
        dir,
        mtime,
        name: meta.name,
        path,
      }
    } catch {}
  }

  async #update(entry: SkillEntry): Promise<SkillEntry> {
    const updated = (await this.#load(entry.path)) ?? entry
    if (isDeepStrictEqual(updated, entry)) return entry
    this.catalog.set(entry.name, updated)
    this.#tool = undefined
    return updated
  }

  /** Skill base directories — pass each to `agent.permissions.addWorkspace`
   *  so the model can read bundled `references/` files without tripping
   *  permission asks. */
  get dirs(): readonly string[] {
    return [...this.catalog.values()].map((s) => s.dir)
  }

  /** The activation tool. Returns `undefined` when the catalog is empty
   *  (the agent then omits skills entirely from the model's tool list,
   *  per the spec). Lazily built on first access; invalidated by
   *  `load()`. */
  async tool(): Promise<SkillTool | undefined> {
    if (this.catalog.size === 0) return undefined
    return (this.#tool ??= this.#buildTool())
  }

  async #buildTool(): Promise<SkillTool> {
    const { Type } = await import("@zaly/ai")
    const names = [...this.catalog.keys()]
    // oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
    return defineTool({
      name: "skill",
      desc: this.#buildCatalogDesc(),
      parallel: true,
      params: () =>
        Type.Object({
          name: Type.Union(
            names.map((n) => Type.Literal(n)),
            {
              description:
                "Name of the skill to activate. The full SKILL.md " +
                "instructions are loaded as the tool result; bundled " +
                "files in the skill's directory are listed but not read " +
                "— fetch them via the `read` tool when the skill's " +
                "instructions require them.",
            }
          ),
        }),
      call: (args, ctx: ToolContext) => this.#call(args.name as string, ctx),
    })
  }

  async #call(
    requested: string,
    ctx: ToolContext
  ): Promise<{ content: (MetaPart | TextPart)[]; meta: SkillMeta }> {
    let skill = this.catalog.get(requested)
    if (!skill) {
      const available = [...this.catalog.keys()]
      throw new AiError({
        code: "UNKNOWN_SKILL",
        data: { available, name: requested },
        message: `no skill named "${requested}". Available: ${available.join(", ")}`,
      })
    }

    // Refresh the skill entry so we have an up-to-date mtime for staleness checks in `isActivated`.
    skill = await this.#update(skill)

    const meta: SkillMeta = {
      desc: skill.desc,
      mtime: skill.mtime,
      name: skill.name,
      path: skill.path,
    }
    const activated = await this.isActivated(skill, ctx)
    if (activated) {
      // Already activated and fresh — no need to reload or update the tool result.
      meta.unchanged = true
      return {
        content: [
          {
            content: `skill "${skill.name}" unchanged since last read: ${skill.path}`,
            tag: "unchanged",
            type: "meta",
          },
        ],
        meta,
      }
    }

    const references = await listReferences(skill.dir)
    return {
      content: [
        { data: { dir: skill.dir, name: skill.name, references }, tag: "skill", type: "meta" },
        { text: skill.body, type: "text" },
      ],
      meta,
    }
  }

  async isActivated(skill: SkillEntry, ctx: ToolContext): Promise<boolean> {
    const messages = ctx.messages ?? []
    for (const { m, $p, p } of extractToolResults<SkillMeta, "skill">(messages, ["skill"])) {
      const id = m.id
      if (!id || !p.meta || ctx.isMasked?.(id, $p)) continue
      if (p.meta.unchanged) continue
      if (p.meta.name === skill.name) return p.meta.mtime === skill.mtime
    }
    return false
  }

  async activate(name: string, agent: Agent) {
    const ret = await agent.useTool<SkillTool>(
      "skill",
      { name },
      `Skill "${name}" was activated by the user.`
    )
    if (ret.result.meta?.unchanged) return
    return ret
  }

  #buildCatalogDesc(): string {
    const header =
      "Activate one of the available skills below. The skill's full " +
      "SKILL.md instructions are loaded as the tool result; the model " +
      "should follow them directly. Bundled files are listed in the " +
      "result but not eagerly read — fetch the ones the skill's " +
      "instructions reference via the `read` tool."
    const lines = [...this.catalog.values()].map((s) => `- ${s.name}: ${s.desc}`)
    return `${header}\n\nAvailable skills:\n${lines.join("\n")}`
  }
}

// ── Discovery ──────────────────────────────────────────────────────────

async function readSkill(
  path: string
): Promise<{ meta: { name?: string; description?: string }; body: string; mtime: number }> {
  const s = await safeStatAsync(path)
  if (!s?.isFile()) throw new Error(`Skill file not found at ${path}`)
  const raw = await readFile(path, "utf8")
  const { parseFrontmatter } = await import("@zaly/shared/yaml")
  const { fm, body } = await parseFrontmatter(raw)
  return { body, meta: fm, mtime: s.mtimeMs }
}

async function listReferences(dir: string): Promise<string[]> {
  const out: string[] = []
  for await (const rel of glob("**", { cwd: dir, depth: 4, type: "file" })) {
    if (rel === "SKILL.md" || rel.endsWith("/SKILL.md")) continue
    out.push(rel)
    if (out.length >= 200) break
  }
  return out.toSorted()
}
