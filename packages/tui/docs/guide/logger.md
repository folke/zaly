# Logger

`renderer.logger` is a `Logger` from `@zaly/shared/logger`. The renderer attaches a `TuiReporter` that appends [`log()`](../widgets/log) entries to its stream surface.

## Basic use

```ts
const { logger } = renderer

logger.log("hi")
logger.info("resolved %d tasks in %dms", 4, 128)
logger.success("build complete")
logger.warn("check your config")
logger.error(new Error("boom"))
```

- Every `LogLevel` is a method: `trace`, `debug`, `log`, `info`, `success`, `cancel`, `warn`, `error`, `fatal`.
- `logger.level` sets the minimum level; the default is `"log"`.
- `logger.child("input")` creates a named child sharing its root's sinks.
- The TUI reporter formats object values with the inspection helpers from `@zaly/tui/style`, reduces errors to their messages unless `stacktrace` is enabled, and renders Markdown-looking string bodies as Markdown.

## Intercepting `console.*`

Use `installLogger()` to route console calls through the renderer's logger. It returns a restore function:

```ts
import { installLogger } from "@zaly/shared/logger"

const restore = installLogger(renderer.logger)
console.log("from-patched-console")
restore()
```

Console interception is opt-in. Restore the original methods when shutting down the application.

## Configuration

Pass a `Logger` for filtering and metadata, and `reporter` options for TUI presentation:

```ts
import { Logger } from "@zaly/shared/logger"
import { createRenderer } from "@zaly/tui/renderer"

const logger = new Logger({ name: "app" }, { level: "info" })
const renderer = await createRenderer({
  logger,
  reporter: {
    stacktrace: false,
    markdown: true,
    styles: { error: { icon: "✗" } },
  },
})
```

`TuiReporterOpts` is exported from `@zaly/tui/services/logger`:

| Option | Description |
| --- | --- |
| `markdown` | Render Markdown-looking strings as Markdown. Default: `true`. |
| `stacktrace` | Preserve error stack traces instead of reducing errors to their messages. |
| `styles` | Per-level overrides for the `log()` widget's presentation. |
| `defaultStyle` | Presentation defaults shared by log entries. |
| `wrap` | Wrap the generated node: `(node, entry) => Node`. |
| `write` | Override the no-stream fallback writer: `(text, "stdout" \| "stderr") => void`. |

## Standalone logging

A `Logger` sends entries to named sinks. Attach a reporter explicitly when not using a renderer:

```ts
import { Logger } from "@zaly/shared/logger"
import { TuiReporter } from "@zaly/tui/services/logger"

const reporter = new TuiReporter()
const logger = new Logger({ name: "app" }, { level: "info" })
logger.attach("tui", reporter)
logger.info("plain output") // reporter has no stream: stdout/stderr fallback

reporter.attach(renderer.stream)
logger.success("rendered in the stream")
reporter.detach() // return to the reporter's plain-output fallback
logger.detach("tui") // remove the sink
```

The reporter's fallback routes `warn`, `error`, and `fatal` to stderr and other levels to stdout. A logger with no attached sinks produces no output.

## See also

- [`log()`](../widgets/log) — the default entry widget.
- [Demo: Logger](../demos/logger) — levels, Markdown, and console interception.
