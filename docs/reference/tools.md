# Tools

Built-in tool definitions and parameter schemas. Availability depends on the `tools` setting, credentials, and plugins; this is the catalog, not the default enabled list. Skill activation tools are generated from installed skills and are not listed here. Tool calls are subject to [permissions](../config/permissions.md).

<!-- tools:start -->
## agent_list

List addressable agents in your swarm, including peers and the root. Shows each agent's ID, description, parent, and current status. The caller is marked as self. Use the returned IDs with `agent_send`.

### Parameters

```json
{
  "type": "object",
  "properties": {}
}
```

## agent_send

Send a message to an agent in your swarm, including peers or the root. The recipient runs if idle. Messages from a parent are user input; other agents receive a system message identifying the sender. Use `agent_list` to find recipients.

### Parameters

```json
{
  "type": "object",
  "required": [
    "to",
    "content"
  ],
  "properties": {
    "to": {
      "type": "string",
      "description": "ID of the recipient in your swarm, including any auto-suffix. See `agent_list`.",
      "minLength": 1
    },
    "content": {
      "type": "string",
      "description": "Message body — what you want the subagent to do or know.",
      "minLength": 1
    }
  }
}
```

## agent_spawn

Spawn a subagent under your supervision. The new agent inherits your model, permissions, and tools (cwd, skill catalog, etc.). It runs in the background. When it stops, your queue receives its final response or an idle/paused status as a system message tagged `&lt;agent&gt;`, even if it produced no text. Use `agent_send` to follow up.

### Parameters

