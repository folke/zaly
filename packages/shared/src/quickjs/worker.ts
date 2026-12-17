import type { QuickJSLogReference, Request, Response, Run } from "./protocol.ts"

import { parentPort } from "node:worker_threads"
import { QuickJS } from "quickjs-wasi"
import { MAX_CALLS, MAX_PAYLOAD } from "./protocol.ts"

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
  const output: (string | QuickJSLogReference)[] = []
  const emitted = new Set<string>()
  let outputSize = 0
  let truncated = false
  let calls = 0

  using call = vm.newFunction("call", (name, args) => {
    if (calls >= MAX_CALLS) throw new Error("QuickJS host call limit exceeded")
    const json = args!.toString()
    if (json.length > MAX_PAYLOAD) throw new Error("QuickJS host arguments are too large")
    const id = ++calls
    const reply = Promise.withResolvers<string>()
    pending.set(id, reply)
    send({ id, json, name: name!.toString(), type: "call" })
    return vm.hostToHandle(reply.promise)
  })
  using log = vm.newFunction("log", (arg) => {
    if (truncated) return vm.undefined
    // The guest-side logger sends pairs of kind and value using captured intrinsics.
    const packet: string[] = JSON.parse(arg!.toString())
    const parts: (string | QuickJSLogReference)[] = []
    const refs = new Set<string>()
    let text: string | undefined
    for (let i = 0; i < packet.length; i += 2) {
      const value = packet[i + 1]!
      if (packet[i] === "text") {
        text = text === undefined ? value : `${text} ${value}`
      } else if (!emitted.has(value) && !refs.has(value)) {
        if (text !== undefined) parts.push(text)
        text = undefined
        refs.add(value)
        parts.push({ id: value })
      }
    }
    if (text !== undefined) parts.push(text)
    const size = parts.reduce(
      (total, part) => total + (typeof part === "string" ? part.length : part.id.length) + 1,
      0
    )
    if (outputSize + size > request.outputLimit) {
      truncated = true
    } else {
      for (const part of parts) output.push(part)
      for (const ref of refs) emitted.add(ref)
      outputSize += size
    }
    return vm.undefined
  })
  using setup = vm.evalCode(`(call, log, names) => {
    const { parse, stringify } = JSON;
    const { create, defineProperty, freeze, getOwnPropertyDescriptor, hasOwn, setPrototypeOf, values } = Object;
    const isArray = Array.isArray;
    const toString = String;
    const GuestError = Error;
    const GuestWeakSet = WeakSet;
    const bind = Function.prototype.call.bind(Function.prototype.bind);
    const weakSetHas = WeakSet.prototype.has;
    const weakSetAdd = WeakSet.prototype.add;
    const weakSetDelete = WeakSet.prototype.delete;
    const isPromise = Object.prototype.isPrototypeOf.bind(Promise.prototype);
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
    globalThis.console = freeze({ log: (...args) => {
      // A null prototype keeps guest-defined Array.prototype.toJSON out of the packet.
      const packet = setPrototypeOf([], null);
      const active = new GuestWeakSet();
      const seen = bind(weakSetHas, active);
      const enter = bind(weakSetAdd, active);
      const leave = bind(weakSetDelete, active);
      function format(value) {
        if (typeof value === 'string') return value;
        try { return stringify(value) ?? toString(value); }
        catch { return '[unserializable]'; }
      }
      function visit(value) {
        if (isPromise(value)) throw new GuestError('Cannot log a Promise; await it before console.log');
        const ref = object(value) ? getRef(value) : undefined;
        if (ref !== undefined) {
          packet[packet.length] = 'ref';
          packet[packet.length] = ref;
          return true;
        }
        if (isArray(value) && !seen(value)) {
          enter(value);
          const start = packet.length;
          let marked = false;
          for (let i = 0, length = value.length; i < length; i++) {
            const descriptor = getOwnPropertyDescriptor(value, i);
            if (!descriptor) continue;
            if (hasOwn(descriptor, 'value')) {
              if (visit(descriptor.value)) marked = true;
            } else {
              // Do not invoke getters while checking whether an ordinary array needs expansion.
              packet[packet.length] = 'accessor';
              packet[packet.length] = () => value[i];
            }
          }
          leave(value);
          if (marked) return true;
          packet.length = start;
        }
        packet[packet.length] = 'text';
        packet[packet.length] = value;
        return false;
      }
      if (args.length === 0) visit('');
      for (let i = 0; i < args.length; i++) visit(args[i]);
      for (let i = 0; i < packet.length; i += 2) {
        if (packet[i] === 'accessor') {
          packet[i] = 'text';
          let value;
          try { value = (0, packet[i + 1])(); }
          catch { packet[i + 1] = '[unserializable]'; continue; }
          if (isPromise(value)) throw new GuestError('Cannot log a Promise; await it before console.log');
          packet[i + 1] = format(value);
        } else if (packet[i] === 'text') {
          packet[i + 1] = format(packet[i + 1]);
        }
      }
      log(stringify(packet));
    } });
  }`)
  using names = vm.newString(JSON.stringify(request.functions))
  vm.callFunction(setup, vm.undefined, call, log, names).dispose()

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
  send({ output, truncated, type: "done" })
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
