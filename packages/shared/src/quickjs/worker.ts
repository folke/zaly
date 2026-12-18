import type { Request, Response, Run } from "./protocol.ts"

import { parentPort } from "node:worker_threads"
import { QuickJS } from "quickjs-wasi"
import { QuickJSLogs } from "./logs.ts"
import { MAX_CALLS, MAX_ARGUMENT_PAYLOAD } from "./protocol.ts"

function workerPort() {
  if (!parentPort) throw new Error("QuickJS worker requires a parent port")
  return parentPort
}

const port = workerPort()

function send(message: Response) {
  port.postMessage(message)
}

const pending = new Map<number, PromiseWithResolvers<string>>()

async function run(request: Run) {
  using vm = await QuickJS.create({
    interruptHandler: () => Atomics.load(request.interrupted, 0) !== 0,
    memoryLimit: request.memoryLimit,
    wasm: request.wasm,
  })
  const logs = new QuickJSLogs(vm, request.outputLimit, request.interrupted, (parts, truncated) =>
    send({ parts, truncated, type: "output" })
  )
  let calls = 0

  using call = vm.newFunction("call", (name, args) => {
    if (calls >= MAX_CALLS) throw new Error("QuickJS host call limit exceeded")
    const json = args!.toString()
    if (json.length > MAX_ARGUMENT_PAYLOAD) throw new Error("QuickJS host arguments are too large")
    const id = ++calls
    const reply = Promise.withResolvers<string>()
    pending.set(id, reply)
    send({ id, json, name: name!.toString(), type: "call" })
    return vm.hostToHandle(reply.promise)
  })
  using log = vm.newFunction("log", (...args) => {
    logs.capture(args, getRef, format, get)
    return vm.undefined
  })
  using setup = vm.evalCode(`(call, log, names) => {
    const { parse, stringify } = JSON;
    const { create, defineProperty, freeze, hasOwn, values } = Object;
    const isArray = Array.isArray;
    const toString = String;
    const GuestError = Error;
    const formatError = Function.prototype.call.bind(GuestError.prototype.toString);
    const refs = new WeakMap();
    const getRef = refs.get.bind(refs);
    const setRef = refs.set.bind(refs);
    const object = value => value !== null && typeof value === 'object';
    const globals = create(null);
    for (const { id, path } of parse(names)) {
      let target = globals;
      for (let i = 0; i < path.length - 1; i++) {
        const key = path[i];
        target = target[key] ??= create(null);
        if (!object(target)) throw new GuestError('Conflicting QuickJS binding');
      }
      const key = path[path.length - 1];
      if (hasOwn(target, key)) throw new GuestError('Conflicting QuickJS binding');
      target[key] = async (...args) => {
        const response = parse(await call(id, stringify(args)));
        const value = hasOwn(response, 'value') ? response.value : null;
        if (hasOwn(response, 'references')) {
          const { references } = response;
          for (let i = 0; i < references.length; i++) {
            const binding = references[i];
            if (!object(binding) || !hasOwn(binding, 'path') || !hasOwn(binding, 'ref')) {
              throw new GuestError('Invalid QuickJS log reference binding');
            }
            const { path, ref } = binding;
            if (!isArray(path) || !object(ref) || !hasOwn(ref, 'id') ||
                typeof ref.id !== 'string' || ref.id.length === 0) {
              throw new GuestError('Invalid QuickJS log reference binding');
            }
            let target = value;
            for (let j = 0; j < path.length; j++) {
              const key = path[j];
              if ((typeof key !== 'string' && typeof key !== 'number') ||
                  !object(target) || !hasOwn(target, key)) {
                throw new GuestError('Invalid QuickJS log reference path');
              }
              target = target[key];
            }
            if (!object(target)) throw new GuestError('QuickJS log references must bind to objects or arrays');
            const previous = getRef(target);
            if (previous !== undefined && previous !== ref.id) {
              throw new GuestError('Conflicting QuickJS log references for one value');
            }
            setRef(target, ref.id);
          }
        }
        return value;
      };
    }
    function seal(namespace) {
      for (const value of values(namespace)) if (object(value)) seal(value);
      return freeze(namespace);
    }
    for (const name of Object.keys(globals)) {
      if (name === 'console' || name in globalThis) throw new GuestError('Conflicting QuickJS global: ' + name);
      const value = globals[name];
      defineProperty(globalThis, name, { value: object(value) ? seal(value) : value });
    }
    globalThis.console = freeze({ log });
    return {
      getRef,
      format: (value, error) => {
        if (error) return formatError(value);
        const json = stringify(value);
        if (json === undefined) return toString(value);
        return object(value) && (json[0] === '{' || json[0] === '[') ? { json } : json;
      },
      get: (array, key) => array[key],
    };
  }`)
  using names = vm.newString(JSON.stringify(request.functions))
  using helpers = vm.callFunction(setup, vm.undefined, call, log, names)
  using getRef = helpers.getProp("getRef")
  using format = helpers.getProp("format")
  using get = helpers.getProp("get")

  using script = vm.evalCode(`(async () => {\n${request.source}\n})`, "script.js")
  using promise = vm.callFunction(script, vm.undefined)
  const settled = vm.resolvePromise(promise)
  // Draining may throw before we await the observer. Disposing the VM then rejects it.
  void settled.catch(() => {})
  vm.executePendingJobs()
  const result = await settled
  if ("error" in result) {
    using error = result.error
    throw new Error(error.toString())
  }
  result.value.dispose()
  send({ type: "done" })
}

port.on("message", (message: Request) => {
  if (message.type === "run") {
    void run(message).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : "QuickJS execution failed"
      send({ message: text.slice(0, 4096), type: "error" })
    })
  } else {
    const reply = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reply?.reject(new Error(message.json))
    else reply?.resolve(message.json)
  }
})