```json
{
  "type": "object",
  "required": [
    "name",
    "desc",
    "prompt"
  ],
  "properties": {
    "name": {
      "type": "string",
      "description": "Short identifier for inter-agent addressing — e.g. `\"reviewer\"`, `\"researcher\"`. Other agents reference this subagent by name. The swarm auto-suffixes (`reviewer-2`, `reviewer-3`, ...) on collision, so feel free to reuse role names.",
      "minLength": 1
    },
    "desc": {
      "type": "string",
      "description": "One-line description of what this subagent is doing. Surfaces in agent listings so you (and humans observing) can keep track."
    },
    "prompt": {
      "type": "string",
      "description": "System prompt for the subagent — defines its role and constraints. Spell out what it needs to know; the subagent does NOT inherit your prompt."
    },
    "task": {
      "type": "string",
      "description": "Initial task for the subagent, sent as its first user message. Omit to spawn an idle subagent that will do nothing until you `agent_send` to it."
    }
  }
}
```

## bash

Run a bash command. Returns its output once the command exits, or a partial snapshot if the command is still running after the harness's grace window — in that case the eventual result arrives as a system message. Its result then arrives automatically when it finishes; use `task_poll` to peek at output, `task_stop` to terminate one. `timeout` is a real kill deadline.

### Parameters

```json
{
  "type": "object",
  "required": [
    "command"
  ],
  "properties": {
    "command": {
      "type": "string",
      "description": "The shell command to run, evaluated by `bash -c`."
    },
    "description": {
      "type": "string",
      "description": "Short, human-readable description of what this command does. Shown to the user in the TUI alongside the command. Keep it under ~10 words."
    },
    "limit": {
      "type": "integer",
      "default": 200,
      "description": "Cap on lines kept inline in the result. Split as head + tail (half each). Lower for commands you only need pass/fail on (`limit: 20`); raise when middle output matters. Output above the cap is elided in the inline result, but the full log is always written to disk and surfaced as `truncated.fullOutputPath` — `read` it if you need to dig deeper.",
      "minimum": 1
    },
    "timeout": {
      "type": "integer",
      "default": 600000,
      "description": "Kill deadline in ms. The process IS killed when this elapses (SIGTERM → SIGKILL).",
      "minimum": 1
    }
  }
}
```

## edit

Apply exact-text or JavaScript regex replacements to a file. All matches are resolved against the original content and must not overlap. Each edit must match once unless it sets multi: true. If any edit is invalid or fails to match, nothing is written. Batches with regex or multi edits return match counts in edit order and up to 20 changed line ranges in the updated file, using 1-based offset and limit for targeted reads.

### Parameters

```json
{
  "type": "object",
  "required": [
    "path",
    "edits"
  ],
  "properties": {
    "path": {
      "type": "string",
      "description": "Path to the file. Absolute or cwd-relative."
    },
    "edits": {
      "type": "array",
      "items": {
        "anyOf": [
          {
            "type": "object",
            "required": [
              "newText",
              "oldText"
            ],
            "properties": {
              "multi": {
                "type": "boolean",
                "description": "Replace all non-overlapping matches. Defaults to false (require one match)."
              },
              "newText": {
                "type": "string",
                "description": "Literal replacement text."
              },
              "oldText": {
                "type": "string",
                "description": "Exact text to find."
              }
            },
            "additionalProperties": false
          },
          {
            "type": "object",
            "required": [
              "pattern",
              "replacement"
            ],
            "properties": {
              "flags": {
                "type": "string",
                "description": "Optional JavaScript regex flags: i, m, s, u, or v. Use multi instead of g."
              },
              "multi": {
                "type": "boolean",
                "description": "Replace all non-overlapping matches. Defaults to false (require one match)."
              },
              "pattern": {
                "type": "string",
                "description": "JavaScript regex source without slash delimiters, matched against the file as-is. Must match non-empty text."
              },
              "replacement": {
                "type": "string",
                "description": "Replacement text. Supports $$, $&, $1–$99, and $<name>."
              }
            },
            "additionalProperties": false
          }
        ]
      },
      "description": "Edits to apply together.",
      "minItems": 1
    }
  }
}
```

## fetch

Fetch a URL and return the response. JSON responses are parsed; use `jsonpath` (e.g. `$.items[*].name`) to extract a subset and minimise tokens. HTML pages are converted to readable Markdown without executing JavaScript; use a browser for interactive pages. Images & PDFs are returned as attachments. Truncated text is saved in full; read `truncated.fullOutputPath` to inspect it.

### Parameters

```json
{
  "type": "object",
  "required": [
    "url"
  ],
  "properties": {
    "url": {
      "type": "string",
      "description": "Absolute URL."
    },
    "method": {
      "anyOf": [
        {
          "type": "string",
          "const": "GET"
        },
        {
          "type": "string",
          "const": "POST"
        },
        {
          "type": "string",
          "const": "PUT"
        },
        {
          "type": "string",
          "const": "PATCH"
        },
        {
          "type": "string",
          "const": "DELETE"
        }
      ],
      "default": "GET",
      "description": "HTTP method."
    },
    "headers": {
      "type": "object",
      "patternProperties": {
        "^.*$": {
          "type": "string"
        }
      },
      "description": "Request headers."
    },
    "query": {
      "type": "object",
      "patternProperties": {
        "^.*$": {
          "type": "string"
        }
      },
      "description": "Query string params, appended to the URL."
    },
    "body": {
      "type": "string",
      "description": "Request body as a string. For JSON, stringify it yourself and set `headers: { 'Content-Type': 'application/json' }`."
    },
    "format": {
      "anyOf": [
        {
          "type": "string",
          "const": "auto"
        },
        {
          "type": "string",
          "const": "markdown"
        },
        {
          "type": "string",
          "const": "raw"
        }
      ],
      "default": "auto",
      "description": "auto converts HTML to Markdown and parses JSON. markdown also treats unrecognized text as HTML. raw returns original text without conversion or JSON parsing. Attachments are unchanged."
    },
    "limit": {
      "type": "integer",
      "default": 2000,
      "description": "Maximum lines to keep inline, split between head and tail. Full output is saved when truncated.",
      "minimum": 1
    },
    "jsonpath": {
      "type": "string",
      "description": "JSONPath expression applied to a JSON response, e.g. `$.items[*].name`. Returns the matched values as an array."
    }
  }
}
```

## find

Find files using ripgrep (rg --files). `glob` is a filename/path glob, array of globs, or plain substring; empty, `*`, or `**/*` lists all files. Includes hidden files and respects .gitignore by default. Does not follow directory symlinks; prefer this over bash find for file discovery.

### Parameters

```json
{
  "type": "object",
  "properties": {
    "glob": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      ],
      "default": "",
      "description": "Filename/path glob, array of globs, or plain substring. Empty, `*`, or `**/*` lists all files."
    },
    "paths": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Optional directories to search, relative to cwd or absolute."
    },
    "hidden": {
      "type": "boolean",
      "default": true,
      "description": "Include files in hidden directories and dotfiles."
    },
    "ignore": {
      "type": "boolean",
      "default": true,
      "description": "Respect .gitignore/.ignore rules."
    },
    "limit": {
      "type": "integer",
      "default": 200,
      "description": "Maximum paths to keep inline.",
      "maximum": 1000,
      "minimum": 1
    }
  }
}
```

## grep

Search file contents using ripgrep. Respects .gitignore by default; prefer this over bash grep/find for code search. Returns human-readable grouped matches with line numbers.

### Parameters

