import type { SessionInfo } from "@zaly/agent/session"
import type { Flags } from "../types.ts"
import type { CliContext } from "./ctx.ts"

import { loadSession, resumeSession, Session } from "@zaly/agent/session"
import { normPath, safeStatAsync } from "@zaly/shared"

export async function bootstrapSession(flags: Flags): Promise<Session> {
  const filter = flags.session ?? normPath()

  if (flags.new) return await loadSession()

  const s = flags.session ? await safeStatAsync(flags.session) : undefined

  if (s?.isFile()) {
    const path = flags.session!

    if (isClaudePath(path)) {
      const { loadClaudeSession } = await import("@zaly/agent/session/claude")
      const loaded = await loadClaudeSession(path)
      const session = await loadSession()
      // oxlint-disable-next-line no-await-in-loop
      for (const m of loaded.messages) await session.add(m)
      return session
    }

    return await loadSession({ path })
  }

  const session = await resumeSession(filter)

  if (!session && flags.session) throw new Error(`No session found for \`${flags.session}\``)

  return session ?? (await loadSession())
}

function isClaudePath(p: string): boolean {
  // `~/.claude/projects/<encoded>/<id>.jsonl` is Claude Code's layout.
  return /(?:^|\/)\.claude\/projects\//.test(p)
}

export async function switchSession(
  target: SessionInfo | Session | undefined,
  ctx: CliContext,
  opts: { head?: string } = {}
): Promise<boolean> {
  const candidate = target instanceof Session ? target : await loadSession(target)
  try {
    if (!(await ctx.agent.ctx.switchSession(candidate, opts))) {
      if (candidate !== ctx.agent.session) await candidate.close()
      return false
    }
    const active = ctx.agent.session
    if (active !== candidate) await candidate.close()
    return true
  } catch (error) {
    if (candidate !== ctx.agent.session) await candidate.close()
    throw error
  }
}

export async function newSession(ctx: CliContext) {
  return await switchSession(undefined, ctx)
}
