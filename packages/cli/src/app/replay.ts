import type { Session, SessionNode } from "@zaly/agent/session"
import type { Message } from "@zaly/ai"
import type { Node } from "@zaly/tui"
import type { App } from "./app.ts"
import type { MessageWidgets } from "./message.ts"

import { indexToolResults, messageWidgets, sessionNodeWidgets } from "./message.ts"
import { header } from "./widgets/header.ts"

const REPLAY_LIMIT = 200
const STICKY_TAIL = 20

type ReplayOptions = {
  app: App
  session?: Session
  header?: boolean
  onTail?: () => void
}

/** Replay the current session using the active terminal mode. */
export async function replay(opts: ReplayOptions): Promise<void> {
  const { app } = opts
  const { renderer } = app
  const stopped = () => !renderer.running
  if (stopped()) return

  const session = opts.session ?? (await app.ctx.session())
  if (stopped()) return

  const fullscreen = renderer.terminal.altScreen
  const limit = fullscreen ? Number.POSITIVE_INFINITY : REPLAY_LIMIT
  const history = await session.nodes({ timeline: true })
  const records = history.toReversed()
  const messages = session.messages.filter((m) => m.meta?.visible !== false).slice(-limit)

  // A resumed session may contain messages from several working directories.
  const directories = new Map(
    await Promise.all(
      messages.map(async (message) => {
        const node = message.id ? await session.node(message.id) : undefined
        return [message.id, node?.settings.cwd] as const
      })
    )
  )

  if (stopped()) return

  const cwd = (message: Message) =>
    directories.get(message.id) ?? session.settings.cwd ?? app.config.paths.cwd
  const render = fullscreen ? replayFullscreen : replayScrollback
  await render(opts, records, messages, cwd)
}

async function replayFullscreen(
  opts: ReplayOptions,
  records: SessionNode[],
  messages: Message[],
  cwd: (message: Message) => string
): Promise<void> {
  const { app } = opts
  const { renderer } = app
  const byId = new Map(messages.map((message) => [message.id, message]))
  const results = indexToolResults(messages)
  const entries: { key: string; create: () => Node | Node[] }[] = []
  if (opts.header) entries.push({ create: () => header(app), key: "header" })
  const addMessage = (key: string) => {
    const message = byId.get(key)
    if (message)
      entries.push({
        create: () =>
          messageWidgets([message], app, { cwd, results }).flatMap(({ widgets }) =>
            widgets.map((create) => create())
          ),
        key,
      })
  }
  // Projected summaries precede the retained tail.
  for (const record of records) if (record.type === "compact") addMessage(record.uuid)
  for (const record of records) {
    if (record.type === "message") addMessage(record.uuid)
    else if (record.type === "custom" || record.type === "state")
      entries.push({
        create: () =>
          sessionNodeWidgets(record, app).flatMap(({ widgets }) =>
            widgets.map((create) => create())
          ),
        key: record.uuid,
      })
  }
  if (!entries.length) return
  renderer.stream.prependDeferred(entries)
  await renderer.render()
  opts.onTail?.()
}

async function replayScrollback(
  opts: ReplayOptions,
  records: SessionNode[],
  messages: Message[],
  cwd: (message: Message) => string
): Promise<void> {
  const { app } = opts
  const { renderer } = app
  const stopped = () => !renderer.running
  // Render the welcome message after all async work is done, so that it
  // doesn't briefly appear and then get replaced by the replayed messages
  if (opts.header) renderer.stream.append(() => header(app))

  // Match tool calls to results before splitting; the boundary can fall between them.
  const rendered = new Map(
    (messages.length
      ? messageWidgets(messages, app, {
          cwd,
          pending: true,
        })
      : []
    ).map((entry) => [entry.id, entry])
  )
  // Projected summaries precede the retained tail, unlike the physical compact record.
  const entries: MessageWidgets[] = records.flatMap((node) => {
    const entry = node.type === "compact" ? rendered.get(node.uuid) : undefined
    return entry ? [entry] : []
  })
  for (const node of records) {
    if (node.type === "custom" || node.type === "state") {
      const sw = sessionNodeWidgets(node, app, { pending: true })
      if (sw.length) entries.push(...sw)
    } else if (node.type === "message") {
      const entry = rendered.get(node.uuid)
      if (entry) entries.push(entry)
    }
  }

  const recent = entries.slice(-REPLAY_LIMIT)
  if (!recent.length) return
  const tail = recent.slice(-STICKY_TAIL)
  const tailWidgets = tail.flatMap(({ widgets }) => widgets)
  const nodes = recent.slice(0, -STICKY_TAIL).flatMap(({ widgets, setPending }) => {
    setPending?.(false)
    return widgets
  })

  // Render the tail first with sticky:true, so that the end state is visible immediately
  for (const node of tailWidgets) renderer.stream.append(node)

  // Wait for initial tail render
  await renderer.render()
  opts.onTail?.() // signal caller that the tail is rendered

  // Now stream all the other nodes and yield to the event loop between each append,
  // so that the UI doesn't block
  for (const node of nodes) {
    if (stopped()) return
    renderer.stream.append(node)
    // oxlint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setImmediate(resolve))
  }

  if (stopped()) return

  // Wait for render so that pending states are still at the bottom
  await renderer.render()

  // Flush pending nodes in the stream
  for (const { setPending } of tail) setPending?.(false)

  // Wait for final render so that pending states update in the UI
  await renderer.render()
}
