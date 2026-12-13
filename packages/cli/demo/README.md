# CLI recordings

[VHS](https://github.com/charmbracelet/vhs) drives the keystrokes and
[asciinema](https://asciinema.org/) records the terminal. Both tapes use the same
resolution and styling from `settings.tape` and write directly to
`docs/public/demos/`. No FFmpeg or PNG poster needed.

Install asciinema 3+, VHS, ttyd, fish, Chromium/Chrome, and Fira Code. Install the
workspace dependencies with `bun install --frozen-lockfile`, then run the tapes
from the repository root.

## Quickstart

```sh
vhs packages/cli/demo/quickstart.tape
asciinema play docs/public/demos/quickstart.cast
```

The quickstart starts Zaly with `--yolo`, references a file with `@`, fixes a
calculation bug, and runs two tests. The model responses are scripted, but the
CLI, tools, edit, and tests are real. `quickstart.ts` runs from the repository root, writes its test files under `.demo/quickstart/`,
and needs no API key.

## Session resume and `/context`

Set the session path and model in `context.tape`, then run:

```sh
vhs packages/cli/demo/context.tape
asciinema play docs/public/demos/context.cast
```

Review the entire cast before publishing it: it can contain conversation text,
file paths, and tool output, not just the final context screen.

## Website playback

Both tapes pause capture before quitting so the website holds the final Zaly
frame rather than showing the restored shell. The browser player waits for
Fira Code, autoplays once, and hides controls. Reduced-motion visitors see
the final frame without animation.
