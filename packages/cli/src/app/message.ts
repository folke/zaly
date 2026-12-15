import type { SessionNode } from "@zaly/agent/session"
import type { Message, ToolResultPart } from "@zaly/ai"
import type { BubbleProp, BubbleStyle } from "@zaly/plugin"
import type { Accessor, Node, Setter } from "@zaly/tui"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"
import type { App } from "./app.ts"

import { uuidv7 } from "@zaly/agent"
import { toParts } from "@zaly/ai"
import { memo, signal } from "@zaly/tui"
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
  results?: ReadonlyMap<string, ToolResultPart>
}

export function indexToolResults(
  messages: readonly Message[]
): ReadonlyMap<string, ToolResultPart> {
  // Pre-index tool results by call id. Single pass — tool messages
  // always follow their assistant in the conversation, but the index
  // decouples us from that ordering assumption.
  const results = new Map<string, ToolResultPart>()
  for (const m of messages) {
    if (m.role !== "tool" || m.meta?.visible === false) continue
    for (const part of m.content) results.set(part.id, part)
  }

  return results
}

export function messageWidgets(
  messages: readonly Message[],
  app: App,
  opts: MessageWidgetsOpts = {}
): MessageWidgets[] {
  const reasoning = app.$.ui.reasoning
  const collapsed = new Set(app.$.ui.collapsedTools)
  const ret: MessageWidgets[] = []
  const results = opts.results ?? indexToolResults(messages)

  for (const m of messages) {
    if (m.meta?.visible === false) continue
    m.id ??= uuidv7()
    const cwd = typeof opts.cwd === "function" ? opts.cwd(m) : opts.cwd
    const [pending, setPending] = opts.pending ? signal(true) : []
    const kind = m.kind ?? (m.role === "system" ? "system" : undefined)
    const custom = kind ? app.ctx.widgets.get("message", { kind, role: m.role }) : undefined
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
          customWidget({
            defaultBubbleStyle: ["assistant", "user"].includes(m.role)
              ? (m.role as BubbleStyle)
              : "default",
            factory: custom,
            pending,
            props,
          }),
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
                }),
                app.ctx.widgets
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
): MessageWidgets[] {
  // Handle special messages added by the composer that are user-only
  if (node.type === "custom" && node.kind === "composer:messages") {
    const state = node.data as { messages?: Message[]; cwd?: string }
    if (!state.messages?.length) return []
    return messageWidgets(state.messages, app, {
      cwd: state.cwd ?? app.config.paths.cwd,
      pending: opts.pending,
    })
  }

  // Check for custom widgets for the node kind, and render them if available. Otherwise, skip the node.
  const [pending, setPending] = opts.pending ? signal(true) : []
  const render = <N extends SessionNode<"custom" | "state">>(
    record: N,
    factory: StreamFactory<{ readonly node: N }> | undefined
  ) => factory && customWidget({ factory, pending, props: { node: record } })
  const entry =
    node.type === "custom"
      ? render(node, app.ctx.widgets.get("session:custom", { kind: node.kind, node }))
      : render(node, app.ctx.widgets.get("session:state", { kind: node.kind, node }))
  if (!entry) return []
  return [{ id: node.uuid, setPending, widgets: [entry] }]
}

type StreamFactory<P extends Props> = WidgetFactory<P> & { bubble?: BubbleProp<P> }

function customWidget<P extends Props>(opts: {
  factory: StreamFactory<P>
  props: P
  pending?: Accessor<boolean>
  defaultBubbleStyle?: BubbleStyle
}) {
  const { factory, props } = opts
  const style = factory.bubble ?? opts.defaultBubbleStyle
  return () =>
    bubble(
      {
        pending: opts.pending,
        style: memo(() => {
          if (style) return typeof style === "function" ? style(props) : style
          return "default"
        }),
      },
      widget<P>(factory)(props)
    )
}
