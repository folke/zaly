import type { AuthSource, ModelProvider } from "@zaly/ai"
import type { App } from "./app.ts"

import { toError } from "@zaly/shared"
import { withOAuth } from "./oauth.ts"

type AuthStatus = {
  source: AuthSource | "no-auth"
  details?: string
}

const recommended = new Set(["openai", "openai-codex", "anthropic", "openrouter", "google"])

function isRecommended(p: ModelProvider): boolean {
  return recommended.has(p.id) || p.source !== "models.dev"
}

export async function listProviders(app: App): Promise<void> {
  const model = await app.ctx.models()
  const auth = await app.ctx.auth()
  const providers = await model.providers()

  const authStatus = async (p: ModelProvider): Promise<AuthStatus | undefined> => {
    if (!p.oauth && !p.env?.length && !p.apiKey) return { source: "no-auth" }
    const a = await auth.getAuth(p, { verify: false })
    return a ? { details: a.details, source: a.source } : undefined
  }

  const items = await Promise.all(
    providers.map(async (p) => {
      const status = await authStatus(p)
      return {
        desc: p.doc,
        enabled: !!status,
        provider: p,
        status,
        text: p.name,
      }
    })
  )

  items.sort((a, b) => {
    const ar = isRecommended(a.provider) ? 0 : 1
    const br = isRecommended(b.provider) ? 0 : 1
    if (ar !== br) return ar - br
    if (a.enabled && !b.enabled) return -1
    if (!a.enabled && b.enabled) return 1
    return a.text.localeCompare(b.text)
  })

  await app.pick({
    actions: {
      "provider.login": {
        desc: "Login to the selected provider",
        fn: ({ node: select }) => {
          const item = select.item
          if (!item) return
          const provider = item.provider
          void app.ctx.logger.try(async () => {
            try {
              await login(app, provider)
              item.enabled = !!(await authStatus(provider))
              select.invalidate()
            } catch (error) {
              app.ctx.logger.error(`Failed to login to provider ${provider.name}:`, error)
              app.picker.close()
            }
          })
        },
        keys: ["tab", "enter"],
        priority: 10,
      },
    },
    items,
    multi: { action: false, render: true },
    render: (item, ctx) => {
      const s = ctx.style
      // const icon = item.enabled ? s.accent(`●`) : s.muted("○")
      let statusText = "not connected"
      const source = item.status?.source
      if (source === "oauth") statusText = "oauth"
      else if (source === "env") statusText = "env"
      else if (source === "store") statusText = "API key"
      else if (source === "no-auth") statusText = "no auth"
      else if (source === "model") statusText = "model API Key"
      else if (source === "provider") statusText = "provider API Key"
      statusText = statusText.padEnd(25)
      const d = item.status?.details
      const envs = [...(item.provider.env ?? [])]
      let env = d && envs.includes(d) ? d : (envs[0] as string | undefined)
      const isActive = d && env === d
      if (env) {
        env = env.padEnd(30)
        env = isActive ? s.syntaxDelimiter("$") + s.syntaxConstant(env) : s.muted(`$${env}`)
      } else env = "".padEnd(31)
      const status = item.enabled ? s.success(`✓ ${statusText}`) : s.muted(`• ${statusText}`)
      return `${s.optionName(item.text.padEnd(33))} ${status} ${env} ${item.desc ? s.muted(item.desc) : ""}`
    },
    title: "Select a provider",
    whichKey: true,
  })
}

export async function login(app: App, provider?: ModelProvider): Promise<void> {
  const auth = await app.ctx.auth()
  provider ??= app.agent.model?.spec.provider
  if (!provider) throw new Error("No model provider configured for the current model")

  const methods = await auth.login(provider)
  if (!methods.length) {
    app.notify(`No login methods available for provider **${provider.name}**.`, {
      level: "warn",
      title: "Login",
    })
    return
  }

  const items = methods.map((m) => ({ method: m, name: m.desc, text: m.desc }))

  const item = items.length === 1 ? items[0] : await app.pick({ active: 0, items })
  if (!item) return

  try {
    const apiKey = await withOAuth(app, (callbacks) => item.method.login(callbacks))
    if (!apiKey) return

    app.notify(`Logged in to **${provider.name}** successfully.`, {
      level: "success",
      title: "Login",
    })
  } catch (error) {
    app.notify(`Failed to login to **${provider.name}**:\n${toError(error)}`, {
      level: "error",
      title: "Login",
    })
  }
}
