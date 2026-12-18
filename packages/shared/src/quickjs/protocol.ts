export type QuickJSLogReference = { readonly id: string }
export type QuickJSLogPart = string | { readonly json: string } | QuickJSLogReference

export type Run = {
  type: "run"
  wasm: WebAssembly.Module
  source: string
  functions: { id: string; path: string[] }[]
  interrupted: Int32Array<SharedArrayBuffer>
  memoryLimit: number
  outputLimit: number
}

export type Request = Run | { type: "reply"; id: number; json: string; error?: true }

export type Response =
  | { type: "call"; id: number; name: string; json: string }
  | { type: "output"; parts: QuickJSLogPart[]; truncated: boolean }
  | { type: "done" }
  | { type: "error"; message: string }

export const MAX_CALLS = 100
export const MAX_ARGUMENT_PAYLOAD = 4 * 1024 * 1024
export const MAX_RESULT_PAYLOAD = 32 * 1024 * 1024
