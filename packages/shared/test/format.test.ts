import { spawnSync } from "node:child_process"
import { expect, test } from "vitest"
import { formatDuration, formatNumber, formatRelativeTime, formatSize } from "../src/format.ts"

test("relative time keeps its English formatting and threshold behavior", () => {
  const to = 1_000_000_000
  expect(formatRelativeTime(to, { to })).toBe("now")
  expect(formatRelativeTime(to - 59_999, { to })).toBe("now")
  expect(formatRelativeTime(to - 60_000, { to })).toBe("1 minute ago")
  expect(formatRelativeTime(to + 60_000, { to })).toBe("in 1 minute")
  expect(formatRelativeTime(to - 86_400_000, { to })).toBe("yesterday")
  expect(formatRelativeTime(to + 86_400_000, { to })).toBe("tomorrow")
  expect(formatRelativeTime(to - 1000, { to, nowThreshold: 0 })).toBe("1 second ago")
})

test("unrelated formatters remain unchanged", () => {
  expect(formatDuration({ ms: 90_000, nowThreshold: 0 })).toBe("1m")
  expect(formatSize(1024)).toBe("1.00 KB")
  expect(formatNumber(1234)).toBe("1.2K")
})

test("relative-time formatter is not constructed on import or for now, and is reused", () => {
  // A fresh process isolates module initialization from other tests and runs on both runtimes.
  const source = new URL("../src/format.ts", import.meta.url).href
  const script = `
    const Original = Intl.RelativeTimeFormat;
    let constructions = 0;
    Intl.RelativeTimeFormat = class extends Original {
      constructor(...args) { super(...args); constructions++; }
    };
    (async () => {
      const formats = await import(${JSON.stringify(source)});
      const counts = [constructions];
      formats.formatDuration({ ms: 1000 });
      formats.formatSize(1024);
      formats.formatNumber(1234);
      counts.push(constructions);
      formats.formatRelativeTime(1000, { to: 1000 });
      counts.push(constructions);
      const past = formats.formatRelativeTime(0, { to: 60000 });
      counts.push(constructions);
      const future = formats.formatRelativeTime(60000, { to: 0 });
      counts.push(constructions);
      process.stdout.write(JSON.stringify({ counts, past, future }));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `
  const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    counts: [0, 0, 0, 1, 1],
    future: "in 1 minute",
    past: "1 minute ago",
  })
})
