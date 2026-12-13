# Command templates

:::: v-pre

A command template turns a Markdown prompt into a reusable slash action. Put the
file in project `.zaly/commands/` or user `~/.config/zaly/commands/`. Its filename
without `.md` is the command name.

For `.zaly/commands/review.md`:

```md
---
description: Review selected code without editing it
args:
  focus:
    type: string
    default: correctness
---

Review {{ args }} with a focus on {{ focus }}.
Explain concrete problems and suggest fixes, but don't edit files yet.
```

After `/reload`, invoke:

```text
/review --focus security src/auth.ts
```

Use `--preview` to display the rendered command without submitting it to the
agent. Preview still prepares the template, **including enabled shell snippets**.
It is not a dry run of local template code.

## Arguments

Frontmatter arguments currently support `string` and `boolean`. A string without
a default is required unless configured otherwise; booleans default to false.
Positional arguments are available as `args` (an array), and `raw` preserves the
raw argument text. Named options are available by their names.

The default action prefix is empty, so `review.md` becomes `/review`.
`commands.actionPrefix` changes that prefix.

## Template syntax

Custom command bodies use double-brace expressions. Named command options,
`args` (positional arguments), and `raw` (raw argument text) form the input values.

```handlebars
Review {{args}}. Focus: {{focus}}
```

In commands, the positional array renders as space-separated text. For a reliable
serialized representation of any value, use `json(value)`.

## Conditional text

```handlebars
{{ #if focus }}
Include a detailed explanation.
{{ else }}
Keep the explanation short.
{{ /if }}
```

Conditions can nest. `~` inside either delimiter trims neighboring whitespace:
`{{~ value }}` trims before the expression; `{{ value ~}}` trims after it.
Use this carefully when newlines are meaningful.

## Helpers

| Helper           | Purpose                                                                 |
| ---------------- | ----------------------------------------------------------------------- |
| `$(value)`       | Shell-quote one value or an array of values.                            |
| `json(value)`    | Pretty-print JSON.                                                      |
| `env`            | Read the process environment, such as `env.HOME`.                       |
| `error(message)` | Stop rendering with an explanatory error.                               |
| `vars`           | Access supplied values explicitly, including names shadowed by helpers. |

For example, inside a command's executable shell block:

````md
```bash !
git diff -- {{ $(args) }}
```
````

Here the quoting helper formats each argument separately; it is not a command
execution function. Shell execution belongs to the command layer.

## Include shell output

A standalone line of the form `` !`command` `` executes a shell command and inserts
its output. A fenced block with language `bash !` does the same:

````md
Inspect this status before reviewing:

```bash !
git status --short
```
````

Use `{{ $(args) }}` to quote positional arguments when inserting them into shell
commands. Do not interpolate unquoted user input into executable snippets.

::: warning Local execution
Shell snippets run while formatting the command, before the rendered prompt is
sent. Only use trusted command files. Set `commands.bash: false` to disable shell
snippet execution and `commands.expr: false` to restrict template expressions.
:::

## Expressions and safety

Expressions run in a restricted JavaScript VM context. Standard expression
facilities such as `Math` are available, but Node globals such as `process` are
not provided. This is **not a general security sandbox**: only use trusted
command templates, and remember `env` can expose secrets to the rendered prompt.

Set `commands.expr: false` to allow simple variable interpolation rather than
arbitrary expressions. That also means expression helpers such as `$(args)`
are unavailable. See [Include shell output](#include-shell-output) for disabling shell snippets separately.

::::
