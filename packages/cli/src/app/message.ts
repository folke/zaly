import type { SessionNode } from "@zaly/agent/session"
import type { Message, ToolResultPart } from "@zaly/ai"
import type { StreamMode } from "@zaly/config"
import type { BubbleProp, BubbleStyle } from "@zaly/plugin"
import type { Accessor, Node, Setter } from "@zaly/tui"
import type { Props, WidgetFactory } from "@zaly/tui/widgets/widget"
import type { App } from "./app.ts"

import { uuidv7 } from "@zaly/agent"
import { toParts } from "@zaly/ai"
import { memo, signal } from "@zaly/tui"
import { fragment } from "@zaly/tui/widgets/show"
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
  const ret: MessageWidgets[] = []
  const results = opts.results ?? indexToolResults(messages)

  for (const m of messages) {
    if (m.meta?.visible === false) continue
    m.id ??= uuidv7()
    const cwd = typeof opts.cwd === "function" ? opts.cwd(m) : opts.cwd
    const [pending, setPending] = opts.pending ? signal(true) : []
    const kind = m.kind ?? (m.role === "system" ? "system" : undefined)
    if (m.role === "user" || (kind && app.ctx.widgets.get("message", { kind, role: m.role }))) {
      const [message, setMessage] = signal(m)
      ret.push({
        id: m.id,
        setMessage,
        setPending,
        widgets: [
          () => {
            const current = message()
            const currentKind = current.kind ?? (current.role === "system" ? "system" : undefined)
            const factory = currentKind
              ? app.ctx.widgets.get("message", { kind: currentKind, role: current.role })
              : undefined
            if (factory)
              return customWidget({
                defaultBubbleStyle:
                  current.role === "user" || current.role === "assistant"
                    ? current.role
                    : "default",
                factory,
                pending,
                props: {
                  get message() {
                    return message()
                  },
                  get mode() {
                    return app.getMode("message", currentKind)
                  },
                },
              })()
            if (current.role === "user")
              return userMessage({
                composer: app.composer,
                cwd,
                message: memo(() => {
                  const next = message()
                  return next.role === "user" ? next : current
                }),
                pending,
              })
            return fragment()
          },
        ],
      })
    } else if (m.role === "assistant") {
      const parts = toParts(m.content)
      const widgets = parts
        .map((part) => {
          if (part.type === "text" && part.text !== "") {
            return () => assistantMessage({ content: part.text, cwd, pending })
          } else if (part.type === "reasoning" && part.text !== "") {
            return () => reasoningMessage({ content: part.text, cwd, pending }, app)
          } else if (part.type === "tool-call") {
            return () =>
              toolCall(
                new ToolView({
                  call: part,
                  cwd: cwd ?? process.cwd(),
                  pending,
                  result: results.get(part.id),
                }),
                app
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

function composerMessages(node: SessionNode<"custom" | "state">) {
  if (node.type === "custom" && node.kind === "composer:messages")
    return node.data as { messages?: Message[]; cwd?: string }
}

export function hasSessionNodeWidget(node: SessionNode<"custom" | "state">, app: App): boolean {
  const state = composerMessages(node)
  if (state) return state.messages?.some((message) => message.meta?.visible !== false) ?? false
  return !!sessionNodeWidget(node, app)
}

function sessionNodeWidget(node: SessionNode<"custom" | "state">, app: App) {
  return node.type === "custom"
    ? app.ctx.widgets.get("session:custom", sessionNodeProps(node, app))
    : app.ctx.widgets.get("session:state", sessionNodeProps(node, app))
}

function sessionNodeProps<T extends SessionNode<"custom" | "state">>(node: T, app: App) {
  return {
    kind: node.kind,
    get mode() {
      return app.getMode(`session:${node.type}`, node.kind)
    },
    node,
  }
}

/** Render immutable timeline records; unregistered kinds stay out of the transcript. */
export function sessionNodeWidgets(
  node: SessionNode<"custom" | "state">,
  app: App,
  opts: Pick<MessageWidgetsOpts, "pending"> = {}
): MessageWidgets[] {
  // Handle special messages added by the composer that are user-only
  const state = composerMessages(node)
  if (state) {
    if (!state.messages?.length) return []
    return messageWidgets(state.messages, app, {
      cwd: state.cwd ?? app.config.paths.cwd,
      pending: opts.pending,
    })
  }

  // Check for custom widgets for the node kind, and render them if available. Otherwise, skip the node.
  const [pending, setPending] = opts.pending ? signal(true) : []

  const entry =
    node.type === "custom"
      ? render(node, app.ctx.widgets.get("session:custom", sessionNodeProps(node, app)))
      : render(node, app.ctx.widgets.get("session:state", sessionNodeProps(node, app)))

  function render<N extends SessionNode<"custom" | "state">>(
    record: N,
    factory: StreamFactory<{ readonly node: N; mode: StreamMode }> | undefined
  ) {
    return factory && customWidget({ factory, pending, props: sessionNodeProps(record, app) })
  }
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
        hidden: memo(() => props.mode === "hidden"),
        pending: opts.pending,
        style: memo(() => {
          if (style) return typeof style === "function" ? style(props) : style
          return "default"
        }),
      },
      widget<P>(factory)(props)
    )
}
