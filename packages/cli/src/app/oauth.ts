import type { OAuthCallbacks } from "@zaly/ai"
import type { Accessor } from "@zaly/tui"
import type { App } from "./app.ts"

import { openBrowser } from "@zaly/shared/process"
import { memo, signal } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { divider } from "@zaly/tui/widgets/divider"
import { input } from "@zaly/tui/widgets/input"
import { markdown } from "@zaly/tui/widgets/markdown"
import { overlay } from "@zaly/tui/widgets/overlay"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"

type AuthProps = {
  cwd?: string
  details: Accessor<string>
  prompt: Accessor<string | undefined>
  onSubmit?: (value?: string) => void
}

function authOverlay(props: AuthProps) {
  const ret = overlay(
    {
      border: "rounded",
      borderTitle: "esc",
      borderTitleAlign: "right",
      borderTitleStyle: "accent",
      horizontalAnchor: "center",
      maxWidth: "80%",
      style: "overlay",
      verticalAnchor: "center",
      visible: memo(() => props.prompt() !== undefined || props.details() !== ""),
      width: 80,
      x: 0.5,
      y: 0.5,
    },
    box({ padding: [0, 1] }, markdown(props.details, { cwd: props.cwd })),
    show({
      children: () => [
        divider(),
        box(
          { flexDirection: "row", gap: 1, style: "ui" },
          text(({ style }) => style.primary("❯"), { width: 1 }),
          input({ placeholder: props.prompt })
            .focus()
            .on("submit", (ev) => props.onSubmit?.(ev.value))
        ),
      ],
      when: memo(() => props.prompt() !== undefined),
    })
  ).focus()
  return ret
}

export async function withOAuth<T>(
  app: App,
  login: (callbacks: OAuthCallbacks) => Promise<T>
): Promise<T> {
  const [details, setDetails] = signal("")
  const [prompt, setPrompt] = signal<string | undefined>(undefined)

  const ac = new AbortController()
  let submit: PromiseWithResolvers<string | undefined> | undefined

  const node = app.renderer.overlay.add(() =>
    authOverlay({
      details,
      onSubmit: (value) => submit?.resolve(value),
      prompt,
    })
  )
  node.on("unmount", () => {
    submit?.resolve(undefined)
    ac.abort()
  })

  app.picker.suspend()

  try {
    return await app.withLoading(() =>
      login({
        browse: (url) => {
          void openBrowser(url).then(async (ok) => {
            if (ok)
              return app.notify(`Opened URL in your browser:\n${url}`, {
                level: "info",
                title: "Login",
              })
            const { clipboard } = await import("@zaly/tui/clipboard")
            try {
              await clipboard.write(url)
              app.notify(`Copied URL to clipboard:\n${url}`, { level: "info", title: "Login" })
            } catch {}
          })
        },
        notify: (opts) => {
          setDetails(`# ${opts.title}\n\n${opts.details ?? ""}`)
        },
        prompt: (msg) => {
          setPrompt(msg)
          submit = Promise.withResolvers<string | undefined>()
          return submit.promise
        },
        signal: ac.signal,
      })
    )
  } finally {
    app.renderer.overlay.close(node)
    app.picker.resume()
    submit?.resolve(undefined)
  }
}
