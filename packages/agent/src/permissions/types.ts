export type Verdict = "allow" | "deny" | "ask"

export type Rule<T extends string = string> = {
  scope: T
  pattern: string
  policy: Verdict
}

/** A handler-proposed action the user can promote (the matching pattern
 *  / containing path that *would* have allowed the input). The handler
 *  describes "what would have matched"; the UI picks the polarity
 *  ("allow once", "allow always", "deny always") and writes the rule
 *  back through the appropriate manager API.
 *
 *  - `kind: "rule"` → suggests adding a `Rule<scope>` with this pattern.
 *  - `kind: "workspace"` → suggests adding a workspace directory; only
 *     handlers operating over paths emit this.
 */
export type Suggestion =
  | { kind: "rule"; scope: string; pattern: string; description?: string }
  | { kind: "workspace"; path: string; description?: string }

export type CheckResult =
  | { verdict: "allow" }
  | {
      verdict: "deny"
      reason: string
      /** Optional hints for the prompt UI. Each suggestion describes a
       *  pattern/path that would have matched the input; the UI offers
       *  polarity buttons ("allow once" / "allow always" / "deny always")
       *  and applies the user's choice via the manager. */
      suggestions?: Suggestion[]
    }
  | {
      verdict: "ask"
      reason: string
      ask: string
      suggestions?: Suggestion[]
    }

export type FileAccess = "read" | "write"

export type ResourceAccess = { kind: FileAccess; path: string }

export interface ToolPermissions {
  read: (path: string) => Promise<void>
  write: (path: string) => Promise<void>
}

export interface PermissionContext<T extends FileAccess> {
  scope: T
  rules: readonly Rule<T>[]
  sensitiveRules?: readonly Rule<T>[]
  workspaces: readonly string[]
  cwd: string
}

export interface PermissionHandler<T extends FileAccess> {
  // oxlint-disable-next-line typescript/method-signature-style
  validate(input: string, ctx: PermissionContext<T>): CheckResult
}
