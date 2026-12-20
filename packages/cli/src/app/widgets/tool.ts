import type { TaskInfo, Tasks } from "@zaly/agent"
import type { ParamsOf, Tool, ToolCallPart } from "@zaly/ai"
import type { ToolProps, ToolResultSnapshot } from "@zaly/plugin"
import type { Accessor, SignalStore } from "@zaly/tui"
import type { App } from "../app.ts"
import type { BubbleProps } from "./bubble.ts"

import { parseJson, safeParseToolParams } from "@zaly/ai"
import { throttle } from "@zaly/shared/throttle"
import { createStore, effect, memo, onCleanup, untrack, unwrap } from "@zaly/tui"
import { box } from "@zaly/tui/widgets/box"
import { log } from "@zaly/tui/widgets/log"
import { show } from "@zaly/tui/widgets/show"
import { text } from "@zaly/tui/widgets/text"
import { widget } from "@zaly/tui/widgets/widget"
import { bubble } from "./bubble.ts"
import { toolRenderer } from "./tools/registry.ts"

export type ToolViewOpts<T extends Tool = Tool> = {
  call: ToolCallPart<T["name"], ParamsOf<T> | string>
  cwd: string
  result?: ToolResultSnapshot<T>
  params?: ToolViewParams<T>
  liveResult?: ToolResultSnapshot<T>
  /** Keeps the widget live/sticky; replay can hold already-completed calls. */
  pending?: Accessor<boolean>
  /** When true in compact mode, the bubble won't add extra padding */
  join?: boolean
}

export type ToolViewParams<T extends Tool = Tool> = { description?: string } & Partial<ParamsOf<T>>

type ToolViewState<T extends Tool = Tool> = {
  call: ToolCallPart<T["name"], ParamsOf<T> | string>
  result?: ToolResultSnapshot<T>
  liveResult?: ToolResultSnapshot<T>
  task?: TaskInfo
  closed?: boolean
  params: ToolViewParams<T>
}

/** Reactive state shared by a tool preview, its result renderer, and the stream controller. */
export class ToolView<T extends Tool = Tool> {
  #opts: ToolViewOpts<T>
  #state: SignalStore<ToolViewState<T>>
  #args: Accessor<{ desc: string; params: Partial<ParamsOf<T>> }>