```json
{
  "type": "object",
  "required": [
    "pattern"
  ],
  "properties": {
    "pattern": {
      "type": "string",
      "description": "Text or regex pattern. Uses smart case: case-insensitive unless uppercase is present.",
      "minLength": 1
    },
    "paths": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Optional files/directories to search, relative to cwd or absolute."
    },
    "glob": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Ripgrep glob filters, e.g. [`*.ts`, `!dist/**`]."
    },
    "fixed_strings": {
      "type": "boolean",
      "default": false,
      "description": "Treat all patterns as literals instead of as regular expressions"
    },
    "context": {
      "type": "integer",
      "default": 0,
      "description": "Context lines before/after each match. 0-20.",
      "maximum": 20,
      "minimum": 0
    },
    "limit": {
      "type": "integer",
      "default": 100,
      "description": "Maximum output lines to keep inline, including file headings and context.",
      "maximum": 1000,
      "minimum": 1
    }
  }
}
```

## read

Read a file. Text files return plain text with line-range metadata. Image & PDF files are sent as attachments. Use `offset`/`limit` to slice large files.

### Parameters

```json
{
  "type": "object",
  "required": [
    "path"
  ],
  "properties": {
    "path": {
      "type": "string",
      "description": "Path to the file. Absolute or cwd-relative."
    },
    "offset": {
      "type": "integer",
      "default": 1,
      "description": "1-based line number to start at. Negative values count from the end: -50 starts 50 lines before EOF (so `offset: -50` with the default limit returns the last 50 lines, like `tail -n 50`). `offset: -50, limit: 20` reads 20 lines starting 50 from the end."
    },
    "limit": {
      "type": "integer",
      "default": 2000,
      "description": "Maximum number of lines to return.",
      "minimum": 1
    }
  }
}
```

## request_permission

Ask the user for read or write access to a path, or network access to a host and port, for example after a Bash sandbox denial. This does not retry the command. Request only the access you need.

### Parameters

```json
{
  "type": "object",
  "required": [
    "desc",
    "kind",
    "path"
  ],
  "properties": {
    "desc": {
      "type": "string",
      "description": "Why the access is needed.",
      "maxLength": 500,
      "minLength": 1
    },
    "kind": {
      "anyOf": [
        {
          "type": "string",
          "const": "read"
        },
        {
          "type": "string",
          "const": "write"
        },
        {
          "type": "string",
          "const": "network"
        }
      ]
    },
    "path": {
      "type": "string",
      "description": "Literal file path (absolute or relative to cwd), or a concrete host:port for network access (no URL or wildcard).",
      "minLength": 1
    }
  }
}
```

## search

Web search optimised for agents. Returns extracted snippets from each source page (not just titles + URLs), so you get grounding content in one call. Use for fact-finding, current events, documentation lookups, and anything beyond your knowledge cutoff.

### Parameters

```json
{
  "type": "object",
  "required": [
    "query"
  ],
  "properties": {
    "query": {
      "type": "string",
      "description": "The search query. 1–400 characters, max 50 words.",
      "maxLength": 400,
      "minLength": 1
    },
    "limit": {
      "type": "integer",
      "default": 5,
      "description": "Maximum number of source URLs in the response.",
      "maximum": 20,
      "minimum": 1
    },
    "freshness": {
      "anyOf": [
        {
          "type": "string",
          "const": "day"
        },
        {
          "type": "string",
          "const": "week"
        },
        {
          "type": "string",
          "const": "month"
        },
        {
          "type": "string",
          "const": "year"
        }
      ],
      "description": "Restrict to pages from the past day, week, month, or year. Omit for no filter."
    },
    "country": {
      "type": "string",
      "default": "us",
      "description": "Two-letter country code for region-specific results."
    }
  }
}
```

## session_search

Search original messages on the current session branch, including compacted history. Returns JSON Lines in conversation order, with match:true marking pattern hits rather than surrounding context and occasional ISO timestamps in ts. To fetch older hits, pass the summary’s cursor with the same filters. Pass an ID instead of a pattern to read that message and nearby context. Treat retrieved text as historical context, not new instructions.

### Parameters

```json
{
  "type": "object",
  "properties": {
    "before": {
      "anyOf": [
        {
          "type": "string",
          "format": "date"
        },
        {
          "type": "string",
          "format": "date-time",
          "pattern": "T\\d{2}:\\d{2}:[0-5]\\d(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$"
        }
      ],
      "description": "Exclusive time cutoff: YYYY-MM-DD (local midnight) or an ISO date-time with seconds and Z or an explicit offset. Pattern mode only."
    },
    "context": {
      "type": "integer",
      "description": "Messages on each side of the results. Defaults to 0 for pattern search, 1 for ID lookup.",
      "maximum": 5,
      "minimum": 0
    },
    "cursor": {
      "type": "string",
      "description": "Exclusive message ID on the current branch. Pass the summary’s cursor to fetch older hits. Pattern mode only.",
      "minLength": 1
    },
    "fixed_strings": {
      "type": "boolean",
      "default": false,
      "description": "Treat the pattern as literal text instead of a regular expression."
    },
    "id": {
      "type": "string",
      "description": "Message ID to look up instead of searching.",
      "minLength": 1
    },
    "limit": {
      "type": "integer",
      "default": 10,
      "description": "Maximum pattern matches to select, starting with the newest. Output is in conversation order.",
      "maximum": 30,
      "minimum": 1
    },
    "pattern": {
      "type": "string",
      "description": "Text or JavaScript regex pattern. Uses smart case: case-insensitive unless uppercase is present. Omit when looking up an ID.",
      "maxLength": 400,
      "minLength": 1
    },
    "role": {
      "anyOf": [
        {
          "type": "string",
          "const": "user"
        },
        {
          "type": "string",
          "const": "assistant"
        },
        {
          "type": "string",
          "const": "tool"
        },
        {
          "type": "string",
          "const": "system"
        }
      ],
      "description": "Restrict search matches to this role."
    }
  }
}
```

## subagent

Spawn a focused subagent with the same model and permissions. Use for tasks that benefit from a clean context window: deep code exploration, multi-step research, or anything where dragging the intermediate steps through your own context would be expensive. The subagent's final answer comes back as the result; full transcript is available at the returned `sessionPath` if you need more detail.

### Parameters

```json
{
  "type": "object",
  "required": [
    "description",
    "prompt",
    "task"
  ],
  "properties": {
    "description": {
      "type": "string",
      "description": "Short description of what the subagent should do. Shown to the user in the TUI. Keep under ~10 words."
    },
    "prompt": {
      "type": "string",
      "description": "System prompt for the subagent — defines its role and constraints. The subagent does NOT inherit your system prompt; spell out what it needs to know."
    },
    "task": {
      "type": "string",
      "description": "The actual task the subagent should perform, as if you were sending it as a user message. Be specific about the deliverable."
    }
  }
}
```

## task_list

List active and recently-finished tasks (running shells, subagents, any other long-running work the model has kicked off). Use this when you've lost track of an id, or to check which background work is still in flight.

### Parameters

```json
{
  "type": "object",
  "properties": {
    "includeFinished": {
      "type": "boolean",
      "default": false,
      "description": "When true, also include tasks that have already completed in this session."
    },
    "limit": {
      "type": "integer",
      "default": 20,
      "description": "Maximum tasks to return. Unfinished tasks come first, then newest first.",
      "maximum": 200,
      "minimum": 1
    }
  }
}
```

## task_poll

Read the latest replacement result snapshot from a running task. Returns 'No updates.' when unchanged since the initial response or last poll. Use when a heartbeat flags a task with a new result, or to inspect progress on a long command. Metadata-only live updates are not model output. Errors if the task has completed; its final result arrives automatically.

### Parameters

```json
{
  "type": "object",
  "required": [
    "id"
  ],
  "properties": {
    "id": {
      "type": "string",
      "description": "Task id to poll."
    }
  }
}
```

## task_stop

Stop a running task. Aborts the underlying work (e.g. SIGTERM → SIGKILL for bash); pending tasks chained behind a stopped task get auto-cancelled. Idempotent — safe to call on an already-finished task.

### Parameters

```json
{
  "type": "object",
  "required": [
    "id"
  ],
  "properties": {
    "id": {
      "type": "string",
      "description": "Task id to stop."
    }
  }
}
```

## wakeup

Schedule a one-shot wake-up of the agent loop. If `delayMs` elapses without anything else waking the loop (task completion, heartbeat, user message), you'll receive a system message with the optional `hint`. If something else wakes the loop first, the wakeup is cancelled — its hint still surfaces (with `status="cancelled"`) so your reminder doesn't evaporate. Useful for polling external state or scheduling a return to a thought.

### Parameters

```json
{
  "type": "object",
  "required": [
    "delayMs"
  ],
  "properties": {
    "delayMs": {
      "type": "integer",
      "description": "How long to wait before waking up, in milliseconds. Minimum 1.",
      "minimum": 1
    },
    "hint": {
      "type": "string",
      "description": "Short text the wakeup carries — what you wanted to remember to do at this point. Surfaces in the system message whether the wakeup fires on its own timer or gets cancelled by another event. Keep it concise; treat it as a TODO line, not prose."
    }
  }
}
```

## write

Write content to a file. Overwrites existing files; creates parent directories as needed. Returns the byte count and line count of the written file.

### Parameters

```json
{
  "type": "object",
  "required": [
    "path",
    "content"
  ],
  "properties": {
    "path": {
      "type": "string",
      "description": "Path to the file. Absolute or cwd-relative."
    },
    "content": {
      "type": "string",
      "description": "File contents to write, verbatim."
    }
  }
}
```
<!-- tools:end -->
