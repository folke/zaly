import type { SessionNode } from "@zaly/agent/session"
import type { Message, ToolResultPart } from "@zaly/ai"
import type { BubbleProp, BubbleStyle, WidgetMode } from "@zaly/plugin"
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
  joinPrevious?: boolean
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

/** Classify the last displayed block without resolving any widget factories. */
export function endsCompact(message: Message, previous: boolean, reasoning: boolean): boolean {
  if (message.meta?.visible === false) return previous
  // Background task notifications and internal markers don't add transcript blocks.
  if (
    message.role === "system" &&
    message.kind === "task" &&
    Array.isArray(message.content) &&
    message.content.some((part) => part.type === "meta" && part.tag === "task")
  )
    return previous
  if (
    message.role === "system" &&
    !message.kind &&
    Array.isArray(message.content) &&
    message.content.length === 1 &&
    message.content[0].type === "meta" &&
    (message.content[0].tag === "context-pressure" || message.content[0].tag === "heartbeat")
  )
    return previous
  // A custom renderer may replace the whole message. Conservatively start a new run.
  if (message.kind || message.role === "user" || message.role === "system") return false
  if (message.role !== "assistant") return previous
  for (const part of toParts(message.content)) {
    if (part.type === "text" && part.text !== "") previous = false
    else if (
      part.type === "tool-call" ||
      (part.type === "reasoning" && part.text !== "" && reasoning)
    )
      previous = true
  }
  return previous
}

export function messageWidgets(
  messages: readonly Message[],
  app: App,
  opts: MessageWidgetsOpts = {}
): MessageWidgets[] {
  const reasoning = app.$.ui.reasoning
  let joinPrevious = opts.joinPrevious ?? false
  const ret: MessageWidgets[] = []
  const results = opts.results ?? indexToolResults(messages)
  const collapsedTools = new Set(app.$.ui.collapsedTools)

  for (const m of messages) {
    if (m.meta?.visible === false) continue
    m.id ??= uuidv7()
    const cwd = typeof opts.cwd === "function" ? opts.cwd(m) : opts.cwd
    const [pending, setPending] = opts.pending ? signal(true) : []
    const kind = m.kind ?? (m.role === "system" ? "system" : undefined)
    if (m.role === "user" || (kind && app.ctx.widgets.get("message", { kind, role: m.role }))) {
      joinPrevious = false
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
                    return app.state.mode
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
      if (kind) joinPrevious = false
      const widgets = parts
        .map((part) => {
          if (part.type === "text" && part.text !== "") {
            joinPrevious = false
            return () => assistantMessage({ content: part.text, cwd, pending })
          } else if (part.type === "reasoning" && part.text !== "" && reasoning) {
            const join = joinPrevious
            joinPrevious = true
            return () =>
              reasoningMessage({
                content: part.text,
                cwd,
                join,
                mode: memo(() => app.state.mode),
                pending,
              })
          } else if (part.type === "tool-call") {
            const join = joinPrevious
            joinPrevious = true
            return () =>
              toolCall(
                new ToolView({
                  call: part,
                  cwd: cwd ?? process.cwd(),
                  join,
                  mode: memo(() =>
                    app.state.mode === "preview" && collapsedTools.has(part.name)
                      ? "compact"
                      : app.state.mode
                  ),
                  pending,
                  result: results.get(part.id),
                }),
                app.ctx.widgets
              )
          }
        })
        .filter((w) => w !== undefined)
      if (kind) joinPrevious = false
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
      return app.state.mode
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
    factory: StreamFactory<{ readonly node: N; mode: WidgetMode }> | undefined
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
        pending: opts.pending,
        style: memo(() => {
          if (style) return typeof style === "function" ? style(props) : style
          return "default"
        }),
      },
      widget<P>(factory)(props)
    )
}
