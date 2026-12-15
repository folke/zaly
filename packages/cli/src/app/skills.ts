import type { Action } from "@zaly/tui"
import type { App } from "./app.ts"

async function update(app: App): Promise<void> {
  const actions: Action[] = []
  const skills = app.agent.ctx.skills

  if (app.$.skills.actions && skills) {
    for (const skill of skills.catalog.values()) {
      actions.push({
        cmd: `${app.$.skills.actionPrefix ?? "skill:"}${skill.name}`,
        desc: skill.desc,
        fn: async () => {
          const toolUse = await skills.activate(skill.name, app.agent)
          if (!toolUse) app.notify(`Skill \`${skill.name}\` already activated.`, { level: "warn" })
          else {
            app.agent.send(toolUse.messages)
            app.notify(`Activated skill \`${skill.name}\`...`, { level: "success" })
          }
        },
        id: `skill.${skill.name}`,
        source: "skills",
      })
    }
  }

  app.actions.delete({ source: "skills" })
  app.actions.register(actions, { default: false })
}

export async function attachSkills(app: App): Promise<void> {
  app.ctx.config.on("refresh", () => update(app))
  app.ctx.agent.ctx.on("skills", () => update(app))
  return update(app)
}
