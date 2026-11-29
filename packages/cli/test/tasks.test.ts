import { expect, test } from "vitest"
import { formatTasks } from "../src/app/tasks.ts"

test("task table shows queue age or actual runtime in the Duration column", () => {
  const result = { content: "", isError: false }
  const table = formatTasks([
    { desc: "waiting", elapsedMs: 3000, id: "a", status: "pending", type: "bash", waitingFor: "b" },
    {
      desc: "working",
      durationMs: 1000,
      elapsedMs: 4000,
      id: "b",
      status: "running",
      type: "bash",
    },
    {
      desc: "finished",
      durationMs: 1000,
      elapsedMs: 5000,
      id: "c",
      result,
      status: "done",
      type: "bash",
    },
    { desc: "never dispatched", elapsedMs: 6000, id: "d", result, status: "done", type: "bash" },
  ])
  expect(table).toContain("|| Type | Duration | Desc | Id |")
  expect(table).toContain("| :icon-checked: | **bash** | *done* `1s` |")
  expect(table).toContain("| :icon-unchecked: | **bash** | *queued* `3s` |")
  expect(table).toContain("| *queued* `3s` | waiting |")
  expect(table).toContain("| *running* `1s` | working |")
  expect(table).toContain("| *done* `1s` | finished |")
  expect(table).toContain("| *done* | never dispatched |")
})
