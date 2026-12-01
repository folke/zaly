import type { App } from "../src/app/app.ts"

import { expect, test, vi } from "vitest"
import { notifyProjectResources, pickResources } from "../src/app/resources.ts"

function setup(
  opts: { revision?: string; command?: boolean; saved?: Record<string, object> } = {}
) {
  const dir = "/repo/.zaly"
  const updateFilter = vi.fn()
  const notify = vi.fn()
  const pick = vi.fn()
  const reload = vi.fn()
  const pack = {
    all: async (type: string) =>
      new Map(opts.command && type === "commands" ? [[`${dir}/commands/review.md`, false]] : []),
    dir,
    id: dir,
    isPlugin: () => false,
    scope: "project",
    updateFilter,
  }
  const app = {
    $: { ui: { treeHeight: 20 } },
    ctx: {
      config: {
        project: { approved: false, dir, path: `${dir}/config.json`, revision: opts.revision },
        resources: { list: () => [pack] },
        user: { $: { resources: opts.saved } },
      },
    },
    notify,
    pick,
    reload,
  } as unknown as App
  return { app, notify, pick, reload, updateFilter }
}

test.each([{ command: true }, { revision: "hash" }])(
  "reminds users about unreviewed project resources (%j)",
  async (opts) => {
    const { app, notify } = setup(opts)
    await notifyProjectResources(app)
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("`/resources -p`"), {
      level: "info",
    })
  }
)

test("does not remind for an empty project or after saving an empty selection", async () => {
  for (const opts of [{}, { command: true, saved: { "/repo/.zaly": { include: [] } } }]) {
    const { app, notify } = setup(opts)
    await notifyProjectResources(app)
    expect(notify).not.toHaveBeenCalled()
  }
})

test("warns when previously approved project settings change", async () => {
  const { app, notify } = setup({
    revision: "new-hash",
    saved: { "/repo/.zaly": { configHash: "old-hash", include: ["config.json"] } },
  })
  await notifyProjectResources(app)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(notify).toHaveBeenCalledWith(
    expect.stringMatching(/changed and were not loaded.*`\/resources -p`/),
    { level: "warn" }
  )
})

test.each([{ configHash: "hash", include: ["config.json"] }, { include: [] }])(
  "does not warn when the config revision is unchanged or was never approved (%j)",
  async (filter) => {
    const { app, notify } = setup({ revision: "hash", saved: { "/repo/.zaly": filter } })
    await notifyProjectResources(app)
    expect(notify).not.toHaveBeenCalled()
  }
)

test("opening and closing the project picker without changes saves nothing", async () => {
  const { app, notify, pick, reload, updateFilter } = setup({ command: true })
  await pickResources(app, { scope: "project" })
  expect(pick).toHaveBeenCalledTimes(1)
  expect(updateFilter).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
  await notifyProjectResources(app)
  expect(notify).toHaveBeenCalledTimes(1)
})
