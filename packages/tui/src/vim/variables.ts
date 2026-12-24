export type VimVariables = Record<string | symbol, unknown>

/** Plugin bags deliberately contain no editor-owned fields. */
export function scopedVariables(
  scopes: WeakMap<object, VimVariables>,
  owner: object
): VimVariables {
  let value = scopes.get(owner)
  if (!value) {
    value = Object.create(null) as VimVariables
    scopes.set(owner, value)
  }
  return value
}
