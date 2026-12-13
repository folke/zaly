import type { PluginApi } from "@zaly/plugin"

import { stringifyContent, Type } from "@zaly/ai"
import { memo, signal } from "@zaly/tui"
import { markdown } from "@zaly/tui/widgets/markdown"
import { isDeepStrictEqual } from "node:util"

type Todo = { id: number; text: string; done: boolean }
type TodoState = { todos: Todo[] }

const KIND = "todo:list"
const EMPTY = "No todos yet. Ask the agent to add some!"

function checklist(todos: Todo[]): string {
  return todos.map(({ id, text, done }) => `- [${done ? "x" : " "}] #${id}: ${text}`).join("\n")
}

export default function TodoPlugin(api: PluginApi) {
  const [todos, setTodos] = signal<Todo[]>([])
  api.events.on("session:ready", () => setTodos(api.session.getState<TodoState>(KIND)?.todos ?? []))

  const update = async (value: (prev: Todo[]) => Todo[]) => {
    const prev = api.session.getState<TodoState>(KIND)?.todos ?? []
    const next = value(prev)
    if (!isDeepStrictEqual(prev, next)) await api.session.setState(KIND, { todos: next })
    setTodos(next)
    return next
  }

  async function add(text: string) {
    const label = text.trim().replace(/\s*\r?\n\s*/g, " ")
    const next = await update((prev) => {
      const nextId = prev.length ? Math.max(...prev.map((t) => t.id)) + 1 : 1
      return [...prev, { done: false, id: nextId, text: label }]
    })
    return next.at(-1)!
  }

  api.ui.registerWidget({
    kind: "todos",
    render: (_, ctx) => {
      const s = todos()
      const done = s.filter((t) => t.done).length
      return ctx.style[done === s.length ? "success" : "warn"](`✓ ${done}/${s.length}`)
    },
    type: "footer",
    visible: () => todos().length > 0,
  })

  // // Shows the todo list above the prompt when there are todos.
  // api.ui.registerWidget({
  //   kind: "ui:above",
  //   type: "ui",
  //   widget: () =>
  //     show({
  //       children: () =>
  //         box(
  //           { padding: [0, 1], style: "ui" },
  //           divider(),
  //           markdown(
  //             memo(() => checklist(todos())),
  //             { style: "ui" }
  //           )
  //         ),
  //       when: () => todos().length > 0,
  //     }),
  // })

  api.tools.register(
    // oxlint-disable-next-line sort-keys -- tool definition before implementation
    {
      name: "todo",
      desc: "Manage this branch's todo list: list, add (text), toggle (id), or clear.",
      params: () =>
        Type.Object({
          op: Type.Union([
            Type.Object({ action: Type.Literal("list") }),
            Type.Object({
              action: Type.Literal("add"),
              text: Type.String({ description: "Todo text", pattern: String.raw`\S` }),
            }),
            Type.Object({
              action: Type.Literal("toggle"),
              id: Type.Integer({ description: "Todo ID", minimum: 1 }),
            }),
            Type.Object({ action: Type.Literal("clear") }),
          ]),
        }),
      async call({ op }) {
        if (op.action === "list") return checklist(todos()) || "No todos"

        if (op.action === "add") {
          const added = await add(op.text)
          return `Added todo #${added.id}: ${added.text}`
        }

        if (op.action === "toggle") {
          const { id } = op
          const todo = todos().find((item) => item.id === id)
          if (!todo) throw new Error(`Todo #${id} not found.`)
          const done = !todo.done
          await update((prev) => prev.map((item) => (item.id === id ? { ...item, done } : item)))
          return `Todo #${id} ${done ? "completed" : "reopened"}.`
        }

        const count = todos().length
        await update(() => [])
        return `Cleared ${count} todos.`
      },
    },
    {
      result: (props) => markdown(memo(() => stringifyContent(props.result?.content ?? ""))),
    }
  )

  api.ui.registerAction({
    args: {
      add: {
        desc: "Add a new todo",
        short: "a",
        type: "string",
      },
      clear: {
        desc: "Clear all todos",
        short: "c",
        type: "boolean",
      },
    },
    cmd: "todos",
    desc: "Show and toggle todos on the current branch",
    fn: async ({ args }) => {
      if (args?.clear) {
        const current = todos()
        if (!current.length) return api.ui.notify("No todos to clear.", { level: "warn" })
        const ok = await api.ui.confirm({
          no: "Cancel",
          prompt: `Are you sure you want to clear all ${current.length} todos?`,
          yes: "Clear",
        })
        if (!ok) return api.ui.notify("Aborted clearing todos.", { level: "warn" })
        if (!isDeepStrictEqual(current, todos()))
          return api.ui.notify("Todos changed, aborting clear.", { level: "warn" })
        await update(() => [])
        api.agent.notify("todos", { todos: [], updatedBy: "user" })
        return api.ui.notify(`Cleared ${current.length} todos.`)
      }

      if (args?.add) {
        const added = await add(args.add)
        api.agent.notify("todos", { todos: todos(), updatedBy: "user" })
        return api.ui.notify(`Added todo #${added.id}: ${added.text}`)
      }

      if (!todos().length) return api.ui.notify(EMPTY)
      const items = todos().map((t) => ({ enabled: t.done, id: t.id, text: t.text }))
      const current = new Map(items.map((i) => [i.id, i.enabled]))

      await api.ui.pick({ items, multi: true, title: "Todos" })
      const updates = new Map(
        items.filter((t) => current.get(t.id) !== t.enabled).map((t) => [t.id, t.enabled])
      )
      if (!updates.size) return

      await update((prev) =>
        prev.map((t) => (updates.has(t.id) ? { ...t, done: updates.get(t.id)! } : t))
      )

      api.agent.notify("todos", { todos: todos(), updatedBy: "user" })
    },
    id: "todos:toggle",
  })
}
