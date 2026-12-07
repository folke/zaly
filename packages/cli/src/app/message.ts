import type { SessionNode } from "@zaly/agent/session"
import type { Message, ToolResultPart } from "@zaly/ai"
import type { BubbleStyle } from "@zaly/plugin"
import type { Accessor, Node, Setter } from "@zaly/tui"
import type { App } from "./app.ts"

import { uuidv7 } from "@zaly/agent"
import { toParts } from "@zaly/ai"
import { effect, memo, signal } from "@zaly/tui"
import { widget } from "@zaly/tui/widgets/widget"
import { assistantMessage } from "./widgets/assistant.ts"
import { bubble } from "./widgets/bubble.ts"
import { reasoningMessage } from "./widgets/reasoning.ts"
import { toolCall, ToolView } from "./widgets/tool.ts"
import { userMessage } from "./widgets/user.ts"

export type MessageWidgets = {
  id: string
  widgets: (() => Node)[]
  setPending?: Setter<boolean>
  setMessage?: (message: Message) => void
}

export type MessageWidgetsOpts = {
  cwd?: string | ((message: Message) => string | undefined)
  pending?: boolean
}

function bubbleStyle<P>(props: P, style?: BubbleStyle | ((props: P) => BubbleStyle | undefined)) {
  return memo(() => {
    if (style) return typeof style === "function" ? style(props) : style
    return "default"
  })
}

export function messageWidgets(
  messages: readonly Message[],
  app: App,
  opts: MessageWidgetsOpts = {}
): MessageWidgets[] {
  const reasoning = app.$.ui.reasoning
  const collapsed = new Set(app.$.ui.collapsedTools)
  const ret: MessageWidgets[] = []
  // Pre-index tool results by call id. Single pass — tool messages
  // always follow their assistant in the conversation, but the index
  // decouples us from that ordering assumption.
  const results = new Map<string, ToolResultPart>()
  for (const m of messages) {
    if (m.role !== "tool" || m.meta?.visible === false) continue
    for (const part of m.content) results.set(part.id, part)
  }

  for (const m of messages) {
    if (m.meta?.visible === false) continue
    m.id ??= uuidv7()
    const cwd = typeof opts.cwd === "function" ? opts.cwd(m) : opts.cwd
    const [pending, setPending] = opts.pending ? signal(true) : []
    const custom = m.kind ? app.widgets.get("message", m.kind) : undefined
    if (custom) {
      const [message, setMessage] = signal(m)
      const props = {
        get message() {
          return message()
        },
      }
      ret.push({
        id: m.id,
        setMessage,
        setPending,
        widgets: [
          () =>
            bubble(
              {
                pending,
                style: bubbleStyle(
                  props,
                  custom.bubble ??
                    (["assistant", "user"].includes(m.role) ? (m.role as BubbleStyle) : "default")
                ),
              },
              widget(custom)(props)
            ),
        ],
      })
    } else if (m.role === "user") {
      const [message, setMessage] = signal<Message<"user">>(m)
      ret.push({
        id: m.id,
        setMessage: (next) => {
          if (next.role === "user") setMessage(next)
        },
        setPending,
        widgets: [
          () =>
            userMessage({
              composer: app.composer,
              cwd,
              message,
              pending,
            }),
        ],
      })
    } else if (m.role === "assistant") {
      const widgets = toParts(m.content)
        .map((part) => {
          if (part.type === "text" && part.text !== "")
            return () => assistantMessage({ content: part.text, cwd, pending })
          else if (part.type === "reasoning" && part.text !== "" && reasoning)
            return () => reasoningMessage({ content: part.text, cwd, pending })
          else if (part.type === "tool-call") {
            return () =>
              toolCall(
                new ToolView({
                  call: part,
                  collapsed: collapsed.has(part.name),
                  cwd: cwd ?? process.cwd(),
                  pending,
                  result: results.get(part.id),
                })
              )
          }
        })
        .filter((w) => w !== undefined)
      if (widgets.length > 0)
        ret.push({
          id: m.id,
          setPending,
          widgets,
        })
    }
  }
  return ret
}

/** Render immutable timeline records; unregistered kinds stay out of the transcript. */
export function sessionNodeWidgets(
  node: SessionNode<"custom" | "state">,
  app: App,
  opts: Pick<MessageWidgetsOpts, "pending"> = {}
): MessageWidgets | undefined {
  let create: (() => Node) | undefined
  if (node.type === "custom") {
    const custom = app.widgets.get("session:custom", node.kind)
    if (custom) create = () => widget(custom)({ sessionNode: node })
  } else {
    const custom = app.widgets.get("session:state", node.kind)
    if (custom) create = () => widget(custom)({ sessionNode: node })
  }
  if (!create) return
  const [pending, setPending] = opts.pending ? signal(true) : []
  const make = create
  return {
    id: node.uuid,
    setPending,
    widgets: [() => recordWidget(make, pending)],
  }
}

// Sticky state belongs to the host, including when a plugin returns a bare Text node.
const recordWidget = widget((create: () => Node, pending?: Accessor<boolean>) => {
  const node = create()
  if (pending)
    effect(() => {
      node.state.sticky = pending()
    })
  return bubble({ pending, style: "user" }, node)
})
