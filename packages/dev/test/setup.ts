import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = mkdtempSync(join(tmpdir(), "zaly-test-"))
process.env.ZALY_ROOT = root
process.once("exit", () => rmSync(root, { force: true, recursive: true }))
