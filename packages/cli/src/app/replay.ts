import type { Session, SessionNode } from "@zaly/agent/session"
import type { Message } from "@zaly/ai"
import type { App } from "./app.ts"

import { BUILTIN_STATE } from "@zaly/agent/session"
import { endsCompact, indexToolResults, messageWidgets, sessionNodeWidgets } from "./message.ts"
import { header } from "./widgets/header.ts"

const REPLAY_LIMIT = 200
type ReplayOptions = {
  app: App
  session?: Session
  header?: boolean
}

/** Register replay history and paint the first viewport. */
export async function replay({ app, session, header: showHeader }: ReplayOptions): Promise<void> {
  const { renderer } = app
  const stopped = () => !renderer.running
  if (stopped()) return
  session ??= await app.ctx.session()
  const history = await session.nodes({ timeline: true })
  if (stopped()) return
  const records = history.toReversed()

  const messages = session.messages.filter((m) => m.meta?.visible !== false)
  const results = indexToolResults(messages)
  const cwd = (message: Message) =>
    session.node(message)?.settings.cwd ?? session.settings.cwd ?? app.config.paths.cwd
  const timeline = [...replayRecords(records, messages, app.$.ui.reasoning)]
  const nativeStart = renderer.terminal.altScreen ? timeline.length : timeline.length - REPLAY_LIMIT
  if (showHeader) renderer.stream.append(() => header(app), { scrollback: false })
  for (const [index, { record, message, joinPrevious }] of timeline.entries()) {
    renderer.stream.append(
      () =>
        (message
          ? messageWidgets([message], app, { cwd, joinPrevious, results })
          : sessionNodeWidgets(record, app)
        ).flatMap(({ widgets }) => widgets.map((create) => create())),
      { revive: true, scrollback: index >= nativeStart }
    )
  }
  if (showHeader || timeline.length) await renderer.render()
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
