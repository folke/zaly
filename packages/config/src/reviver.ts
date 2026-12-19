import type { Config } from "./types.ts"

import { resolveEnv } from "@zaly/shared/secrets"

export type ReviverType = "env"
export type ReviverIssue = { type: ReviverType; path: string; value: string; msg: string }

// Consumers resolve these expressions once, when they need the values.
const excluded = new Set(["editor", "search.apiKey", "mcp.*.headers", "mcp.*.env"])

function isExcluded(path: string[]) {
  return [...excluded].some((pattern) => {
    const parts = pattern.split(".")
    return (
      parts.length <= path.length &&
      parts.every((part, index) => part === "*" || part === path[index])
    )
  })
}

function transform(
  value: unknown,
  path: string[] = [],
  display = "settings",
  issues?: ReviverIssue[]
): unknown {
  if (isExcluded(path)) return value
  if (typeof value === "string")
    return resolveEnv(value, {
      onMissing: (_name, reference) =>
        issues?.push({
          msg: `env var \`${reference}\` is not set`,
          path: display,
          type: "env",
          value: reference,
        }),
      strict: false,
    })
  if (Array.isArray(value))
    return value.map((child, index) =>
      transform(child, [...path, String(index)], `${display}[${index}]`, issues)
    )
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        transform(child, [...path, key], `${display}.${key}`, issues),
      ])
    )
  return value
}

/** JSON.parse invokes this bottom-up; transform only the root so full paths are known. */
export function settingsReviver(key: string, value: unknown) {
  return key === "" ? transform(value) : value
}

export function settingsReviverIssues(settings: Config) {
  const issues: ReviverIssue[] = []
  transform(settings, [], "settings", issues)
  return issues
}
