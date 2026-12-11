import type { Type as TypeBuilder } from "typebox"

import { createRequire } from "node:module"

type Builder = typeof TypeBuilder

const require = createRequire(import.meta.url)
let type: Builder | undefined

/** Load TypeBox synchronously on the first builder access. */
export const Type: Builder = new Proxy({} as Builder, {
  get(_target, key) {
    type ??= (require("typebox") as { Type: Builder }).Type
    return Reflect.get(type, key)
  },
})
