import type { Session } from "@zaly/agent/session"
import type { App } from "./app.ts"
import type { MessageWidgets } from "./message.ts"

import { messageWidgets, sessionNodeWidgets } from "./message.ts"
import { header } from "./widgets/header.ts"

const REPLAY_LIMIT = 200
const STICKY_TAIL = 20

/** Replay the conversation history for the current session, up to a certain limit. */
export async function replay(opts: { app: App; session?: Session; header?: boolean }) {
  const { app } = opts
  const { renderer } = app
  const stopped = () => !renderer.running
  if (stopped()) return

  const session = opts.session ?? (await app.ctx.session())
  if (stopped()) return

  const history = await session.nodes({ timeline: true })
  const records = history.toReversed()
  const messages = session.messages.filter((m) => m.meta?.visible !== false).slice(-REPLAY_LIMIT)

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

  // Render the welcome message after all async work is done, so that it
  // doesn't briefly appear and then get replaced by the replayed messages
  if (opts.header) renderer.stream.append(() => header(app))

  // Match tool calls to results before splitting; the boundary can fall between them.
  const rendered = new Map(
    (messages.length
      ? messageWidgets(messages, app, {
          cwd: (message) =>
            directories.get(message.id) ?? session.settings.cwd ?? app.config.paths.cwd,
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

  // Give the renderer some time to flush initial render
  await new Promise((resolve) => setImmediate(resolve))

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

  // Wait till all rendering is idle
  await renderer.stream.waitIdle()
}
