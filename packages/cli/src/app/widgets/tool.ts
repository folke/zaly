import type { TaskInfo, Tasks } from "@zaly/agent"
import type {
  MetaOf,
  ParamsOf,
  ResultOf,
  Tool,
  ToolCallPart,
  ToolResult,
  ToolReturn,
} from "@zaly/ai"
import type { Accessor, Reactive, Signal } from "@zaly/tui"
import type { BubbleType } from "./bubble.ts"

import { parseJson, safeParseToolParams } from "@zaly/ai"
import { throttle } from "@zaly/shared/throttle"
import { effect, memo, onCleanup, signal, untrack, unwrap } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { log } from "@zaly/tui/widgets/log"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"
import { bubble } from "./bubble.ts"
import { toolRenderer } from "./tools/registry.ts"

type ToolViewResult<T extends Tool> = ToolResult<ToolReturn<MetaOf<T>>> & {
  result?: ResultOf<T>["result"]
}

export type ToolViewOpts<T extends Tool = Tool> = {
  call: ToolCallPart<T["name"], ParamsOf<T> | string>
  cwd: string
  result?: ToolViewResult<T>
  tasks?: Tasks
  /** Keeps the widget live/sticky; replay can hold already-completed calls. */
  pending?: Accessor<boolean>
  collapsed?: Reactive<boolean>
}

export type ToolViewParams<T extends Tool = Tool> = { description?: string } & Partial<ParamsOf<T>>

/** Reactive state shared by a tool preview, its result renderer, and the stream controller. */
export class ToolView<T extends Tool = Tool> {
  readonly name: T["name"]
  readonly cwd: string
  #call: Signal<ToolCallPart<T["name"], ParamsOf<T> | string>>
  #result: Signal<ToolViewResult<T> | undefined>
  #pending?: Accessor<boolean>
  #collapsed?: Reactive<boolean>
  #closed = signal(false)
  #stopParsing: () => void
  #stopTask: () => void
  #task = signal<TaskInfo | undefined>(undefined)
  #liveResult = signal<ToolViewResult<T> | undefined>(undefined)
  #params: Signal<ToolViewParams<T>> = signal({})
  #args = memo(() => {
    const { description: desc, ...params } = this.#params.get()
    return { desc: typeof desc === "string" ? desc : "", params: params as Partial<ParamsOf<T>> }
  })

  constructor(opts: ToolViewOpts<T>) {
    this.name = opts.call.name
    this.cwd = opts.cwd
    this.#call = signal(opts.call)
    this.#result = signal(opts.result)
    this.#pending = opts.pending
    this.#collapsed = opts.collapsed
    this.#stopTask = effect(() => {
      const id = this.call.taskId
      const tasks = opts.tasks
      if (!id || !tasks) return
      const controller = new AbortController()
      const receive = (task?: TaskInfo) => {
        this.#task.set(task)
        if (task?.status === "running")
          this.#liveResult.set(task.result as ToolViewResult<T> | undefined)
      }
      receive(tasks.get(id))
      const watch = ({ task }: { task: TaskInfo }) => {
        if (task.id === id) receive(task)
      }
      tasks.on("task-added", watch, { signal: controller.signal })
      tasks.on("task-update", watch, { signal: controller.signal })
      tasks.on(
        "task-removed",
        ({ task }) => {
          if (task.id === id) receive()
        },
        { signal: controller.signal }
      )
      return () => controller.abort()
    })

    const repair = throttle(() => {
      if (this.#closed.get()) return
      const args = untrack(() => this.call.params)
      if (typeof args !== "string" || args.trim() === "") return
      const parsed = safeParseToolParams<Tool<ToolViewParams<T>>>(args)
      if (parsed && !Array.isArray(parsed)) {
        this.#params.set(parsed)
        return
      }
      void parseJson(args).then((result) => {
        if (this.#closed.get() || untrack(() => this.call.params) !== args || !result.success)
          return
        const value = result.data
        if (value && typeof value === "object" && !Array.isArray(value))
          this.#params.set(value as ToolViewParams<T>)
      })
    }, 100)

    this.#stopParsing = effect(() => {
      const args = this.call.params
      if (typeof args === "string") {
        untrack(repair)
      } else {
        const parsed = safeParseToolParams<Tool<ToolViewParams<T>>>(args)
        if (parsed && !Array.isArray(parsed)) this.#params.set(parsed)
      }
    })
  }

  /** Finalize call/response state and ignore argument repairs; live task observation continues. */
  close(): void {
    if (this.#closed.get()) return
    this.#closed.set(true)
    this.#stopParsing()
  }

  dispose(): void {
    this.close()
    this.#stopTask()
  }

  /** A live task is optional; persisted task ids do not imply reattachment. */
  get task(): TaskInfo | undefined {
    return this.#task.get()
  }

  get params(): Partial<ParamsOf<T>> {
    return this.#args().params
  }

  get desc() {
    return this.#args().desc
  }

  get collapsed() {
    return unwrap(this.#collapsed) ?? false
  }

  get pending() {
    return !this.#closed.get() && (unwrap(this.#pending) ?? false)
  }

  get call() {
    return this.#call.get()
  }

  set call(value: ToolCallPart<T["name"], ParamsOf<T> | string>) {
    if (this.#closed.get()) return
    if (value.name !== this.name)
      throw new Error(`ToolView: call name mismatch\n- was: ${this.name}\n- now: ${value.name}`)
    this.#call.set(value)
  }

  get result(): ToolViewResult<T> | undefined {
    const response = this.#result.get()
    const task = this.#task.get()
    if (!task || task.status === "pending") return response
    if (task.status === "done") {
      // In-round final results must pass agent:tool-result before reaching the renderer.
      if (response?.partial || (response && task.hasPoll)) return task.result as ToolViewResult<T>
      return response ?? this.#liveResult.get()
    }
    return this.#liveResult.get() ?? response
  }

  set result(value: ToolViewResult<T> | undefined) {
    if (!this.#closed.get()) this.#result.set(value)
  }

  /** The original model-facing response, separate from the live display snapshot. */
  get response(): ToolViewResult<T> | undefined {
    return this.#result.get()
  }
}

export const toolCall = widget((view: Readonly<ToolView>) => {
  onCleanup(() => view.dispose())
  const renderer = toolRenderer(view.name)
  const backgrounded = memo(() => view.response?.partial === true && view.task?.status !== "done")
  const status = memo((): BubbleType => {
    if (view.result?.isError) return "error"
    if (backgrounded()) return "warn"
    if (view.result === undefined) return "info"
    if (view.result.partial) return "info"
    return "success"
  })
  const isError = memo(() => view.result?.isError ?? false)
  const showResult = memo(() => !view.collapsed && view.result !== undefined && !isError())

  return bubble(
    { pending: memo(() => view.pending), style: status },
    box(
      { flexDirection: "column" },
      renderer.call(view),
      show(
        {
          children: () => text(({ style }) => style.dim(view.desc)),
          when: memo(() => view.desc),
        },
        {
          children: () =>
            log({
              content: memo(() => view.result?.error?.message ?? "Unknown error"),
              cwd: view.cwd,
              level: "error",
            }),
          when: isError,
        },
        { children: () => renderer.result(view), when: showResult },
        {
          children: () =>
            log({
              content: "Continuing in the background…",
              cwd: view.cwd,
              level: "info",
              style: "badge",
              textColor: "muted",
            }),
          when: backgrounded,
        }
      )
    )
  )
})
