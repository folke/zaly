import type { Config } from "@zaly/config"
import type { CliContext } from "../core/ctx.ts"

import { prettyPath } from "@zaly/shared"

export async function run(ctx: CliContext): Promise<void> {
  const config = await ctx.loadConfig()
  const settings: Config = {
    ...config.$,
    plugins: config.resources.list({ plugin: true }).map((p) => p.plugin.uri),
  }
  const resources = {
    commands: await config.resources.commands(),
    plugins: await config.resources.plugins(),
    skills: await config.resources.skills(),
    themes: await config.resources.themes(),
  }
  const { settingsReviverIssues } = await import("@zaly/config")
  const issues = settingsReviverIssues(settings)
  for (const issue of issues) {
    console.warn(`- **${issue.path}**: ${issue.msg}`)
  }
  const env = await ctx.dotenv()
  if (settings.bash?.env) {
    settings.bash = {
      env: Object.fromEntries(Object.keys(settings.bash.env).map((key) => [key, "[redacted]"])),
    }
  }
  const safeSettings = settings.mcp ? { ...settings, mcp: "[redacted]" } : settings
  ctx.log(
    `- **user**: ${prettyPath(config.user.path)}\n- **project**: ${prettyPath(config.project.path)}`
  )
  ctx.log("")
  ctx.log({ config: safeSettings, env, resources })
}
