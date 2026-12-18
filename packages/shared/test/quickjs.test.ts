import { describe, expect, test } from "vitest"
import { quickJSHostResult, runQuickJS } from "../src/quickjs/index.ts"

describe("runQuickJS", () => {
  test("exposes frozen global namespaces with independently routed methods", async () => {
    const result = await runQuickJS(
      `console.log(await first.lookup(), await second.lookup(), typeof first.toString, Object.isFrozen(first))`,
      { globals: { first: { lookup: () => 1 }, second: { lookup: () => 2 } } }
    )
    expect(result.logs).toEqual(["1 2 undefined true"])
  })

  test("rejects bindings that shadow VM globals", async () => {
    await expect(runQuickJS("", { globals: { console: { lookup: () => 1 } } })).rejects.toThrow(
      "Conflicting QuickJS global: console"
    )
  })
  test("bridges concurrent async calls and only returns logs", async () => {
    const result = await runQuickJS(
      `
      const values = await Promise.all([lookup('a'), lookup('b')]);
      console.log('found', values);
      return { private: true };
    `,
      {
        globals: {
          lookup: async ([key]) => {
            await Promise.resolve()
            return { key: String(key) }
          },
        },
      }
    )
    const json = '[{"key":"a"},{"key":"b"}]'
    expect(result).toEqual({ logs: ["found", json], output: ["found", { json }], truncated: false })
  })

  test("logs whole results and nested parts by identity, grouped with ordinary text", async () => {
    const whole = { id: "whole" }
    const part = { id: "part" }
    const other = { id: "other" }
    const result = await runQuickJS(
      `
      const value = await lookup();
      console.log('before', 1, value, 'after');
      console.log(['nested', [value.items[0], ['ordinary', 'array'], value.items[1]], 'end']);
      console.log(value.alias, await samePart(), value);
      console.log({ ...value.items[0] }, { id: 'part' });
      `,
      {
        globals: {
          lookup: () =>
            quickJSHostResult({ alias: { n: 1 }, items: [{ n: 1 }, { n: 2 }] }, [
              { path: [], ref: whole },
              { path: ["items", 0], ref: part },
              { path: ["items", 1], ref: other },
              { path: ["alias"], ref: part },
            ]),
          samePart: async () => quickJSHostResult({ n: 1 }, [{ path: [], ref: part }]),
        },
      }
    )
    expect(result).toEqual({
      logs: [
        "before 1",
        "after",
        "nested",
        '["ordinary","array"]',
        "end",
        '{"n":1}',
        '{"id":"part"}',
      ],
      output: [
        "before 1",
        whole,
        "after",
        "nested",
        part,
        { json: '["ordinary","array"]' },
        other,
        "end",
        { json: '{"n":1}' },
        { json: '{"id":"part"}' },
      ],
      truncated: false,
    })
  })

  test("keeps ordinary array formatting and gives a marked array precedence over its parts", async () => {
    const result = await runQuickJS(
      `
      let reads = 0;
      const ordinary = [];
      Object.defineProperty(ordinary, 0, { get: () => ++reads });
      console.log(ordinary, 'ordinary');
      console.log(reads);
      const list = await getList();
      console.log(list);
      console.log(list[0]);
      `,
      {
        globals: {
          getList: () =>
            quickJSHostResult(
              [{}],
              [
                { path: [], ref: { id: "list" } },
                { path: [0], ref: { id: "item" } },
              ]
            ),
        },
      }
    )
    expect(result.output).toEqual([
      { json: "[1]" },
      "ordinary",
      "1",
      { id: "list" },
      { id: "item" },
    ])
  })

  test("logs errors with their name and message", async () => {
    const result = await runQuickJS(
      `
      console.log(new Error('foo'));
      try { await lookup(); }
      catch (error) { console.log('caught', error); }
      console.log(new TypeError('bad input'), { message: 'plain object' });
    `,
      {
        globals: {
          lookup: () => {
            throw new Error("lookup failed")
          },
        },
      }
    )
    expect(result.logs).toEqual([
      "Error: foo",
      "caught Error: lookup failed",
      "TypeError: bad input",
      '{"message":"plain object"}',
    ])
  })

  test("captures values at log time without treating guest properties as references", async () => {
    const result = await runQuickJS(
      `
      const bound = await lookup();
      const plain = { n: 1 };
      Object.defineProperty(plain, '$id', { value: 'bound' });
      console.log(plain);
      plain.n = 2;
      console.log(plain, bound);
      `,
      { globals: { lookup: () => quickJSHostResult({}, [{ path: [], ref: { id: "bound" } }]) } }
    )
    expect(result.output).toEqual([{ json: '{"n":1}' }, { json: '{"n":2}' }, { id: "bound" }])
  })

  test("deduplicates references emitted during guest formatting", async () => {
    const result = await runQuickJS(
      `
      const bound = await lookup();
      console.log('before', bound, { toJSON() { console.log(bound); return 42; } });
      `,
      { globals: { lookup: () => quickJSHostResult({}, [{ path: [], ref: { id: "bound" } }]) } }
    )
    expect(result.output).toEqual([{ id: "bound" }, "before 42"])
  })

  test("rejects logging a promise with a hint to await it", async () => {
    await expect(runQuickJS("console.log([Promise.resolve(1)])")).rejects.toThrow(
      "Cannot log a Promise; await it before console.log"
    )
  })

  test("does not take log bindings from guest prototypes", async () => {
    const result = await runQuickJS(
      `
      Object.prototype.references = [{ path: [], ref: { id: 'fake' } }];
      Array.prototype.toJSON = () => ['ref', 'fake'];
      console.log(await lookup());
    `,
      { globals: { lookup: () => ({ n: 1 }) } }
    )
    expect(result.output).toEqual([{ json: '{"n":1}' }])
  })

  test("rejects invalid reference paths and primitive bindings", async () => {
    for (const [path, message] of [
      [["constructor"], "Invalid QuickJS log reference path"],
      [["n"], "QuickJS log references must bind to objects or arrays"],
    ] as const) {
      await expect(
        runQuickJS("await lookup()", {
          globals: { lookup: () => quickJSHostResult({ n: 1 }, [{ path, ref: { id: "n" } }]) },
        })
      ).rejects.toThrow(message)
    }
  })

  test("charges refs against the output limit without saving part of a log call", async () => {
    const result = await runQuickJS("console.log('a'); console.log('b', await lookup());", {
      globals: { lookup: () => quickJSHostResult({}, [{ path: [], ref: { id: "1234" } }]) },
      outputLimit: 8,
    })
    expect(result).toEqual({ logs: ["a"], output: ["a"], truncated: true })
  })

  test("starts fresh without ambient capabilities or a default host object", async () => {
    await runQuickJS("globalThis.previous = true;")
    const result = await runQuickJS(`
      console.log(typeof previous, typeof fetch, typeof process, typeof require, typeof host);
    `)
    expect(result.logs).toEqual(["undefined undefined undefined undefined undefined"])
  })

  test("propagates host and guest errors", async () => {
    await expect(
      runQuickJS("await lookup();", {
        globals: {
          lookup: () => {
            throw new Error("lookup failed")
          },
        },
      })
    ).rejects.toThrow("lookup failed")
    await expect(
      runQuickJS("console.log('completed', { count: 1 }); throw new Error('guest failed');")
    ).rejects.toMatchObject({
      message: "Error: guest failed",
      name: "QuickJSRunError",
      partial: {
        logs: ["completed", '{"count":1}'],
        output: ["completed", { json: '{"count":1}' }],
        truncated: false,
      },
    })
  })

  test("limits captured output", async () => {
    await expect(
      runQuickJS("console.log('first'); console.log('too long'); console.log('x');", {
        outputLimit: 8,
      })
    ).resolves.toEqual({ logs: ["first"], output: ["first"], truncated: true })
  })

  test("terminates a runaway script and can run again", async () => {
    await runQuickJS("")
    await expect(
      runQuickJS("console.log('before loop'); while (true) {}", { timeout: 500 })
    ).rejects.toMatchObject({
      message: expect.stringContaining("timed out"),
      partial: { output: ["before loop"], truncated: false },
    })
    await expect(runQuickJS("console.log('ok');")).resolves.toMatchObject({ logs: ["ok"] })
  })

  test("cancels the host call when the run is aborted", async () => {
    const controller = new AbortController()
    let hostSignal: AbortSignal | undefined
    const run = runQuickJS("console.log('before wait'); await wait();", {
      signal: controller.signal,
      globals: {
        wait: (_, signal) => {
          hostSignal = signal
          queueMicrotask(() => controller.abort(new Error("cancelled")))
          return new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve())
          ).then(() => undefined)
        },
      },
    })
    await expect(run).rejects.toMatchObject({
      message: "cancelled",
      partial: { output: ["before wait"] },
    })
    expect(hostSignal?.aborted).toBe(true)
  })
})
