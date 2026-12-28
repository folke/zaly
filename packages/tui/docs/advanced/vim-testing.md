# Testing Vim against Neovim

The Vim compatibility baseline is Neovim's `--clean` behavior, including its
built-in default mappings. Zaly-specific attachment behavior is tested separately in the input widget
tests. Optional QOL mappings from `src/vim/extras.ts` are tested in
`test/vim/extras.test.ts`; the clean replayer never registers those extras.

## Implementation layout

Vim lives in `src/vim/`, with its public facade and API at the top level:

- `core/` handles command execution, mappings, and typed state.
- `editing/` applies edits and manages selections, undo groups, and repeat recipes.
- `builtin/` implements standard Vim commands; `builtin/builtin.ts` exposes `registerBuiltins` to register their mappings.

Generic buffer, view, controller, and target-aware editing APIs live separately in
`src/edit/` (`@zaly/tui/edit`). System clipboard IO lives in `src/input/clipboard.ts`
(`@zaly/tui/clipboard`).
Vim-specific tests and oracle fixtures live in `test/vim/`; Input-widget integration
coverage remains in `test/nodes/input.test.ts`.

## Run the compatibility tests

From the repository root:

```sh
bun test packages/tui/test/vim/neovim.test.ts
```

Ordinary tests replay checked-in fixtures through Zaly. They do not spawn Neovim
or require it to be installed.

## Generate the baseline

Install Neovim, then run:

```sh
bun packages/tui/scripts/neovim-fixtures.ts
```

Use `NVIM_BIN=/path/to/nvim` to select a particular executable. The generator runs
Neovim with `--clean --headless -i NONE -n`, avoiding user configuration, ShaDa,
and swap files. It records the exact version, relevant clean options, and selected
built-in mapping targets in `test/vim/fixtures/neovim.json`. Command execution
respects Neovim's default mappings, including `Y` and Matchit's `%` mappings. It sends keys with `nvim_input()` and appends
a `<Cmd>` checkpoint, capturing state after the queued keys execute without
leaving Visual mode. There are no timing sleeps. Initial buffer contents are
excluded from undo history.

Review and commit the fixture diff. Changing Neovim versions is an explicit
baseline update, not something the regular test suite does automatically.

To check that regeneration is deterministic with the recorded version:

```sh
bun packages/tui/scripts/neovim-fixtures.ts --check
```

## Add cases and resolve gaps

Cases live in `test/vim/fixtures/neovim-cases.ts`. Each declares:

- A unique name, initial document, and cursor offset.
- One or more key sequences, with a checkpoint after each sequence. Use notation
  such as `<Esc>`, `<C-r>`, and `<lt>` for a literal `<`.
- Optional initial register contents and controlled window dimensions.
- Optional `options` overrides for `tabstop`, `shiftwidth`, `expandtab`,
  `shiftround`, and `joinspaces`; each case resets these to the recorded clean
  baseline before applying its explicit overrides.
- An optional `gap` describing an outstanding incompatibility.

Checkpoints support Normal, Insert, Replace, characterwise/linewise Visual, and
Visual block modes. Finish each pending operator or character-find command before
a checkpoint: the `<Cmd>` barrier is not an observer for incomplete commands.
Insert/Replace sessions can span checkpoints and should finish with `<Esc>`.

Cursor and selection offsets in the cases and generated output use UTF-16,
matching `TextBuffer`. The generator converts Neovim's byte columns and inclusive
Visual selections into Zaly's offsets and half-open selection representation.
The replayer applies the recorded tabstop and indentation/join options (or a
case's explicit overrides) so cell columns, shifts, and joins use the same policy
as the oracle; application defaults are unchanged.
Each checkpoint compares text, cursor, mode, selection, and the unnamed and `a`
registers, including linewise type and blockwise width. Block selections record
their endpoints and virtual-column bounds instead of a misleading contiguous
range. Geometry cases also capture the window dimensions and top visible line.
The replayer's state adapter must grow with any new Zaly selection representation.

The fixture stores its inputs as well as outputs. Editing a case without
regenerating its oracle fails a consistency test.

Cases without a `gap` must match Neovim exactly. Known-gap cases must differ;
once an implementation change makes one match, its test asks you to remove the
annotation. This keeps gaps visible without skipping their execution or treating
current Zaly behavior as the expected result. A new mismatch in a parity case
must be investigated, not automatically annotated or regenerated away.

Keep scenarios focused. Use multiple checkpoints for interactions such as yank
then put, Visual selection then yank, or edit then undo/redo. Add Zaly-specific
behavior to the existing widget tests instead of modifying the Neovim oracle.

## Non-search coverage

The fixture collection covers the non-search command families identified in the
Vim review. These are representative conformance cases, not an exhaustive cross
product of every command, count, input shape, and mode.

| Family                  | Coverage                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Motions                 | Words/WORDs and previous ends, line/nonblank/column boundaries, paragraph/sentence/section motions, delimiter matching and percentage jumps |
| Wrapped rows / viewport | `gj/gk`, `g0/g^/g$`, `H/M/L`, half/full pages and `zz/zt/zb` with controlled geometry                                                       |
| Text objects            | Words, whitespace, counts, nested/empty/escaped delimiters, forward discovery, paragraphs, sentences, angle brackets and tags               |
| Finds                   | `f/F/t/T`, `;/,`, counts, failure, space/Unicode targets, backward and Visual/operator combinations                                         |
| Editing                 | `D/C/X/s/S/Y`, counted insert/open/replace, `r/R`, `J/gJ`, case, indent, reindent and formatting operators                                  |
| Visual                  | Characterwise/linewise editing, endpoint swapping, reselection, replacement, put, join, case and indent                                     |
| Blocks                  | Selection bounds, yank/register width, delete, change, insert and append                                                                    |
| Repeat / history        | Dot with insert/change/replace/put/counts/registers, undo/redo and cursor restoration                                                       |
| Marks / jumps           | Exact and line marks, backward/forward jumps with an isolated per-case jumplist                                                             |

Search is intentionally excluded. Zaly-only behavior such as paste-marker folds
and rich image attachments remains in the widget tests, not in this oracle.
