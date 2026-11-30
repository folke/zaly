import { describe, expect, test } from "vitest"
import { parseBash } from "../src/utils/bash/parser.ts"

// ── parseBash ──────────────────────────────────────────────────────────────

describe("parseBash — basics", () => {
  test("plain command", () => {
    const r = parseBash("ls -la /tmp")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments).toHaveLength(1)
    expect(r.segments[0].cmd).toBe("ls")
    expect(r.segments[0].args).toEqual(["-la", "/tmp"])
  })

  test("pipe → multiple segments", () => {
    const r = parseBash("ls | grep foo | head -n 5")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.map((s) => s.cmd)).toEqual(["ls", "grep", "head"])
  })

  test("&& and ; create segments", () => {
    const r = parseBash("ls && echo done; pwd")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.map((s) => s.cmd)).toEqual(["ls", "echo", "pwd"])
  })

  test("globs pass through as patterns", () => {
    const r = parseBash("ls *.ts")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].args).toEqual(["*.ts"])
  })

  test("comments are stripped", () => {
    const r = parseBash("ls # show files")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("ls")
    expect(r.segments[0].args).toEqual([])
  })

  test("redirect to /dev/null is invisible", () => {
    const r = parseBash("ls > /dev/null 2>&1")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].writes).toEqual([])
  })

  test("redirect to file is captured", () => {
    const r = parseBash("ls > out.txt")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].writes).toEqual([{ mode: "trunc", path: "out.txt" }])
  })

  test("append redirect is captured with append mode", () => {
    const r = parseBash("ls >> log.txt")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].writes).toEqual([{ mode: "append", path: "log.txt" }])
  })

  test("input redirect is captured", () => {
    const r = parseBash("wc -l < input.txt")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].reads).toEqual(["input.txt"])
  })

  test("fd-prefixed redirect (`2>&1`) doesn't leak the fd into args", () => {
    const r = parseBash("echo hi 2>&1")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("echo")
    // The leading `2` of `2>&1` is shell-quote's separately-tokenized
    // source fd; it must not show up as a command argument.
    expect(r.segments[0].args).toEqual(["hi"])
    expect(r.segments[0].writes).toEqual([])
    expect(r.segments[0].reads).toEqual([])
  })

  test("fd-prefixed file redirect (`2>err.log`) writes the file, drops the fd", () => {
    const r = parseBash("cmd 2>err.log")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("cmd")
    expect(r.segments[0].args).toEqual([])
    expect(r.segments[0].writes).toEqual([{ mode: "trunc", path: "err.log" }])
  })

  test("combined `>file 2>&1` keeps both pieces clean", () => {
    const r = parseBash("cmd > out.log 2>&1")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("cmd")
    expect(r.segments[0].args).toEqual([])
    expect(r.segments[0].writes).toEqual([{ mode: "trunc", path: "out.log" }])
  })

  test("digit args that are NOT followed by a redirect stay as args", () => {
    // `head -n 5` — the `5` must remain an arg even though it's purely
    // numeric, because the next token is not a redirect op.
    const r = parseBash("head -n 5 file.txt")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("head")
    expect(r.segments[0].args).toEqual(["-n", "5", "file.txt"])
  })
})

describe("parseBash — wrapper commands stripped", () => {
  test("`time cmd` evaluates as `cmd`", () => {
    const r = parseBash("time bun test")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments).toHaveLength(1)
    expect(r.segments[0].cmd).toBe("bun")
    expect(r.segments[0].args).toEqual(["test"])
  })

  test("`time -p cmd` strips wrapper flag too", () => {
    const r = parseBash("time -p bun test")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("bun")
    expect(r.segments[0].args).toEqual(["test"])
  })

  test("nested wrappers strip in order: `time nice -n 5 cmd` → `cmd`", () => {
    const r = parseBash("time nice -n 5 bun test")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("bun")
    expect(r.segments[0].args).toEqual(["test"])
  })

  test("bare wrapper with no command is dropped from segments", () => {
    const r = parseBash("time (ls && pwd)")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.map((s) => s.cmd)).toEqual(["ls", "pwd"])
  })

  test("`sudo` is NOT a wrapper (always flagged)", () => {
    const r = parseBash("sudo cat /etc/passwd")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].cmd).toBe("sudo")
  })
})

describe("parseBash — command substitution flagged", () => {
  test("$(...) sets hasCommandSubst", () => {
    const r = parseBash("echo $(pwd)")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].hasCommandSubst).toBe(true)
  })

  test("backticks set hasCommandSubst", () => {
    const r = parseBash("echo `pwd`")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].hasCommandSubst).toBe(true)
  })

  test("backticks inside single quotes are literal (not flagged)", () => {
    // oxlint-disable-next-line no-template-curly-in-string
    const r = parseBash("bun -e 'const x = `hello ${name}`'")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].hasCommandSubst).toBe(false)
  })

  test("backticks in double quotes still flag (bash substitutes there)", () => {
    const r = parseBash('echo "value is `pwd`"')
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments[0].hasCommandSubst).toBe(true)
  })

  test("subshell parens are inlined as independent segments (no hasCommandSubst)", () => {
    const r = parseBash("(ls && pwd) | head")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.map((s) => s.cmd)).toEqual(["ls", "pwd", "head"])
    expect(r.segments.every((s) => !s.hasCommandSubst)).toBe(true)
  })

  test("nested subshells flatten correctly", () => {
    const r = parseBash("(cd a && (cd b && pwd)) | tail")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.map((s) => s.cmd)).toEqual(["cd", "cd", "pwd", "tail"])
  })

  test("$(cmd) inside a subshell still flags hasCommandSubst", () => {
    const r = parseBash("(echo $(pwd))")
    if (!r.ok) throw new Error("expected ok")
    expect(r.segments.some((s) => s.hasCommandSubst)).toBe(true)
  })

  test("heredoc fails to parse and forces ask", () => {
    const r = parseBash("cat <<EOF\nhi\nEOF")
    expect(r.ok).toBe(false)
  })
})