  constructor(opts: ToolViewOpts<T>) {
    this.#opts = opts

    this.#state = createStore({
      call: opts.call,
      liveResult: opts.liveResult,
      params: opts.params ?? {},
      result: opts.result,
    })
    this.#args = memo(() => {
      const params = { ...this.#state.params }
      const desc = typeof params.description === "string" ? params.description : ""
      return { desc, params: params as Partial<ParamsOf<T>> }
    })
  }

  get #closed() {
    return this.#state.closed
  }

  get name() {
    return this.#opts.call.name
  }

  get cwd() {
    return this.#opts.cwd
  }

  /** A live task is optional; persisted task ids do not imply reattachment. */
  get task(): TaskInfo | undefined {
    return this.#state.task
  }

  get params(): Partial<ParamsOf<T>> {
    return this.#args().params
  }

  get desc() {
    return this.#args().desc
  }

  get pending() {
    return !this.#closed && (unwrap(this.#opts.pending) ?? false)
  }

  get join() {
    return unwrap(this.#opts.join) ?? false
  }

  get call() {
    return this.#state.call
  }

  set call(value: ToolCallPart<T["name"], ParamsOf<T> | string>) {
    if (this.#closed) return
    if (value.name !== this.name)
      throw new Error(`ToolView: call name mismatch\n- was: ${this.name}\n- now: ${value.name}`)
    this.#state.call = value
  }

  get result(): ToolResultSnapshot<T> | undefined {
    const toolResult = this.#state.result
    const task = this.#state.task
    if (!task || task.status === "pending") return toolResult
    if (task.status === "done") {
      // In-round final results must pass agent:tool-result before reaching the renderer.
      if (toolResult?.partial || (toolResult && task.hasPoll))
        return task.result as ToolResultSnapshot<T>
      return toolResult ?? this.#state.liveResult
    }
    return this.#state.liveResult ?? toolResult
  }

  set result(value: ToolResultSnapshot<T> | undefined) {
    if (!this.#closed) this.#state.result = value
  }

  /** The original model-facing response, separate from the live display snapshot. */
  get toolResult(): ToolResultSnapshot<T> | undefined {
    return this.#state.result
  }

  /** Finalize call/response state and ignore argument repairs; live task observation continues. */
  close(): void {
    if (this.#closed) return
    // Lazy entries can finish before their widget has attached.
    this.#updateParams(this.call.params)
    this.#state.closed = true
  }

  snapshot(): Pick<ToolViewOpts<T>, "call" | "result" | "params" | "liveResult"> {
    this.close()
    return {
      call: this.call,
      liveResult: this.#state.liveResult,
      params: this.params,
      result: this.toolResult,
    }
  }

  #updateParams(args: unknown): void {
    const parsed = safeParseToolParams<Tool<ToolViewParams<T>>>(args)
    if (parsed && !Array.isArray(parsed)) this.#state.params = parsed
  }

  #attachTask(id: string, tasks: Tasks) {
    const ac = new AbortController()
    const receive = (task?: TaskInfo) => {
      this.#state.task = task
      if (task?.status === "running")
        this.#state.liveResult = task.result as ToolResultSnapshot<T> | undefined
    }
    receive(tasks.get(id))
    const watch = ({ task }: { task: TaskInfo }) => {
      if (task.id === id) receive(task)
    }
    tasks.on("task-added", watch, { signal: ac.signal })
    tasks.on("task-update", watch, { signal: ac.signal })
    tasks.on(
      "task-removed",
      ({ task }) => {
        if (task.id === id) receive()
      },
      { signal: ac.signal }
    )
    return () => ac.abort()
  }

  attach(app?: App) {
    const tasks = app?.ctx.$agent?.tasks
    if (tasks)
      effect(() => {
        const id = this.call.taskId
        if (id) return this.#attachTask(id, tasks)
      })

    let abortRepair = false
    onCleanup(() => (abortRepair = true))

    const repair = throttle(() => {
      if (this.#closed || abortRepair) return
      const args = untrack(() => this.call.params)
      if (typeof args !== "string" || args.trim() === "") return

      const parsed = safeParseToolParams<Tool<ToolViewParams<T>>>(args)
      if (parsed && !Array.isArray(parsed)) return (this.#state.params = parsed)

      void parseJson(args).then((result) => {
        if (
          this.#closed ||
          abortRepair ||
          untrack(() => this.call.params) !== args ||
          !result.success
        )
          return
        const value = result.data
        if (value && typeof value === "object" && !Array.isArray(value))
          this.#state.params = value as ToolViewParams<T>
      })
    }, 100)

    effect(() => {
      if (this.#closed) return
      const args = this.call.params
      if (typeof args === "string") {
        untrack(repair)
      } else this.#updateParams(args)
    })
    return this.#props(app)
  }

  #props(app?: App): ToolProps<T> {
    const mode = memo(
      () =>
        (app?.state.mode === "preview" && app.$.ui.collapsedTools.includes(this.name)
          ? "compact"
          : app?.state.mode) ?? "preview"
    )
    // oxlint-disable-next-line typescript/no-this-alias
    const view = this
    return {
      get cwd() {
        return view.cwd
      },
      get desc() {
        return view.desc
      },
      get mode() {
        return mode()
      },
      get name() {
        return view.name
      },
      get params() {
        return view.params
      },
      get pending() {
        return view.pending
      },
      get result() {
        return view.result
      },
    }
  }
}

export const toolCall = widget((view: Readonly<ToolView>, app: App) => {
  const props = view.attach(app)
  const base = toolRenderer(view.name)
  const custom = app.ctx.widgets.get("tool", { kind: view.name })
  const r = {
    bubble: custom?.bubble ?? base.bubble,
    call: custom?.call ?? base.call,
    result: custom?.result ?? base.result,
    showDescription: custom?.showDescription ?? base.showDescription,
  }

  const backgrounded = memo(() => view.toolResult?.partial === true && view.task?.status !== "done")
  const status = memo((): BubbleProps["style"] => {
    if (view.result?.isError) return "error"
    const s = typeof r.bubble === "function" ? r.bubble(props) : r.bubble
    if (s) return s
    if (backgrounded()) return "warn"
    if (view.result === undefined) return "info"
    if (view.result.partial) return "info"
    return "success"
  })
  const isError = memo(() => view.result?.isError ?? false)
  const showResult = memo(() => props.mode !== "compact" && view.result !== undefined && !isError())

  return bubble(
    {
      // Only show the bubble in compact mode if the tool call is joined with the previous one,
      // and global widget mode is compact.
      compact: view.join ? memo(() => app.state.mode === "compact") : undefined,
      pending: memo(() => view.pending),
      style: status,
    },
    box(
      { flexDirection: "column" },
      widget(r.call)(props),
      show(
        {
          children: () => text(({ style }) => style.dim(view.desc)),
          when: memo(() => view.desc && r.showDescription !== false),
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
        { children: () => widget(r.result)(props), when: showResult },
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
