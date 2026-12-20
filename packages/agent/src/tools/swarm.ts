import type { MetaPart, TextPart, ToolContext } from "@zaly/ai"

import { defineTool, AiError, Type } from "@zaly/ai"

async function requireSwarm(ctx: ToolContext, tool: string) {
  const agent = ctx.agent
  if (!agent)
    throw new AiError({
      code: "MISSING_TOOL_CONTEXT",
      message: `${tool} requires an Agent reference on the context.`,
    })
  const swarm = await ctx.swarm?.()
  if (!swarm)
    throw new AiError({
      code: "MISSING_TOOL_CONTEXT",
      message: `${tool} requires a Swarm registry on the context.`,
    })
  if (!agent.parent) swarm.attach(agent, { desc: "Swarm coordinator", name: "root" })
  return { agent, swarm }
}

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const agentListTool = defineTool({
  name: "agent_list",
  desc:
    "List addressable agents in your swarm, including peers and the root. " +
    "Shows each agent's ID, description, parent, and current status. " +
    "The caller is marked as self. Use the returned IDs with `agent_send`.",
  parallel: true,
  params: () => Type.Object({}),
  async call(_, ctx) {
    const { agent, swarm } = await requireSwarm(ctx, "agent_list")
    return {
      result: {
        agents: swarm.entries.map((entry) => ({
          desc: entry.desc,
          id: entry.id,
          parent: entry.agent.parent ? swarm.find(entry.agent.parent)?.id : undefined,
          self: entry.agent === agent,
          status: entry.agent.status,
        })),
      },
    }
  },
})

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const agentSpawnTool = defineTool({
  name: "agent_spawn",
  desc:
    "Spawn a subagent under your supervision. The new agent inherits " +
    "your model, permissions, and tools (cwd, skill catalog, etc.). " +
    "It runs in the background. When it stops, your queue receives its " +
    "final response or an idle/paused status as a system message tagged " +
    "`<agent>`, even if it produced no text. Use `agent_send` to follow up.",
  parallel: true,
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      name: Type.String({
        description:
          'Short identifier for inter-agent addressing — e.g. `"reviewer"`, ' +
          '`"researcher"`. Other agents reference this subagent by name. ' +
          "The swarm auto-suffixes (`reviewer-2`, `reviewer-3`, ...) on " +
          "collision, so feel free to reuse role names.",
        minLength: 1,
      }),
      desc: Type.String({
        description:
          "One-line description of what this subagent is doing. Surfaces " +
          "in agent listings so you (and humans observing) can keep track.",
      }),
      prompt: Type.String({
        description:
          "System prompt for the subagent — defines its role and " +
          "constraints. Spell out what it needs to know; the subagent " +
          "does NOT inherit your prompt.",
      }),
      task: Type.Optional(
        Type.String({
          description:
            "Initial task for the subagent, sent as its first user " +
            "message. Omit to spawn an idle subagent that will do " +
            "nothing until you `agent_send` to it.",
        })
      ),
    }),

  async call(args, ctx): Promise<(MetaPart | TextPart)[]> {
    const { agent, swarm } = await requireSwarm(ctx, "agent_spawn")
    const entry = await swarm.spawn(agent, {
      desc: args.desc,
      name: args.name,
      prompt: args.prompt,
      task: args.task,
    })
    return [
      {
        data: { desc: entry.desc, name: entry.name },
        tag: "agent",
        type: "meta",
      },
      { text: `spawned subagent "${entry.name}".`, type: "text" },
    ]
  },
})

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const agentSendTool = defineTool({
  name: "agent_send",
  desc:
    "Send a message to an agent in your swarm, including peers or the root. " +
    "The recipient runs if idle. Messages from a parent are user input; other " +
    "agents receive a system message identifying the sender. Use `agent_list` to find recipients.",
  parallel: true,
  params: () =>
    // oxlint-disable-next-line sort-keys -- semantic param order
    Type.Object({
      to: Type.String({
        description:
          "ID of the recipient in your swarm, including any auto-suffix. See `agent_list`.",
        minLength: 1,
      }),
      content: Type.String({
        description: "Message body — what you want the subagent to do or know.",
        minLength: 1,
      }),
    }),

  async call(args, ctx): Promise<string> {
    const { agent, swarm } = await requireSwarm(ctx, "agent_send")
    const target = swarm.get(args.to)
    if (!target) {
      const known = swarm.entries.filter((entry) => entry.agent !== agent).map((entry) => entry.id)
      throw new AiError({
        code: "UNKNOWN_AGENT",
        data: { available: known, to: args.to },
        message:
          known.length === 0
            ? `no agent named "${args.to}". No other agents are currently in the swarm.`
            : `no agent named "${args.to}". Available: ${known.join(", ")}.`,
      })
    }
    swarm.send(agent, target.agent, args.content)
    return `sent to ${target.name}.`
  },
})
