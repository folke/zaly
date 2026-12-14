import { createDefu } from "defu"

/** Compare two semantic versions, including prerelease precedence. */
export async function compareVersions(a: string, b: string): Promise<number> {
  const { compare } = await import("semver")
  return compare(a, b)
}

/** Works like `defu` but replaces arrays instead of merging them. */
export const merge = createDefu((obj, key, value) => {
  if (Array.isArray(obj[key]) && Array.isArray(value)) {
    obj[key] = value
    return true
  }
})
