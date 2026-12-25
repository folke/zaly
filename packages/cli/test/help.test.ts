import { expect, test } from "vitest"
import { Actions } from "../../tui/src/input/actions.ts"
import { help } from "../src/app/widgets/help.ts"

function catalog() {
  const actions = new Actions()
  actions.register({
    "select.next": { desc: "Next item", keys: ["down", { keys: "j", mode: "normal" }] },
    "select.close": { desc: "Close picker", keys: [{ keys: "esc", mode: ["normal", "none"] }] },
    "app.modal": { desc: "Vim-only shortcut", keys: [{ keys: "x", mode: "visual" }] },
    "app.command": { cmd: "command", desc: "Command without a shortcut" },
    "app.command-key": { cmd: "command-key", keys: [{ keys: "z", mode: "normal" }] },
  })
  return actions
}

test("non-Vim help omits the mode column and filters out modal-only shortcuts", () => {
  const output = help(catalog())
  expect(output).not.toContain("| Mode |")
  expect(output).toContain("`down`")
  expect(output).toContain("`esc`")
  expect(output).not.toContain("`j`")
  expect(output).not.toContain("`x`")
  expect(output).not.toContain("`z`")
  expect(output).not.toContain("Vim-only shortcut")
  expect(output).toContain("`/command`")
  expect(output).toContain("`/command-key`")
})

test("Vim help associates each key group with its mode restrictions", () => {
  const output = help(catalog(), { vim: true })
  expect(output).toContain("| Keys | Mode | Description |")
  expect(output).toContain("| `down` | all | Next item |")
  expect(output).toContain("| `j` | normal |  |")
  expect(output).toContain("| `esc` | normal, default | Close picker |")
  expect(output).toContain("| `x` | visual | Vim-only shortcut |")
  expect(output).toContain("`/command`")
})

test("a group containing only unavailable modal shortcuts is omitted from ordinary help", () => {
  const registry = new Actions()
  registry.register({ "only.modal": { keys: [{ keys: "j", mode: "normal" }] } })
  expect(help(registry)).toBe("# Help")
  expect(help(registry, { vim: true })).toContain("## Only")
})
