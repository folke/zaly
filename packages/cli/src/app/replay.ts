import type { Session, SessionNode } from "@zaly/agent/session"
import type { Message } from "@zaly/ai"
import type { App } from "./app.ts"

import { BUILTIN_STATE } from "@zaly/agent/session"
import { endsCompact, indexToolResults, messageWidgets, sessionNodeWidgets } from "./message.ts"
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

  if (stopped()) return

  const cwd = (message: Message) =>
    session.node(message)?.settings.cwd ?? session.settings.cwd ?? app.config.paths.cwd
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
  const results = indexToolResults(messages)
  const entries = [...replayRecords(records, messages, app.$.ui.reasoning)].map(
    ({ record, message, joinPrevious }) => ({
      create: () =>
        (message
          ? messageWidgets([message], app, { cwd, joinPrevious, results })
          : sessionNodeWidgets(record, app)
        ).flatMap(({ widgets }) => widgets.map((create) => create())),
      key: record.uuid,
    })
  )
  if (opts.header) entries.unshift({ create: () => [header(app)], key: "header" })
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

  const results = indexToolResults(messages)
  const recent = [...replayRecords(records, messages, app.$.ui.reasoning)]
    .flatMap(({ record, message, joinPrevious }) =>
      message
        ? messageWidgets([message], app, { cwd, joinPrevious, pending: true, results })
        : sessionNodeWidgets(record, app, { pending: true })
    )
    .slice(-REPLAY_LIMIT)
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

function* replayRecords(records: SessionNode[], messages: Message[], reasoning: boolean) {
  const byId = new Map(messages.map((message) => [message.id, message]))
  let joinPrevious = false
  // Projected summaries precede the retained tail.
  for (const record of records) {
    if (record.type !== "compact") continue
    const message = byId.get(record.uuid)
    if (message) yield { joinPrevious: false, message, record }
  }
  for (const record of records) {
    if (record.type === "message") {
      const message = byId.get(record.uuid)
      if (!message) continue
      yield { joinPrevious: joinPrevious && !message.kind, message, record }
      joinPrevious = endsCompact(message, joinPrevious, reasoning)
    } else if (record.type === "custom" || record.type === "state") {
      yield { joinPrevious: false, message: undefined, record }
      if (record.type === "custom" || record.kind !== BUILTIN_STATE.settings) joinPrevious = false
    }
  }
}
