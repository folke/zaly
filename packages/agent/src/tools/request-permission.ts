import { AiError, defineTool, Type } from "@zaly/ai"

export type RequestPermissionTool = typeof requestPermissionTool

// oxlint-disable-next-line sort-keys -- semantic field order: name, desc, params, call
export const requestPermissionTool = defineTool({
  name: "request_permission",
  desc: "Ask the user for read or write access to a path, or network access to a host and port, for example after a Bash sandbox denial. This does not retry the command. Request only the access you need.",
  params: () =>
    Type.Object({
      desc: Type.String({ description: "Why the access is needed.", maxLength: 500, minLength: 1 }),
      kind: Type.Union([Type.Literal("read"), Type.Literal("write"), Type.Literal("network")]),
      path: Type.String({
        description:
          "Literal file path (absolute or relative to cwd), or a concrete host:port for network access (no URL or wildcard).",
        minLength: 1,
      }),
    }),
  async call({ kind, path, desc }, ctx) {
    if (!ctx.permissions) {
      throw new AiError({
        code: "PERMISSION_DENIED",
        message: "No permission approval is available.",
      })
    }
    await ctx.permissions.request({ kind, path }, desc)
    return `Approved ${kind} access to ${path}. You can decide whether to retry.`
  },
})
