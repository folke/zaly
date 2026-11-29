import type { SearchBackend } from "./types.ts"

import { createRegistry } from "@zaly/shared/registry"
import { braveSearchBackend } from "./brave.ts"

export const searchRegistry = createRegistry<() => SearchBackend>("search backend").from({
  brave: () => braveSearchBackend,
})
