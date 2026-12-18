import type { JSValueHandle, QuickJS } from "quickjs-wasi"
import type { QuickJSLogPart } from "./protocol.ts"

import { JSException } from "quickjs-wasi"

type Entry =
  | { kind: "ref"; id: string }
  | { kind: "value"; value: JSValueHandle }
  | { kind: "accessor"; array: JSValueHandle; key: string }

const UNSERIALIZABLE = "[unserializable]"

export class QuickJSLogs {
  truncated = false
  #emitted = new Set<string>()
  #size = 0

  constructor(
    private vm: QuickJS,
    private limit: number,
    private interrupted: Int32Array,
    private emit: (parts: QuickJSLogPart[], truncated: boolean) => void
  ) {}

  capture(args: JSValueHandle[], getRef: JSValueHandle, format: JSValueHandle, get: JSValueHandle) {
    if (this.truncated) return
    this.vm.withScope(() => {
      const entries: Entry[] = []
      const active = new Set<number>()
      for (const arg of args) this.#visit(arg, getRef, entries, active)

      // A guest getter or toJSON can log again, so format before checking emitted refs.
      const formatted = entries.map((entry) =>
        entry.kind === "ref" ? { id: entry.id } : this.#format(entry, format, get)
      )
      if (this.truncated) return

      const parts: QuickJSLogPart[] = []
      const refs = new Set<string>()
      let text: string[] = args.length ? [] : [""]
      for (const part of formatted) {
        if (typeof part === "string") {
          text.push(part)
        } else {
          if ("id" in part) {
            if (this.#emitted.has(part.id) || refs.has(part.id)) continue
            refs.add(part.id)
          }
          if (text.length) parts.push(text.join(" "))
          text = []
          parts.push(part)
        }
      }
      if (text.length) parts.push(text.join(" "))
      let size = parts.length
      for (const part of parts) {
        if (typeof part === "string") {
          size += part.length
          continue
        }
        size += ("json" in part ? part.json : part.id).length
      }
      if (this.#size + size > this.limit) {
        this.truncated = true
        this.emit([], true)
        return
      }
      for (const ref of refs) this.#emitted.add(ref)
      this.#size += size
      if (parts.length) this.emit(parts, false)
    })
  }

  #visit(
    value: JSValueHandle,
    getRef: JSValueHandle,
    entries: Entry[],
    active: Set<number>
  ): boolean {
    this.#checkPromise(value)
    if (value.isObject) {
      using ref = this.vm.callFunction(getRef, this.vm.undefined, value)
      if (ref.isString) {
        entries.push({ id: ref.toString(), kind: "ref" })
        return true
      }
    }
    if (value.isArray && !active.has(value.identity)) {
      const { identity, length } = value
      const start = entries.length
      let marked = false
      active.add(identity)
      for (let i = 0; i < length; i++) {
        if (i % 256 === 0 && Atomics.load(this.interrupted, 0) !== 0)
          throw new Error("QuickJS logging interrupted")
        const key = String(i)
        const descriptor = value.getOwnPropertyDescriptor(key)
        if (!descriptor) continue
        if (descriptor.value) {
          if (this.#visit(descriptor.value, getRef, entries, active)) marked = true
        } else {
          // Only read accessors once we know the array will be expanded.
          entries.push({ array: value, key, kind: "accessor" })
        }
      }
      active.delete(identity)
      if (marked) return true
      entries.length = start
    }
    entries.push({ kind: "value", value })
    return false
  }

  #format(
    entry: Exclude<Entry, { kind: "ref" }>,
    format: JSValueHandle,
    get: JSValueHandle
  ): string | { json: string } {
    let value: JSValueHandle
    try {
      value =
        entry.kind === "value"
          ? entry.value
          : this.vm.callFunction(get, this.vm.undefined, entry.array, this.vm.newString(entry.key))
    } catch (error) {
      if (error instanceof JSException) error.dispose()
      return UNSERIALIZABLE
    }
    this.#checkPromise(value)
    if (value.isString) return value.toString()
    try {
      using text = this.vm.callFunction(
        format,
        this.vm.undefined,
        value,
        value.isError ? this.vm.true : this.vm.false
      )
      if (text.isString) return text.toString()
      using json = text.getProp("json")
      return { json: json.toString() }
    } catch (error) {
      if (error instanceof JSException) error.dispose()
      return UNSERIALIZABLE
    }
  }

  #checkPromise(value: JSValueHandle) {
    if (value.isPromise) throw new Error("Cannot log a Promise; await it before console.log")
  }
}
