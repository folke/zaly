export type NeovimRegister = { text: string; linewise: boolean; blockwise?: number }
export type NeovimState = {
  text: string
  cursor: number
  mode: "normal" | "insert" | "replace" | "visual" | "visual-block"
  selection?: { anchor: number; head: number }
  block?: { anchor: number; head: number; left: number; right: number }
  viewport?: { top: number; width: number; height: number }
  registers: Record<string, NeovimRegister>
}
export type NeovimCase = {
  name: string
  text: string
  cursor: number
  keys: string[]
  options?: {
    autoindent?: boolean
    tabstop?: number
    shiftwidth?: number
    expandtab?: boolean
    shiftround?: boolean
    joinspaces?: boolean
  }
  seed?: Record<string, NeovimRegister>
  /** Controlled geometry for wrapped-row and viewport motions. */
  layout?: { width: number; height: number }
  /** A known mismatch, not an accepted alternative to Neovim behavior. */
  gap?: string
}
export type NeovimFixture = {
  neovim: {
    version: string
    options: Record<string, string | boolean | number>
    mappings: Record<string, string>
  }
  cases: Record<
    string,
    {
      input: Pick<NeovimCase, "text" | "cursor" | "keys" | "seed" | "layout" | "options">
      states: NeovimState[]
    }
  >
}

// oxlint-disable-next-line eslint/max-params -- Fixture rows list name, text, cursor, keys, and optional gap.
function scenario(
  name: string,
  text: string,
  cursor: number,
  keys: string | readonly string[],
  gap?: string
): NeovimCase {
  return {
    name,
    text,
    cursor,
    keys: typeof keys === "string" ? [keys] : [...keys],
    ...(gap ? { gap } : {}),
  }
}

/** Complete key sequences; each array entry is an independently observed checkpoint. */
export const neovimCases: NeovimCase[] = [
  scenario("left", "one two", 4, "h"),
  scenario("right", "one two", 0, "3l"),
  scenario("logical down", "abcdef\nx\nabcdef", 4, "2j"),
  scenario("logical up", "abcdef\nx\nabcdef", 13, "2k"),
  scenario("Insert Right reaches line end", "abc\ndef", 2, ["i<Right>X", "<Esc>"]),
  scenario("Insert Left stops at line start", "abc\ndef", 4, ["i<Left>X", "<Esc>"]),
  scenario("Insert End and Home", "abc\ndef", 1, ["i<End>X<Home>Y", "<Esc>"]),
  scenario("Insert arrows retain logical column", "ab\nx\nabcd", 2, ["i<Down><Down>X", "<Esc>"]),
  scenario("Insert arrow Unicode graphemes", "a😀e\u0301z", 1, [
    "i<Right><Right>X<Left><Left>Y",
    "<Esc>",
  ]),
  scenario("Insert tab column", "a\tb\nx\nabcd", 1, ["i<Down><Down>X", "<Esc>"]),
  scenario("Insert Ctrl-E copies below", "abc\nXYZ", 1, ["i<C-e>", "<Esc>"]),
  scenario("Insert Ctrl-Y copies above", "XYZ\nabc", 5, ["i<C-y>", "<Esc>"]),
  scenario("Insert Ctrl-E short line", "abcd\nx", 3, ["i<C-e>X", "<Esc>"]),
  scenario("Insert printable motion keys stay literal", "abc", 1, ["i hjkl0$", "<Esc>"]),
  scenario("word forward", "one, two three", 0, "2w"),
  scenario("word backward", "one, two three", 9, "2b"),
  scenario("word end", "one, two three", 0, "2e"),
  scenario("WORD forward", "one,two three", 0, "W"),
  scenario("WORD backward", "one,two three", 8, "B"),
  scenario("WORD end", "one,two three", 0, "E"),
  scenario("line start", "  one two", 5, "0"),
  scenario("first nonblank", "  one two", 5, "^"),
  scenario("line end", "one\ntwo\nthree", 0, "$"),
  scenario("counted line end", "one\ntwo\nthree", 0, "2$"),
  scenario("counted first line", "one\ntwo\nthree", 0, "2gg"),
  scenario("counted last line", "one\ntwo\nthree", 0, "2G"),
  scenario("last line", "one\ntwo\nthree", 0, "G"),
  scenario("unicode motion", "a😀éz", 0, ["l", "l", "h"]),
  scenario("combining motion", "ae\u0301z", 0, ["l", "l", "h"]),
  scenario("combining Visual", "ae\u0301z", 1, ["v", "y"]),
  scenario("delete word", "one two three", 0, "dw"),
  scenario("delete to word end", "one two", 0, "de"),
  scenario("delete backward", "abc", 1, "dh"),
  scenario("delete forward", "abc", 1, "dl"),
  scenario("delete line end", "one two\nnext", 4, "d$"),
  scenario("delete line start", "one two", 4, "d0"),
  scenario("delete line", "one\ntwo\nthree", 4, "dd"),
  scenario("delete final line", "one\ntwo", 4, "dd"),
  scenario("delete downward", "one\ntwo\nthree", 0, "dj"),
  scenario("delete upward", "one\ntwo\nthree", 4, "dk"),
  scenario("operator count", "one two three four", 0, "2dw"),
  scenario("motion count", "one two three four", 0, "d2w"),
  scenario("multiplied counts", "one two three four five six seven", 0, "2d3w"),
  scenario("delete character", "a😀bc", 1, "x"),
  scenario("counted delete character", "abcdef", 1, "3x"),
  scenario("yank word", "one two", 0, "yiw"),
  scenario("yank line and put", "one\ntwo", 0, ["yy", "p"]),
  scenario("inner word", "one two three", 5, "diw"),
  scenario("around word", "one two three", 5, "daw"),
  scenario("inner WORD", "one,two three", 3, "diW"),
  scenario("around WORD", "one,two three", 3, "daW"),
  scenario("inner parentheses", "call(a + b)", 7, "di("),
  scenario("around parentheses", "call(a + b)", 7, "da("),
  scenario("nested parentheses", "((a)(x))", 5, "2di("),
  scenario("inner brackets", "a[b c]d", 3, "di["),
  scenario("around braces", "a{b c}d", 3, "da{"),
  scenario("inner double quotes", 'say "hello" now', 7, 'di"'),
  scenario("inner single quotes", "say 'hello' now", 7, "di'"),
  scenario("inner backticks", "say `hello` now", 7, "di`"),
  scenario("change word", "one two", 0, "cwX<Esc>"),
  scenario("change final word character", "one two", 2, "cwX<Esc>"),
  scenario("change line", "one\ntwo\nthree", 4, "ccX<Esc>"),
  scenario("insert undo", "abc", 0, ["iXY<Esc>", "u"]),
  scenario(
    "insert undo redo",
    "abc",
    0,
    ["iXY<Esc>", "u", "<C-r>"],
    "redo restores the pre-undo cursor instead of edit start"
  ),
  scenario("append", "abc", 0, "aX<Esc>"),
  scenario("insert nonblank", "  abc", 4, "IX<Esc>"),
  scenario("append line end", "abc", 0, "AX<Esc>"),
  scenario("open below", "  abc", 2, "oX<Esc>"),
  scenario("open above", "  abc", 2, "OX<Esc>"),
  scenario("visual character", "abcdef", 1, ["vll", "y"]),
  scenario("visual checkpoints", "abcdef", 1, ["v", "l", "h", "<Esc>"]),
  scenario("unicode Visual selection", "a😀éz", 1, ["v", "l", "y"]),
  scenario("visual backward", "abcdef", 4, ["vhh", "y"]),
  scenario("visual line", "one\ntwo\nthree", 1, ["Vj", "y"]),
  scenario("visual delete", "abcdef", 1, "vlld"),
  scenario("visual change", "abcdef", 1, "vllcX<Esc>"),
  scenario("delete word at newline", "one two\nthree", 4, "dw"),
  scenario("yank word at newline", "one two\nthree", 4, "yw"),
  scenario("word stops on blank line", "one\n\ntwo", 0, "w"),
  scenario(
    "Space crosses newline",
    "ab\ncd",
    1,
    "<Space>",
    "Space does not follow Neovim whichwrap defaults"
  ),
  scenario(
    "Backspace crosses newline",
    "ab\ncd",
    3,
    "<BS>",
    "Backspace does not follow Neovim whichwrap defaults"
  ),
  scenario(
    "gg preserves column",
    "  one\n  two",
    10,
    "gg",
    "line jump ignores Neovim startofline default"
  ),
  scenario("quote ahead", 'say "hello" now', 0, 'yi"'),
  scenario("parentheses ahead", "call(one)", 0, "yi("),
  scenario("around quote whitespace", 'a "hello" next', 4, 'da"'),
  scenario("counted inner word", "one two three", 0, "2yiw"),
  scenario("counted quote", 'a "hello" next', 4, '2yi"'),
  scenario("counted insert", "abc", 0, "2iX<Esc>"),
  scenario("counted open", "abc", 0, "2o<Esc>"),
  scenario("visual x", "abc\ndef\nghi", 1, "Vx"),
  scenario("visual put", "abcdef", 1, "yiwvlp"),
  scenario("find forward", "a,b,c", 0, "2f,"),
  scenario("find backward", "a,b,c", 4, "F,"),
  scenario("till forward", "a,b,c", 0, "2t,"),
  scenario("till backward", "a,b,c", 4, "2T,"),
  scenario("find repeat", "a,b,c", 0, "f,;"),
  scenario("find reverse", "a,b,c", 0, "f,;,"),
  scenario("delete till", "hello, world", 0, "dt,"),
  scenario("paragraph motion", "first\n\nsecond", 0, "}"),
  scenario("paragraph object", "first\nline\n\nsecond", 0, "dip"),
  scenario("around paragraph", "first\nline\n\nsecond", 0, "dap"),
  scenario("match delimiter", "call(one)", 4, "%"),
  scenario("previous word end", "one two", 4, "ge"),
  scenario("delete end shortcut", "one two", 4, "D"),
  scenario("change end shortcut", "one two", 4, "CX<Esc>"),
  scenario("delete backward shortcut", "abc", 1, "X"),
  scenario("substitute character", "abc", 1, "sX<Esc>"),
  scenario("substitute line", "one\ntwo", 0, "SX<Esc>"),
  scenario("Neovim Y default", "one two", 4, "Y"),
  scenario("replace character", "abc", 1, "rX"),
  scenario("replace mode", "abc", 0, "RXY<Esc>", "R missing"),
  scenario("join lines", "one\ntwo", 0, "J"),
  scenario("join without space", "one\ntwo", 0, "gJ"),
  scenario("toggle case", "Abc", 0, "~"),
  scenario("uppercase word", "one two", 0, "gUiw"),
  scenario("dot repeat", "one two three", 0, ["dw", "."]),
  scenario("swap Visual endpoint", "abcdef", 1, "vllo"),
  scenario("reselect Visual", "abcdef", 1, ["vll<Esc>", "gv"]),
  {
    ...scenario("put before", "X", 0, "P"),
    seed: { '"': { text: "one", linewise: false } },
  },
  {
    ...scenario("counted put", "X", 0, "2p"),
    seed: { '"': { text: "one", linewise: false } },
  },
  scenario("named register", "one two", 0, ['"ayiw', 'w"ap']),
  scenario("black-hole delete", "one two", 0, ["yiw", '"_dw', "p"]),
]

// Remaining motions from the review, including their ordinary operator compositions.
for (const [name, text, cursor, keys, gap] of [
  ["paragraph backward", "first\n\nsecond", 10, "{"],
  ["previous WORD end", "one,two three", 8, "gE"],
  ["next nonblank line", "  one\n    two\n three", 3, "+"],
  ["previous nonblank line", "  one\n    two\n three", 12, "-"],
  ["Enter motion", "  one\n    two", 3, "<CR>", "Enter nonblank motion missing"],
  ["counted nonblank line", "  one\n    two\n three", 3, "2_"],
  ["last nonblank", "one two   ", 0, "g_"],
  ["column motion", "abcdef", 0, "4|"],
  ["sentence forward", "First sentence.  Second sentence!  Third.", 0, ")"],
  ["sentence backward", "First sentence.  Second sentence!  Third.", 25, "("],
  ["delete paragraph motion", "first\nline\n\nsecond", 0, "d}"],
  ["yank previous word end", "one two", 5, "yge"],
  ["delete matching delimiter", "call(one)", 4, "d%"],
  ["counted percent line", "one\ntwo\nthree\nfour", 0, "50%"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys, gap))

// Text objects: prose, markup, all existing delimiters, and Vim-specific whitespace rules.
for (const [name, text, cursor, keys, gap] of [
  ["inner sentence", "First sentence.  Second sentence!  Third.", 20, "dis"],
  ["around sentence", "First sentence.  Second sentence!  Third.", 20, "das"],
  ["inner angle brackets", "a<hello>b", 4, "di<lt>"],
  ["around angle brackets", "a<hello>b", 4, "da>"],
  ["inner tag", "<p>hello</p>", 5, "dit", "tag objects missing"],
  ["around tag", "<p>hello</p>", 5, "dat", "tag objects missing"],
  ["nested tag", "<p><b>hello</b></p>", 8, "2dit", "tag objects missing"],
  ["counted paragraph object", "one\n\ntwo\n\nthree", 0, "2dip"],
  ["Visual paragraph object", "one\nline\n\ntwo", 1, ["vip", "y"]],
  ["empty inner word", "", 0, "yiw", undefined],
  ["inner whitespace word", "one   two", 4, "yiw", undefined],
  ["counted whitespace word", "one   two", 4, "2yiw", undefined],
  ["quote escape", String.raw`say "a\"b" now`, 7, 'yi"', undefined],
  ["nested braces", "{a {b} c}", 4, "2yi{", undefined],
  ["nested brackets", "[a [b] c]", 4, "2ya[", undefined],
  ["empty parentheses change", "call()", 5, "ci(X<Esc>", undefined],
  ["around word at line end", "one two\nnext", 4, "daw", undefined],
  ["counted around word", "one two three", 0, "2yaw", undefined],
  ["counted inner WORD", "one,two three four", 0, "2yiW"],
  ["Visual repeated word object", "one two three", 0, ["viw", "iw", "y"]],
] as const)
  neovimCases.push(
    scenario(name, text, cursor, [...(typeof keys === "string" ? [keys] : keys)], gap)
  )

// Character finds: direction, repeats, counts, failure, spaces, Unicode and Visual/operator mode.
for (const [name, text, cursor, keys] of [
  ["find absent character", "abc", 0, "fz"],
  ["find space", "one two three", 0, "f<Space>"],
  ["till space", "one two three", 0, "t<Space>"],
  ["find Unicode", "aébéz", 0, "2fé"],
  ["find emoji", "a😀b😀z", 0, "2f😀"],
  ["find backwards count", "a,b,c,d", 6, "2F,"],
  ["find repeat count", "a,b,c,d", 0, "f,2;"],
  ["find repeated till", "a,b,c,d", 0, "t,;"],
  ["reverse find repeat", "a,b,c,d", 6, "F,;"],
  ["failed find then repeat", "a,b,c", 0, "f,fx;"],
  ["delete find forward", "a,b,c", 0, "df,"],
  ["delete find backward", "a,b,c", 4, "dF,"],
  ["delete till backward", "a,b,c,d", 6, "d2T,"],
  ["change find", "one,two", 0, "cf,X<Esc>"],
  ["yank find", "one,two", 0, "yf,"],
  ["find multiplied count", "a,b,c,d,e", 0, "2d2f,"],
  ["Visual find", "one,two,three", 0, ["vf,", "y"]],
  ["Visual backwards find", "one,two,three", 8, ["vF,", "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))

// Edit shortcuts, case/indent/format operators, and counts.
for (const [name, text, cursor, keys, gap] of [
  ["counted delete end", "one\ntwo\nthree", 1, "2D"],
  ["counted change end", "one\ntwo\nthree", 1, "2CX<Esc>"],
  ["counted backward delete", "abcdef", 4, "2X"],
  ["counted substitute", "abcdef", 1, "3sX<Esc>"],
  ["counted substitute line", "one\ntwo\nthree", 0, "2SX<Esc>"],
  ["counted Neovim Y", "one\ntwo\nthree", 1, "2Y"],
  ["counted replacement", "abcdef", 1, "3rX"],
  ["replace with space", "abc", 1, "r<Space>"],
  ["replace Unicode", "a😀b", 1, "ré"],
  ["replace newline", "abcd", 1, "r<CR>"],
  ["replace mode checkpoints", "abcdef", 1, ["R", "XY", "<BS>", "<Esc>"], "R missing"],
  ["counted replace mode", "abcdef", 0, "2RXY<Esc>", "R missing"],
  ["lowercase operator", "ONE Two", 0, "guiw"],
  ["toggle-case operator", "One Two", 0, "g~iw"],
  ["uppercase line", "one two\nthree", 1, "gUU"],
  ["counted toggle case", "AbCd", 0, "3~"],
  ["indent operator", "one\ntwo\nthree", 0, ">j"],
  ["indent line", "one\ntwo", 0, ">>"],
  ["unindent line", "\tone\n\ttwo", 1, "<lt><lt>"],
  ["counted indent", "one\ntwo\nthree", 0, "2>>"],
  ["reindent operator", "if (x) {\nvalue();\n}", 0, "=G", "reindent operator missing"],
  ["reindent line", "if (x) {\nvalue();\n}", 9, "==", "reindent operator missing"],
  [
    "format paragraph",
    "one two three four five six seven eight nine ten ".repeat(4),
    0,
    "gqap",
    "format operators missing",
  ],
  [
    "format keep cursor",
    "one two three four five six seven eight nine ten ".repeat(4),
    15,
    "gwip",
    "format operators missing",
  ],
  ["counted join", "one\n two\nthree\nfour", 0, "3J"],
  ["counted join no space", "one\n two\nthree\nfour", 0, "3gJ"],
  ["counted append", "abc", 0, "2aX<Esc>"],
  ["counted I", "  abc", 3, "2IX<Esc>"],
  ["counted A", "abc", 0, "2AX<Esc>"],
  ["counted O", "  abc", 2, "2OX<Esc>"],
  ["insert checkpoints", "abc", 1, ["i", "XY", "<Esc>"], undefined],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys], gap))

// Visual-mode editing is distinct from Normal-mode aliases.
for (const [name, text, cursor, keys] of [
  ["Visual P", "abcdef", 1, "yiwvlP"],
  ["Visual character x", "abcdef", 1, "vllx"],
  ["Visual D", "one\ntwo\nthree", 1, "vjD"],
  ["Visual C", "one\ntwo\nthree", 1, "vjCX<Esc>"],
  ["Visual replacement", "abcdef", 1, "vllrX"],
  ["Visual uppercase", "one two", 0, "viwU"],
  ["Visual lowercase", "ONE two", 0, "viwu"],
  ["Visual toggle", "One two", 0, "viw~"],
  ["Visual indent", "one\ntwo\nthree", 0, "Vj>"],
  ["Visual unindent", "\tone\n\ttwo", 0, "Vj<lt>"],
  ["Visual join", "one\ntwo\nthree", 0, "VjJ"],
  ["Visual join no space", "one\n two\nthree", 0, "VjgJ"],
  ["Visual line endpoint", "one\ntwo\nthree", 1, ["Vj", "o", "y"]],
  ["Visual reselect after edit", "abcdef", 1, ["vlld", "gv"]],
] as const)
  neovimCases.push(
    scenario(
      name,
      text,
      cursor,
      typeof keys === "string" ? keys : [...keys],
      name === "Visual P" ||
        name === "Visual character x" ||
        name === "Visual replacement" ||
        [
          "Visual uppercase",
          "Visual lowercase",
          "Visual toggle",
          "Visual indent",
          "Visual unindent",
          "Visual join",
          "Visual join no space",
        ].includes(name) ||
        name === "Visual reselect after edit"
        ? undefined
        : "Visual editing feature missing"
    )
  )

// Dot must replay semantic edits, not stored byte ranges or keystrokes from another input.
for (const [name, text, cursor, keys] of [
  ["dot insert", "one two", 0, ["iX<Esc>", "w", "."]],
  ["dot change", "one two three", 0, ["cwX<Esc>", "w", "."]],
  ["dot replacement", "abc def", 0, ["rX", "w", "."]],
  ["dot put", "one two", 0, ["yiw", "p", "w", "."]],
  ["dot count override", "one two three four five", 0, ["dw", "2."]],
  ["dot change count", "one two three four", 0, ["2cwX<Esc>", "w", "."]],
  ["dot named register", "one two three", 0, ['"ayiw', '"ap', "w", "."]],
  ["dot repeat undo redo", "one two three", 0, ["dw", ".", "u", "<C-r>"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))

// Mark/jump and section motions; keep the jumplist local to each fixture case.
for (const [name, text, cursor, keys] of [
  ["mark exact position", "one two\nthree", 2, ["ma", "G", "`a"]],
  ["mark line position", "  one\n  two", 4, ["ma", "G", "'a"]],
  ["jump back", "one\ntwo\nthree", 0, ["G", "<C-o>"]],
  ["jump forward", "one\ntwo\nthree", 0, ["G", "<C-o>", "<C-i>"]],
  ["next section", "one\n{\ntwo\n}\n{\nthree\n}", 0, "]]"],
  ["previous section", "one\n{\ntwo\n}\n{\nthree\n}", 14, "[["],
] as const)
  neovimCases.push(
    scenario(
      name,
      text,
      cursor,
      typeof keys === "string" ? keys : [...keys],
      "mark/jump or section motion missing"
    )
  )

// Block selections record virtual columns and blockwise register width, not a fake contiguous range.
for (const [name, keys] of [
  ["block selection", ["<C-v>jl", "y"]],
  ["block delete", ["<C-v>jld"]],
  ["block change", ["<C-v>jlcX<Esc>"]],
  ["block insert", ["<C-v>jI!<Esc>"]],
  ["block append", ["<C-v>jA!<Esc>"]],
] as const)
  neovimCases.push(scenario(name, "abcd\nefgh\nijkl", 1, [...keys], "Visual block mode missing"))

const wrapped = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
for (const [name, cursor, keys, gap] of [
  ["screen row down", 2, "gj", undefined],
  ["screen row up", 25, "gk", undefined],
  ["screen row start", 25, "g0", "screen row boundary motions missing"],
  ["screen row first nonblank", 25, "g^", "screen row boundary motions missing"],
  ["screen row end", 25, "g$", "screen row boundary motions missing"],
] as const)
  neovimCases.push({
    ...scenario(name, wrapped, cursor, keys, gap),
    layout: { width: 20, height: 8 },
  })

const viewportText = Array.from(
  { length: 40 },
  (_, i) => `line${String(i + 1).padStart(2, "0")}`
).join("\n")
for (const keys of ["H", "M", "L", "<C-d>", "<C-u>", "<C-f>", "<C-b>", "zz", "zt", "zb"]) {
  neovimCases.push({
    ...scenario(
      `viewport ${keys}`,
      viewportText,
      viewportText.indexOf("line20"),
      keys,
      "viewport motion missing"
    ),
    layout: { width: 20, height: 8 },
  })
}

// Word-operator line boundaries: a single final word differs from an intentional cross-line count.
for (const [name, text, cursor, keys] of [
  ["delete whole final word on line", "one\ntwo", 0, "dw"],
  ["delete word and trailing spaces", "one two  \nnext", 4, "dw"],
  ["delete word before indented line", "one two\n  next", 4, "dw"],
  ["delete whitespace before newline", "one \nnext", 3, "dw"],
  ["delete indented word at newline", "  one\nnext", 2, "dw"],
  ["delete counted words across newline", "one\ntwo three", 0, "d2w"],
  ["delete counted final word on line", "one two\nnext", 0, "d2w"],
  ["yank counted words across newline", "one\ntwo three", 0, "y2w"],
  ["change word at newline", "one\ntwo", 0, "cwX<Esc>"],
  ["change whitespace before newline", "one \nnext", 3, "cwX<Esc>"],
  ["yank final line", "one\ntwo", 4, "yy"],
  ["change final line register", "one\ntwo", 4, "ccX<Esc>"],
  ["yank empty line and put", "", 0, ["yy", "p"]],
  ["yank word stops on blank line", "one\n\ntwo", 0, "yw"],
  ["WORD stops on blank line", "one\n\ntwo", 0, "W"],
  ["backward word stops on blank line", "one\n\ntwo", 5, "b"],
  ["backward WORD stops on blank line", "one\n\ntwo", 5, "B"],
  ["counted word over blank line", "one\n\ntwo three", 0, "2w"],
  ["word crosses ordinary newline", "one\ntwo", 0, "w"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["word crosses whitespace-only line", "one\n  \ntwo", 0, "w"],
  ["delete before whitespace-only line", "one\n  \ntwo", 0, "dw"],
  ["delete words over empty line", "one\n\ntwo", 0, "d2w"],
  ["yank words over empty line", "one\n\ntwo", 0, "y2w"],
  ["word crosses successive empty lines", "one\n\n\ntwo", 0, "3w"],
  ["backward across successive empty lines", "one\n\n\ntwo", 6, "3b"],
  ["delete final WORD at newline", "one,two\nthree", 0, "dW"],
  ["change counted words at newline", "one two\nthree", 0, "2cwX<Esc>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["backward word operator at line start", "one\ntwo", 4, "db"],
  ["backward word operator after text", "one two\nthree", 8, "db"],
  ["linewise exclusive motion after indent", "  one\n\ntwo", 2, "y2w"],
  ["characterwise exclusive motion after word", "one two\n\nthree", 4, "y2w"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["yank line keeps column", "  one\n  two", 4, "yy"],
  ["yank downward keeps column", "  one\n  two\nthree", 4, "yj"],
  ["yank upward cursor", "  one\n  two\nthree", 10, "yk"],
  ["Visual line yank cursor", "  one\n  two", 4, "Vy"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const key of ["p", "P"]) {
  for (const [name, text, cursor, selection, replacement, linewise] of [
    ["characters", "abcdef", 1, "vl", "XY", false],
    ["backward characters", "abcdef", 3, "vh", "XY", false],
    ["multiline text", "abcdef", 1, "vl", "X\nY", false],
    ["line register into characters", "abcdef", 1, "vl", "  X\n", true],
    ["line register at line start", "abc\ndef", 0, "vl", "X\n", true],
    ["line register at line end", "abc\ndef", 1, "vl", "X\n", true],
    ["line register at EOF", "abc", 1, "vl", "X\n", true],
    ["line selection", "one\ntwo\nthree", 4, "V", "X", false],
    ["line selection at EOF", "one\ntwo", 4, "V", "X", false],
    ["line selection multiline register", "one\ntwo\nthree", 4, "V", "X\nY", false],
    ["line selection line register", "one\ntwo\nthree", 4, "V", "  X\n", true],
    ["line selection line register EOF", "one\ntwo", 4, "V", "X\n", true],
    ["last selected line before empty line", "one\n", 0, "V", "X", false],
    ["select empty final line", "one\n", 4, "V", "X", false],
    ["counted replacement", "abcdef", 1, "vl2", "X", false],
    ["empty register", "abcdef", 1, "vl", "", false],
  ] as const) {
    neovimCases.push({
      ...scenario(`Visual ${key} ${name}`, text, cursor, `${selection}${key}`),
      seed: { '"': { text: replacement, linewise } },
    })
  }
  neovimCases.push({
    ...scenario(`Visual ${key} named source`, "abcdef", 1, `vl"a${key}`),
    seed: { a: { text: "XY", linewise: false } },
  })
}
for (const [name, text, cursor, keys] of [
  ["Visual x backward", "abcdef", 3, "vhhx"],
  ["Visual x undo", "abc\ndef\nghi", 1, ["Vx", "u", "<C-r>"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const key of ["p", "P"])
  for (const [name, selection, replacement] of [
    ["leading spaces characterwise", "V", "  X"],
    ["trailing newline characterwise", "V", "X\n"],
    ["multiline ending newline", "vl", "X\nY\n"],
  ] as const)
    neovimCases.push({
      ...scenario(`Visual ${key} ${name}`, "one\ntwo", 4, `${selection}${key}`),
      seed: { '"': { text: replacement, linewise: false } },
    })
for (const key of ["p", "P"])
  neovimCases.push({
    ...scenario(
      `Visual ${key} trailing newline before another line`,
      "one\ntwo\nthree",
      4,
      `V${key}`
    ),
    seed: { '"': { text: "X\n", linewise: false } },
  })
for (const [name, text, cursor, keys] of [
  ["Visual line delete cursor", "  one\n  two\nthree", 4, "Vd"],
  ["Visual line backward delete cursor", "  one\n  two\nthree", 10, "Vkd"],
  ["Visual line final delete cursor", "one\n  two", 6, "Vd"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["normal line delete cursor", "  one\n  two\nthree", 4, "dd"],
  ["normal final line delete cursor", "one\n  two", 6, "dd"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const key of ["p", "P"])
  neovimCases.push({
    ...scenario(`Visual ${key} includes final empty line`, "one\n", 0, `Vj${key}`),
    seed: { '"': { text: "X", linewise: false } },
  })
for (const key of ["p", "P"])
  neovimCases.push({
    ...scenario(
      `Visual ${key} undo redo`,
      "abcdef",
      1,
      [`vl${key}`, "u", "<C-r>"],
      "redo restores the pre-undo cursor instead of edit start"
    ),
    seed: { '"': { text: "XY", linewise: false } },
  })
for (const key of ["p", "P"])
  neovimCases.push({
    ...scenario(`Visual ${key} undo cursor`, "abcdef", 1, [`vl${key}`, "u"]),
    seed: { '"': { text: "XY", linewise: false } },
  })

for (const [name, text, cursor, keys] of [
  ["D at last character", "abc\nnext", 2, "D"],
  ["D at empty line", "one\n\nnext", 4, "D"],
  ["counted D from empty line", "one\n\nnext\nlast", 4, "2D"],
  ["D across terminal newline", "one\ntwo\n", 1, "3D"],
  ["C at empty line", "one\n\nnext", 4, "CX<Esc>"],
  ["C at final character", "abc", 2, "CX<Esc>"],
  ["X at line start", "one\ntwo", 4, "X"],
  ["X does not cross line start", "one\ntwo", 5, "9X"],
  ["X deletes a grapheme", "a😀b", 3, "X"],
  ["s at empty line", "one\n\nnext", 4, "sX<Esc>"],
  ["s does not cross line end", "one\nnext", 1, "9sX<Esc>"],
  ["S preserves indent", "  one\nnext", 4, "SX<Esc>"],
  ["counted S preserves indent", "  one\n  two\nnext", 4, "2SX<Esc>"],
  ["S on final empty line", "one\n", 4, "SX<Esc>"],
  ["Y does not yank the whole line", "one two", 4, "Y"],
  ["Y at empty line", "one\n\nnext", 4, "Y"],
  ["Y named register", "one two", 4, '"aY'],
  ["D black hole", "one two", 4, 'yiw"_D'],
  ["C edit undo", "one two", 4, ["CX<Esc>", "u"]],
  ["s edit undo", "abcdef", 2, ["2sXY<Esc>", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["d dollar empty line", "one\n\nnext", 4, "d$"],
  ["c dollar empty line", "one\n\nnext", 4, "c$X<Esc>"],
  ["y dollar empty line", "one\n\nnext", 4, "y$"],
  ["d dollar counted empty line", "one\n\nnext\nlast", 4, "d2$"],
  ["c dollar counted empty line", "one\n\nnext\nlast", 4, "c2$X<Esc>"],
  ["y dollar counted empty line", "one\n\nnext\nlast", 4, "y2$"],
  ["d dollar reaches final empty line", "one\ntwo\n", 1, "d3$"],
  ["cc final empty line", "one\n", 4, "ccX<Esc>"],
  ["cc preserves indent", "  one\nnext", 4, "ccX<Esc>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["d dollar ends at empty interior line", "one\n\nnext", 0, "d2$"],
  ["y dollar ends at empty interior line", "one\n\nnext", 0, "y2$"],
  ["c dollar ends at empty interior line", "one\n\nnext", 0, "c2$X<Esc>"],
  ["d dollar ends at final empty line", "one\n", 0, "d2$"],
  ["y dollar ends at final empty line", "one\n", 0, "y2$"],
  ["d dollar at final empty line", "one\n", 4, "d$"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["line delete clamps shorter line", "longword\nx\nlast", 6, "dd"],
  ["line yank clamps shorter line", "x\nlongword", 8, "yk"],
  ["line delete clamps empty line", "longword\n\nlast", 6, "dd"],
  ["delete full lines from nonblank", "  one\n  two\nlast", 2, "d2$"],
  ["change full lines stays characterwise", "  one\n  two\nlast", 2, "c2$X<Esc>"],
  ["yank full lines stays characterwise", "  one\n  two\nlast", 2, "y2$"],
  ["delete suffix across lines stays characterwise", "one two\nnext\nlast", 4, "d2$"],
  ["S preserves tab indent", "\tone\nnext", 2, "SX<Esc>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["X at start preserves register", "abc", 0, "X"],
  ["D empty preserves register", "one\n\nnext", 4, "D"],
  ["Y empty preserves register", "one\n\nnext", 4, "Y"],
  ["C empty preserves register", "one\n\nnext", 4, "CX<Esc>"],
  ["s empty preserves register", "one\n\nnext", 4, "sX<Esc>"],
] as const)
  neovimCases.push({
    ...scenario(name, text, cursor, keys),
    seed: { '"': { text: "kept", linewise: false } },
  })
neovimCases.push({
  ...scenario("cl empty line register", "one\n\nnext", 4, "clX<Esc>"),
  seed: { '"': { text: "kept", linewise: false } },
})

for (const [name, text, cursor, keys] of [
  ["inner word count three", "one two three", 0, "3yiw"],
  ["inner WORD count three", "one,two three four", 0, "3yiW"],
  ["around whitespace word", "one   two three four", 4, "yaw"],
  ["counted around whitespace word", "one   two three four", 4, "2yaw"],
  ["inner word punctuation count", "one,two", 0, "2yiw"],
  ["inner word from punctuation", "one,two", 3, "2yiw"],
  ["inner word count across newline", "one\ntwo", 0, "2yiw"],
  ["inner word whitespace across newline", "one\n  two", 3, "yiw"],
  ["around word across newline", "one\ntwo three", 0, "2yaw"],
  ["inner quotes count three", 'a "one" b "two"', 4, '3yi"'],
  ["around quotes ignores count", 'a "one" b "two"', 4, '3ya"'],
  ["quote before cursor", 'a "one" tail', 9, 'yi"'],
  ["quote between pairs", '"one" gap "two"', 7, 'yi"'],
  ["around quote leading whitespace", 'a  "one"x', 5, 'ya"'],
  ["around quote count whitespace", 'a  "one"  x', 5, '2ya"'],
  ["inner quote at closing delimiter", 'a "one" x', 6, 'yi"'],
  ["quote forward never crosses line", 'a\n"one"', 0, 'yi"'],
  ["paren forward beyond current line", "call\n(one)", 0, "yi("],
  ["counted paren forward", "call((one))", 0, "2yi("],
  ["bracket forward", "before [one] after", 0, "yi["],
  ["brace forward", "before {one} after", 0, "yi{"],
  ["empty paren forward change", "call()", 0, "ci(X<Esc>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["inner word count with newline indent", "one\n  two", 0, "2yiw"],
  ["inner word count trailing space newline", "one \ntwo", 0, "2yiw"],
  ["inner word count empty line", "one\n\ntwo", 0, "2yiw"],
  ["inner word count tabs", "one\t two", 0, "2yiw"],
  ["paren forward count siblings", "call(one) (two)", 0, "2yi("],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["Visual repeated WORD", "one,two three four", 0, ["viW", "iW", "y"]],
  ["Visual word expands backward", "one two three", 8, ["vhh", "iw", "y"]],
  ["Visual around word expands", "one two three", 0, ["vaw", "aw", "y"]],
  ["Visual word to boundary", "one two three", 0, ["vl", "iw", "y"]],
  ["Visual word backward to boundary", "one two three", 6, ["vh", "iw", "y"]],
  ["Visual counted inner word", "one two three", 0, ["viw", "2iw", "y"]],
  ["Visual counted backward word", "one two three four", 14, ["vhh", "2iw", "y"]],
  ["Visual inner quotes repeated", 'a "one" b "two"', 4, ['vi"', 'i"', "y"]],
  ["Visual around quotes repeated", 'a "one" b "two"', 4, ['va"', 'a"', "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["Visual around word backward", "one two three four", 14, ["vhh", "aw", "y"]],
  ["Visual repeated around word backward", "one two three four", 14, ["vhh", "aw", "aw", "y"]],
  ["Visual counted around word backward", "one two three four", 14, ["vhh", "2aw", "y"]],
  ["Visual inner quotes repeated twice", 'a "one" b "two"', 4, ['vi"', 'i"', 'i"', "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["forward nested count skips siblings", "call((a)(b))", 0, "3yi("],
  ["forward nested count depth three", "call(((a)))", 0, "3yi("],
  ["unmatched quote after closed pair", '"one" gap "tail', 7, 'yi"'],
  ["Visual quote stops at last pair", 'a "one" b "two"', 4, ['va"', 'a"', 'a"', "y"]],
  ["Visual inner quote backwards", 'a "one" b "two"', 5, ["vh", 'i"', "y"]],
  ["Visual around quote backwards", 'a "one" b "two"', 5, ["vh", 'a"', "y"]],
  ["word object switches line Visual", "one two\nthree", 1, ["V", "iw", "y"]],
  ["quote object switches line Visual", 'a "one" b "two"', 4, ["V", 'i"', "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, cursor, keys] of [
  ["Visual inner quote backward partial", 4, ["vh", 'i"', "y"]],
  ["Visual around quote backward repeated", 13, ["vh", 'a"', 'a"', "y"]],
] as const)
  neovimCases.push(scenario(name, 'a "one" b "two"', cursor, [...keys]))

for (const [name, text, cursor, keys] of [
  ["repeat find without memory", "abc", 1, ";"],
  ["reverse find without memory", "abc", 1, ","],
  ["find cannot cross newline", "abc\nx", 0, "fx"],
  ["backward find cannot cross newline", "x\nabc", 3, "Fx"],
  ["find punctuation target", "a;b;c", 0, "f;"],
  ["find digit target", "a0b0c", 0, "f0"],
  ["find operator character target", "abdcde", 0, "dfd"],
  ["find uppercase target", "aFbFc", 0, "fF"],
  ["find skips current character", "xaxb", 0, "fx"],
  ["find exact count failure", "a,b,c", 0, "3f,"],
  ["find failure cancels delete", "abc", 0, "dfz"],
  ["find Escape cancels delete", "abc", 0, "df<Esc>"],
  ["find Escape does not replace memory", "a,b,c", 0, ["f,", "f<Esc>", ";"]],
  ["find failure replaces memory", "a,b,c", 0, ["f,", "fx", ";"]],
  ["reverse repeat preserves direction", "a,b,c,d", 0, ["f,", ";", ",", ";"]],
  ["till repeat skips adjacent", "a,b,c,d", 0, ["t,", ";", ";"]],
  ["till counted repeat includes adjacent", "a,b,c,d", 0, ["t,", "2;"]],
  ["backward till repeat skips adjacent", "a,b,c,d", 6, ["T,", ";", ";"]],
  ["reverse till repeat", "a,b,c,d", 0, ["t,", ";", ","]],
  ["delete till adjacent", "a,b", 0, "dt,"],
  ["delete backward find to column zero", "a,b,c", 4, "dFa"],
  ["delete backward till adjacent", "a,b", 2, "dT,"],
  ["yank backward till", "a,b,c,d", 6, "y2T,"],
  ["change till space", "one two three", 0, "ct<Space>X<Esc>"],
  ["repeat find as operator motion", "a,b,c,d", 0, ["f,", "d;"]],
  ["find failed Visual selection unchanged", "abcdef", 1, ["vll", "fz", "y"]],
  ["find target v keeps Visual mode", "abvcd", 0, ["vfv", "y"]],
  ["till Visual selection", "one,two,three", 0, ["vt,", "y"]],
  ["Visual repeat find", "a,b,c,d", 0, ["vf,", ";", "y"]],
  ["find consumes literal space", "abc def", 0, "df<Space>"],
  ["find combining character", "ae\u0301be\u0301z", 0, "2fe\u0301"],
  ["find base of combining character", "ae\u0301z", 0, "fe"],
  ["find ZWJ emoji", "a👩‍💻b👩‍💻z", 0, "2f👩‍💻"],
  ["delete find emoji", "a😀b😀z", 0, "2df😀"],
  ["backward till emoji", "a😀b😀z", 7, "2T😀"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
neovimCases.push({
  ...scenario("failed find clears register prefix", "abc", 0, '"afxp'),
  seed: { a: { text: "XY", linewise: false } },
})
for (const [name, text, cursor, keys] of [
  ["find tab", "one\ttwo\tthree", 0, "f<Tab>"],
  ["find escaped quote target", 'a"b"c', 0, 'f"'],
  ["find backslash target", String.raw`a\b\c`, 0, "f<Bslash>"],
  ["find left angle target", "a<b<c", 0, "f<lt>"],
  ["Visual Escape cancels find", "abcdef", 1, ["vll", "f<Esc>"]],
  ["Visual till reverses endpoint", "a,b,c,d", 4, ["vT,", ",", "y"]],
  ["find failure preserves register", "abc", 0, "yiwfz"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))

for (const [name, text, cursor, keys] of [
  ["paragraph forward from middle", "one\ntwo\n\nthree\nfour\n\nfive", 5, "}"],
  ["paragraph forward from separator", "one\n\n\nthree\nfour\n\nfive", 4, "}"],
  ["paragraph backward from middle", "one\ntwo\n\nthree\nfour\n\nfive", 12, "{"],
  ["paragraph backward from separator", "one\n\n\nthree\nfour\n\nfive", 5, "{"],
  ["paragraph forward at start of line", "one\ntwo\n\nthree", 0, "}"],
  ["paragraph backward at first line", "one\ntwo", 2, "{"],
  ["paragraph forward to EOF", "one\ntwo", 0, "}"],
  ["paragraph forward at EOF", "one\ntwo", 6, "}"],
  ["paragraph backward from final text", "one\ntwo", 6, "{"],
  ["paragraph whitespace line is not a boundary", "one\n \nthree\n\nfour", 0, "}"],
  ["paragraph at terminal newline", "one\n", 0, "}"],
  ["paragraph counted forward", "one\n\ntwo\n\nthree", 0, "2}"],
  ["paragraph counted backward", "one\n\ntwo\n\nthree", 12, "2{"],
  ["delete paragraph forward", "one\ntwo\n\nthree", 0, "d}"],
  ["delete partial paragraph forward", "one\ntwo\n\nthree", 1, "d}"],
  ["delete paragraph backward", "one\ntwo\n\nthree", 12, "d{"],
  ["delete paragraph to EOF", "one\ntwo", 1, "d}"],
  ["yank paragraph to EOF", "one\ntwo", 0, "y}"],
  ["paragraph change", "one\ntwo\n\nthree", 0, "c}X<Esc>"],
  ["paragraph Visual motion", "one\ntwo\n\nthree", 0, ["v}", "y"]],
  ["paragraph Visual backward", "one\ntwo\n\nthree", 12, ["v{", "y"]],
  ["paragraph macro boundary", "one\n.IP item\ntwo\n\nthree", 0, "}"],
  ["paragraph section boundary", "one\n.SH title\ntwo\n\nthree", 0, "}"],
  ["paragraph ignores brace section", "one\n{\ntwo\n\nthree", 0, "}"],
  ["paragraph form feed boundary", "one\n\fheading\ntwo\n\nthree", 0, "}"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["inner paragraph yank", "one\ntwo\n\nthree", 5, "yip"],
  ["around paragraph yank", "one\ntwo\n\nthree", 5, "yap"],
  ["inner paragraph blank separator", "one\n\n\nthree", 4, "yip"],
  ["around paragraph blank separator", "one\n\n\nthree", 4, "yap"],
  ["counted inner paragraph", "one\n\ntwo\n\nthree", 0, "2yip"],
  ["counted around paragraph", "one\n\ntwo\n\nthree", 0, "2yap"],
  ["counted inner paragraph blank", "one\n\ntwo\n\nthree", 4, "2yip"],
  ["counted around paragraph blank", "one\n\ntwo\n\nthree", 4, "2yap"],
  ["inner paragraph whitespace separator", "one\n \n\t\nthree", 5, "yip"],
  ["around paragraph whitespace separator", "one\n \n\t\nthree", 5, "yap"],
  ["around last paragraph leading blanks", "one\n\nthree", 6, "yap"],
  ["around last paragraph at buffer start", "one\ntwo", 1, "yap"],
  ["inner paragraph delete EOF", "one\n\nthree", 6, "dip"],
  ["around paragraph delete EOF", "one\n\nthree", 6, "dap"],
  ["inner paragraph change indent", "  one\n  two\n\nthree", 3, "cipX<Esc>"],
  ["around paragraph change", "one\ntwo\n\nthree", 3, "capX<Esc>"],
  ["paragraph Visual inner", "one\ntwo\n\nthree", 5, ["vip", "y"]],
  ["paragraph Visual around", "one\ntwo\n\nthree", 5, ["vap", "y"]],
  ["paragraph Visual repeated inner", "one\ntwo\n\nthree\nfour\n\nfive", 0, ["vip", "ip", "y"]],
  ["paragraph Visual repeated around", "one\ntwo\n\nthree\nfour\n\nfive", 0, ["vap", "ap", "y"]],
  ["paragraph Visual extends backward", "one\ntwo\n\nthree\nfour\n\nfive", 20, ["vkk", "ip", "y"]],
  ["paragraph macro inner object", "one\n.IP item\ntwo\n\nthree", 14, "yip"],
  ["paragraph macro around object", "one\n.IP item\ntwo\n\nthree", 14, "yap"],
  ["paragraph inner empty buffer", "", 0, "yip"],
  ["paragraph around empty buffer", "", 0, "yap"],
  ["paragraph count beyond end", "one\n\ntwo", 0, "9yap"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  [
    "paragraph Visual partial anchor forward",
    "one\ntwo\n\nthree\nfour\n\nfive",
    1,
    ["vj", "ip", "y"],
  ],
  [
    "paragraph Visual partial anchor backward",
    "one\ntwo\n\nthree\nfour\n\nfive",
    12,
    ["vk", "ip", "y"],
  ],
  ["paragraph Visual around backward", "one\ntwo\n\nthree\nfour\n\nfive", 12, ["vk", "ap", "y"]],
  ["paragraph inner final empty line", "one\n", 4, "yip"],
  ["paragraph around final empty line", "one\n", 4, "yap"],
  ["paragraph inner before final empty line", "one\n", 0, "yip"],
  ["paragraph around before final empty line", "one\n", 0, "yap"],
  ["paragraph Visual around final empty", "one\n", 0, ["vap", "y"]],
  ["paragraph only blanks", "\n\n", 0, "yip"],
  ["paragraph only blanks around", "\n\n", 0, "yap"],
  ["paragraph Visual repeated blank", "one\n\nthree", 4, ["vip", "ip", "y"]],
  ["paragraph count too far motion", "one\n\ntwo", 0, "9}"],
  ["paragraph backward macro boundary", "one\n.IP item\ntwo", 14, "{"],
  ["paragraph short P macro", "one\n.P\ntwo", 0, "}"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["paragraph delete final empty line", "one\n", 4, "dip"],
  ["paragraph change final empty line", "one\n", 4, "cipX<Esc>"],
  ["paragraph delete terminal blank group", "one\n\n", 4, "dip"],
  ["paragraph change terminal blank group", "one\n\n", 4, "cipX<Esc>"],
  ["paragraph delete all terminal lines", "one\n", 0, "dap"],
  ["paragraph change all terminal lines", "one\n", 0, "capX<Esc>"],
  ["paragraph Visual terminal delete", "one\n", 0, "vapd"],
  ["paragraph whitespace-only boundary", "one\n  \ntwo", 0, "yip"],
  ["paragraph Visual counted inner", "one\n\ntwo\n\nthree\n\nfour", 0, ["vip", "2ip", "y"]],
  ["paragraph Visual counted backward", "one\n\ntwo\n\nthree\n\nfour", 17, ["vkk", "2ap", "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["paragraph Visual saturates count forward", "one\ntwo\n\nthree\nfour", 0, ["vip", "9ip", "y"]],
  ["paragraph Visual saturates count backward", "one\ntwo\n\nthree\nfour", 17, ["vkk", "9ap", "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))

for (const [name, text, cursor, keys] of [
  ["previous word end from middle", "one two three", 5, "ge"],
  ["previous word end from boundary", "one two three", 4, "ge"],
  ["previous word end from space", "one two three", 3, "ge"],
  ["previous word end counted", "one two three", 10, "2ge"],
  ["previous WORD end punctuation", "one,two three", 10, "gE"],
  ["previous word end punctuation", "one,two three", 10, "ge"],
  ["previous word end blank line", "one\n\ntwo", 5, "ge"],
  ["previous word end second blank", "one\n\n\ntwo", 6, "2ge"],
  ["previous word end at BOF", "abc", 0, "ge"],
  ["delete previous word end", "one two", 5, "dge"],
  ["delete previous word end BOF", "abc", 0, "dge"],
  ["yank previous WORD end", "one,two three", 10, "ygE"],
  ["change previous word end", "one two", 5, "cgeX<Esc>"],
  ["Visual previous word end", "one two three", 10, ["vge", "y"]],
  ["next first nonblank", "  one\n\ttwo\n three", 4, "+"],
  ["previous first nonblank", "  one\n\ttwo\n three", 9, "-"],
  ["counted first nonblank", "one\n two\n  three", 1, "2+"],
  ["underscore current line", "  one\n two\nthree", 4, "_"],
  ["underscore counted line", "  one\n two\n  three", 4, "3_"],
  ["next first nonblank empty line", "one\n\n two", 0, "+"],
  ["next first nonblank at EOF", "one", 2, "+"],
  ["previous first nonblank at BOF", "one", 2, "-"],
  ["counted first nonblank beyond EOF", "one\n  two", 0, "9+"],
  ["delete next first nonblank", "one\n two\nthree", 1, "d+"],
  ["delete next first nonblank at EOF", "one", 1, "d+"],
  ["delete underscore", "one\n two", 1, "d_"],
  ["yank previous first nonblank", " one\n  two", 7, "y-"],
  ["last nonblank trims spaces", "one   \nnext", 0, "g_"],
  ["last nonblank trims tabs", "one\t \nnext", 0, "g_"],
  ["last nonblank all blanks", " \t \nnext", 2, "g_"],
  ["last nonblank empty line", "one\n\nnext", 4, "g_"],
  ["last nonblank counted", "one\n two  \n three  ", 0, "3g_"],
  ["delete last nonblank", "one   ", 0, "dg_"],
  ["bar default first column", "one two", 5, "<Bar>"],
  ["bar counted column", "one two", 0, "5<Bar>"],
  ["bar clamps end of line", "one\nnext", 0, "99<Bar>"],
  ["bar tab cells", "a\tbcd", 0, "5<Bar>"],
  ["bar beyond tab", "a\tbcd", 0, "9<Bar>"],
  ["bar wide cells", "a界b", 0, "3<Bar>"],
  ["bar beyond wide character", "a界b", 0, "4<Bar>"],
  ["bar emoji cells", "a😀b", 0, "4<Bar>"],
  ["bar combining cells", "ae\u0301b", 0, "3<Bar>"],
  ["bar preferred column", "abcde\nx\nabcde", 0, ["4<Bar>", "j", "j"]],
  ["delete to bar column", "abcdef", 1, "d4<Bar>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["yank underscore keeps column", "one\n two", 1, "y_"],
  ["delete previous nonblank column", " one\n  two\nabcdefgh", 8, "d-"],
  ["yank current underscore from indent", "  one\n two", 4, "y_"],
  ["yank counted underscore", "  one\n two\nthree", 4, "y2_"],
  [
    "bar after screen motion",
    "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz",
    0,
    ["gj", "3<Bar>"],
  ],
] as const)
  neovimCases.push({
    ...scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]),
    ...(name === "bar after screen motion" ? { layout: { width: 20, height: 8 } } : {}),
  })
for (const [name, text, cursor, keys] of [
  ["previous word end punctuation boundary", "one,two", 5, "ge"],
  ["previous WORD end skips punctuation", "one,two", 5, "gE"],
  ["previous word end count from first word", "abc def", 1, "9ge"],
  ["delete previous word end count at single character", "x y", 2, "d9ge"],
  ["delete previous word end from blank boundary", "one\n\ntwo", 5, "dge"],
  ["last nonblank count beyond end", "  one", 4, "9g_"],
  ["underscore count beyond end", "  one", 4, "9_"],
  ["delete underscore count beyond end", "  one", 4, "d9_"],
  ["last nonblank final empty line", "one\n", 0, "2g_"],
  ["bar backwards inclusive boundary", "abcdef", 4, "d2<Bar>"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const [name, text, cursor, keys] of [
  ["replace character count", "abcdef", 1, "3rX"],
  ["replace last character", "abc", 2, "rX"],
  ["replace count cannot cross newline", "abc\ndef", 1, "3rX"],
  ["replace count cannot exceed EOF", "abc", 1, "3rX"],
  ["replace on empty line", "one\n\nnext", 4, "rX"],
  ["replace on empty buffer", "", 0, "rX"],
  ["replace middle with space", "abc", 1, "r<Space>"],
  ["replace with tab", "abc", 1, "r<Tab>"],
  ["replace with punctuation target", "abc", 1, "r;"],
  ["replace with digit", "abc", 1, "r0"],
  ["replace with emoji", "abcd", 1, "2r😀"],
  ["replace over emoji", "a😀b", 1, "rX"],
  ["replace over composing character", "ae\u0301b", 1, "rX"],
  ["replace with composing character", "abcd", 1, "2re\u0301"],
  ["replace Escape cancels", "abc", 1, "r<Esc>"],
  ["replace Enter", "abcdef", 2, "r<CR>"],
  ["replace Enter count", "abcdef", 2, "3r<CR>"],
  ["replace Enter preserves indentation", "  abcdef", 3, "r<CR>"],
  ["replace undo", "abcdef", 1, ["3rX", "u"]],
  ["replace count too large preserves register", "abc", 0, "yiw4rX"],
  ["Visual replace preserves line breaks", "one\ntwo\nthree", 1, "vjrX"],
  ["Visual replace reverse", "abcdef", 4, "vhhrX"],
  ["Visual replace linewise", "one\ntwo\nthree", 1, "VjrX"],
  ["Visual replace tab", "abc", 0, "vlr<Tab>"],
  ["Visual replace Enter", "abc", 0, "vlr<CR>"],
  ["Visual replace Enter across lines", "one\ntwo", 0, "vjr<CR>"],
  ["Visual replace Escape retains selection", "abcdef", 1, ["vll", "r<Esc>"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))
for (const [name, text, cursor, keys] of [
  ["replace Visual count ignored", "abcdef", 1, "vll9rX"],
  ["replace Visual undo cursor", "abcdef", 1, ["vllrX", "u"]],
  ["replace newline tab indentation", "\tabc", 2, "r<CR>"],
  ["replace newline count validates first", "abc", 1, "3r<CR>"],
  ["replace selected newline only", "one\n\nnext", 4, "vrX"],
  ["replace Visual on empty buffer", "", 0, "vrX"],
  ["replace register prefix does not yank", "abcdef", 1, 'yiw"arX'],
  ["replace negative count not a motion", "abc", 0, "drX"],
] as const)
  neovimCases.push(scenario(name, text, cursor, typeof keys === "string" ? keys : [...keys]))

for (const [name, text, cursor, keys] of [
  ["dot repeated delete", "one two three four", 0, ["dw", ".", "."]],
  ["dot x", "abcdef", 1, ["x", "."]],
  ["dot line delete", "one\ntwo\nthree\nfour", 1, ["dd", "."]],
  ["dot change inner word", "one two three", 0, ["ciwX<Esc>", "w", "."]],
  ["dot change line", "one\ntwo\nthree", 1, ["ccX<Esc>", "j", "."]],
  ["dot find delete", "a,b,c,d", 0, ["df,", "."]],
  ["dot find memory not overwritten", "a,b,c,d", 0, ["df,", "fc", "0", ".", ";"]],
  ["dot reverse find operator", "a,b,c,d,e", 0, ["f,", "d;", "."]],
  ["dot object delete recalculates bounds", "call(one) other(two, three)", 6, ["di(", "f(", "."]],
  ["dot insert append", "one two", 0, ["aXY<Esc>", "w", "."]],
  ["dot insert first nonblank", " one\n  two", 2, ["IX<Esc>", "j", "."]],
  ["dot insert line end", "one\ntwo", 1, ["AX<Esc>", "j", "."]],
  ["dot insert open below", "one\ntwo", 0, ["oX<Esc>", "."]],
  ["dot insert open above", "one\ntwo", 0, ["OX<Esc>", "."]],
  ["dot open with no typing", "one\ntwo", 0, ["o<Esc>", "."]],
  ["dot insert count override", "one two", 0, ["iX<Esc>", "w", "3."]],
  ["dot insert original count", "one two", 0, ["2iX<Esc>", "w", "."]],
  ["dot count override persists", "one two three four five six", 0, ["dw", "2.", "."]],
  [
    "dot operator multiplied count override",
    "one two three four five six seven eight",
    0,
    ["2d2w", "2."],
  ],
  ["dot replacement count override", "abcdefghi", 0, ["2rX", "w", "3."]],
  ["dot Visual delete", "abcdefghi", 1, ["vlld", "."]],
  ["dot Visual line delete", "one\ntwo\nthree\nfour\nfive", 0, ["Vjd", "."]],
  ["dot Visual change", "abcdefghi", 1, ["vllcX<Esc>", "l", "."]],
  ["dot Visual replace", "abcdefghi", 1, ["vllrX", "l", "."]],
  ["dot Visual put", "abcdefghi", 1, ["yl", "vllp", "."]],
  ["dot Visual put before", "abcdefghi", 1, ["yl", "vllP", "."]],
  ["dot put reads updated unnamed register", "one two three", 0, ["yiw", "p", "w", "yiw", "."]],
  ["dot named put reads updated register", "one two three", 0, ['"ayiw', '"ap', "w", '"ayiw', "."]],
  ["dot black hole delete", "one two three", 0, ["yiw", '"_dw', "."]],
  ["dot failed motion leaves last edit", "one two three", 0, ["dw", "dfz", "."]],
  ["dot canceled replacement leaves last edit", "one two three", 0, ["dw", "r<Esc>", "."]],
  ["dot yank leaves last edit", "one two three", 0, ["dw", "yiw", "."]],
  ["dot undo leaves last edit", "one two three", 0, ["dw", "u", "."]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["dot open below count override", "one\ntwo", 0, ["oX<Esc>", "3."]],
  ["dot open above count override", "one\ntwo", 0, ["OX<Esc>", "3."]],
  ["dot counted open", "one\ntwo", 0, ["2oX<Esc>", "."]],
  ["dot open above with no typing", "one\ntwo", 0, ["O<Esc>", "."]],
  ["dot change and undo one edit", "one two three four", 0, ["cwX<Esc>", "w", ".", "u"]],
  ["dot insert and undo one edit", "one two", 0, ["iXY<Esc>", "w", ".", "u"]],
  ["dot put count", "one two", 0, ["yiw", "p", "w", "2."]],
  ["dot linewise put", "one\ntwo", 0, ["yy", "p", "G", "."]],
  ["dot Visual count override", "abcdefghijkl", 1, ["vlld", "2."]],
  ["dot Visual multiline", "one\ntwo\nthree\nfour\nfive", 1, ["vjd", "."]],
  ["dot substitute preserves later find", "abc def ghi", 0, ["rX", "fg", ".", ";"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["dot Visual inner word uses new word size", "one lengthy end", 0, ["viwd", "."]],
  ["dot Visual around word uses new word size", "one lengthy end", 0, ["vawd", "."]],
  ["dot Visual change word uses new word size", "one lengthy end", 0, ["viwcX<Esc>", "w", "."]],
  ["dot Visual replacement uses new word size", "one lengthy end", 0, ["viwrX", "w", "."]],
  ["dot Visual put uses new word size", "one lengthy end", 0, ["yl", "viwP", "w", "."]],
  ["dot Visual find uses current line", "a,b,c,d", 0, ["vf,d", "."]],
  ["dot Visual count with more lines", "abcdefghijkl\nmnopqrstuvwx\nyz", 1, ["vlld", "2."]],
  ["dot Visual reverse selection", "abcdefghijkl", 5, ["vhhd", "."]],
  ["dot Visual paragraph", "one\n\ntwo\n\nthree", 0, ["vipd", "."]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["dot explicit register overrides delete register", "one two three", 0, ['"adw', '"b.']],
  [
    "dot explicit register overrides put register",
    "one two three",
    0,
    ['"ayiw', '"ap', "w", '"byiw', '"b.'],
  ],
  ["dot Visual repeated count persists", "abcdefghijklmnopqrstuvwx", 1, ["vlld", "2.", "."]],
  ["dot counted O original", "one\ntwo", 0, ["2OX<Esc>", "."]],
] as const)
  neovimCases.push(
    scenario(
      name,
      text,
      cursor,
      [...keys],
      name === "dot Visual repeated count persists"
        ? "Visual repeat count and overflow state"
        : undefined
    )
  )

for (const [name, text, cursor, keys] of [
  ["gv basic", "abcdef", 1, ["vll<Esc>", "gv"]],
  ["gv backward", "abcdef", 4, ["vhh<Esc>", "gv"]],
  ["gv linewise", "one\ntwo\nthree", 1, ["Vj<Esc>", "gv"]],
  ["gv linewise backward", "one\ntwo\nthree", 5, ["Vk<Esc>", "gv"]],
  ["gv after yank", "abcdef", 1, ["vlly", "gv"]],
  ["gv after delete", "abcdefgh", 1, ["vlld", "gv"]],
  ["gv after undo", "abcdefgh", 1, ["vlld", "u", "gv"]],
  ["gv after replacement", "abcdefgh", 1, ["vllrX", "gv"]],
  ["gv after wide replacement", "abcdefgh", 1, ["vllr😀", "gv"]],
  ["gv after put", "abcdefgh", 1, ["yl", "vllp", "gv"]],
  ["gv after change", "abcdefgh", 1, ["vllcXY<Esc>", "gv"]],
  ["gv after inserting before", "abcdef", 2, ["vl<Esc>", "0iXY<Esc>", "gv"]],
  ["gv after deleting before", "abcdefgh", 4, ["vl<Esc>", "0x", "gv"]],
  ["gv survives cursor movement", "one\ntwo\nthree", 1, ["vjl<Esc>", "G$", "gv"]],
  ["gv with no prior selection", "abcdef", 2, ["gv"]],
  ["gv in Visual swaps selections", "abcdefghijkl", 1, ["vl<Esc>", "wvll", "gv", "gv"]],
  ["gv count ignored", "abcdef", 1, ["vl<Esc>", "3gv"]],
  ["gv empty", "", 0, ["v<Esc>", "gv"]],
  ["gv terminal empty line", "one\n", 0, ["Vj<Esc>", "gv", "y"]],
  ["Visual o forward", "abcdef", 1, ["vll", "o", "o"]],
  ["Visual o backward", "abcdef", 4, ["vhh", "o", "o"]],
  ["Visual O forward", "abcdef", 1, ["vll", "O", "O"]],
  ["Visual line o", "one\ntwo\nthree", 1, ["Vj", "o", "o"]],
  ["Visual line O", "one\ntwo\nthree", 1, ["Vj", "O", "O"]],
  ["Visual o then motion", "abcdef", 1, ["vlloh", "y"]],
  ["Visual o then word object", "one two three", 4, ["vllo", "iw"]],
  ["dot Visual swapped endpoints", "one lengthy end", 4, ["vlod", "."]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["gv linewise after delete", "one\ntwo\nthree\nfour", 1, ["Vjd", "gv"]],
  ["gv linewise after undo", "one\ntwo\nthree\nfour", 1, ["Vjd", "u", "gv"]],
  ["gv rows after inserting before", "one\ntwo\nthree", 5, ["vl<Esc>", "ggOnew<Esc>", "gv"]],
  ["gv rows after deleting before", "one\ntwo\nthree", 5, ["vl<Esc>", "0ggdd", "gv"]],
  ["gv multiline put", "one\ntwo\nthree", 1, ["yl", "vjp", "gv"]],
  ["gv after char deletion clamps byte column", "ab😀cdefgh", 2, ["vll<Esc>", "0xxx", "gv"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
neovimCases.push(
  scenario("gg preserves clean Neovim column", "one\ntwo", 6, "gg", "line-jump column semantics")
)
for (const [name, text, cursor, keys, payload, linewise] of [
  ["gv linewise char put", "one\ntwo\nthree", 1, ["Vjp", "gv"], "XY", false],
  ["gv char linewise put", "abcdefgh", 1, ["vllp", "gv"], "XY\n", true],
  ["gv char multiline put", "abcdefgh", 1, ["vllp", "gv"], "XY\nZ", false],
  ["gv backward put", "abcdefgh", 4, ["vhhP", "gv"], "XY", false],
  ["gv linewise source put", "one\ntwo\nthree", 1, ["Vjp", "gv"], "XY\nZ\n", true],
] as const)
  neovimCases.push({
    ...scenario(name, text, cursor, [...keys]),
    seed: { '"': { text: payload, linewise } },
  })
for (const [name, text, cursor, keys] of [
  ["gv then further motion", "one two three", 0, ["viw<Esc>", "gv", "w", "y"]],
  ["gv dot fixed size fallback", "one lengthy end", 0, ["viw<Esc>", "gvd", "."]],
  ["gv restores swapped direction", "abcdefgh", 1, ["vllo<Esc>", "gv"]],
  ["gv in opposite selection kind", "one\ntwo\nthree", 1, ["vl<Esc>", "Vj", "gv", "gv"]],
  ["Visual o on empty", "", 0, ["v", "o", "O"]],
  ["Visual o across emoji", "a😀bcd", 1, ["vll", "o", "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))
for (const [name, text, cursor, keys] of [
  ["gv remembers Visual EOL across escape", "abc", 1, ["vll<Esc>", "gv"]],
  ["Visual o from EOL", "abc", 1, ["vllo", "o", "<Esc>"]],
  ["gv original byte positions after emoji typing", "abcde", 1, ["vll<Esc>", "0i😀<Esc>", "gv"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, [...keys]))

for (const [name, text, cursor, keys] of [
  ["percent forward nested", "a(b(c)d)e", 1, "%"],
  ["percent backward nested", "a(b(c)d)e", 7, "%"],
  ["percent square pair", "a[b[c]d]e", 1, "%"],
  ["percent brace pair", "a{b{c}d}e", 1, "%"],
  ["percent scans forward on current line", "call (one) next", 0, "%"],
  ["percent does not scan next line", "one\n(two)", 0, "%"],
  ["percent multiline pair", "call(\none\ntwo\n)", 4, "%"],
  ["percent unmatched", "a(b", 1, "%"],
  ["percent mixed unmatched nesting", "([)]", 0, "%"],
  ["percent closing ahead", "one) two(", 0, "%"],
  ["percent empty document", "", 0, "%"],
  ["percent EOF", "one", 2, "%"],
  ["percent delete pair", "a(one)z", 1, "d%"],
  ["percent delete backward pair", "a(one)z", 5, "d%"],
  ["percent yank pair", "a(one)z", 1, "y%"],
  ["percent change pair", "a(one)z", 1, "c%X<Esc>"],
  ["percent failed operator", "a(b", 1, "d%"],
  ["percent Visual selection", "a(one)z", 1, ["v%", "y"]],
  ["percent Visual backward", "a(one)z", 5, ["v%", "y"]],
  ["percent dot resolves next pair", "(one) longer(two)", 0, ["d%", "f(", "."]],
  ["percent skips double quoted bracket", '( "(" one )', 0, "%"],
  ["percent inside double quotes", '"(one)" outside', 1, "%"],
  ["percent quote before pair", '"one" (two)', 0, "%"],
  ["percent quote with odd quotes", '( " one )', 0, "%"],
  ["percent skips single char literal", "( '(' one )", 0, "%"],
  ["percent single quoted string not C char", "( 'one(' two )", 0, "%"],
  ["percent inside char literal", "'(' (one)", 1, "%"],
  ["percent quoted closing only", '( "one)" two )', 0, "%"],
  ["percent escaped closing", String.raw`( \) )`, 0, "%"],
  ["percent escaped opening", String.raw`\( ( \)`, 1, "%"],
  ["percent skips line comment bracket", "( // )\n one )", 0, "%"],
  ["percent skips block comment bracket", "( /* ) */ one )", 0, "%"],
  ["percent inside block comment", "/* ( one ) */", 3, "%"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
const percentLines = Array.from({ length: 10 }, (_, n) => `  line${n + 1}`).join("\n")
for (const keys of [
  "1%",
  "10%",
  "25%",
  "50%",
  "99%",
  "100%",
  "101%",
  "d50%",
  "y50%",
  "v50%",
  "2d25%",
])
  neovimCases.push(scenario(`percent line jump ${keys}`, percentLines, 3, keys))
neovimCases.push(scenario("percent line jump terminal empty", "one\ntwo\n", 1, "100%"))
for (const [name, text, cursor, keys] of [
  ["percent operator with no candidate", "abc", 1, "d%"],
  ["percent yank with no match", "a(b", 1, "y%"],
  ["percent change with no match", "a(b", 1, "c%X<Esc>"],
  ["percent operator invalid count", "one\ntwo", 1, "d101%"],
  ["percent operator empty line", "one\n\ntwo", 4, "d%"],
  ["percent operator before unmatched closing", "abc) tail", 0, "d%"],
  ["percent explicit one", "one\ntwo\nthree", 6, "1%"],
  ["percent explicit backward operator", "one\ntwo\nthree", 6, "y1%"],
  ["percent Visual line selection", "a(one)z", 1, ["V%", "y"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor] of [
  ["percent comment delimiter", "/* comment */", 0],
  ["percent conditional directive", "#if X\nbody\n#endif", 0],
  ["percent conditional reverse", "#if X\nbody\n#endif", 11],
] as const)
  neovimCases.push(scenario(name, text, cursor, "%", "percent comment/conditional matching"))
for (const [name, text, cursor, keys] of [
  ["percent line jump keeps wide display column", "a中x\n123456", 2, "100%"],
  ["percent line jump keeps tab display column", "\tX\nabcdefghijk", 1, "100%"],
  ["percent line jump keeps wanted column after short line", "abcdef\nx\n123456", 5, ["j", "100%"]],
  ["percent byte safe delimiter after emoji", "😀(one)", 2, "%"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const [name, text, cursor, keys] of [
  ["sentence forward simple", "One. Two! Three? End", 0, [")", ")", ")"]],
  ["sentence backward simple", "One. Two! Three? End", 14, ["(", "(", "("]],
  ["sentence forward in middle", "First sentence. Next sentence.", 4, ")"],
  ["sentence backward in middle", "First sentence. Next sentence.", 21, "("],
  ["sentence initial indentation", "  First. Next.", 0, [")", "(", "("]],
  ["sentence trailing spaces", "One.  Two.  ", 0, [")", ")"]],
  ["sentence period without whitespace", "one.two Next", 0, ")"],
  ["sentence closing punctuation", "One.)]\"'  Two.", 0, ")"],
  ["sentence brace is not closing punctuation", "One.} Two. End", 0, ")"],
  ["sentence tab separator", "One.\tTwo.", 0, ")"],
  ["sentence wrapped newline", "One line\ncontinues.\nNext.", 0, [")", "("]],
  ["sentence empty line", "One\n\nTwo", 0, [")", ")", "("]],
  ["sentence repeated empty lines", "One\n\n\nTwo", 0, [")", ")", "("]],
  ["sentence whitespace line", "One\n \nTwo", 0, [")", "("]],
  ["sentence paragraph macro", "One\n.PP\nTwo", 0, [")", ")"]],
  ["sentence forward EOF", "One", 0, ")"],
  ["sentence backward BOF", "One", 0, "("],
  ["sentence empty", "", 0, [")", "("]],
  ["sentence terminal empty", "One.\n", 0, [")", "("]],
  ["sentence forward count", "One. Two. Three. Four.", 0, "2)"],
  ["sentence backward count", "One. Two. Three. Four.", 17, "2("],
  ["sentence count beyond end", "One. Two.", 0, "9)"],
  ["sentence delete forward", "One. Two. Three.", 0, "d)"],
  ["sentence delete backward", "One. Two. Three.", 7, "d("],
  ["sentence yank forward", "One. Two. Three.", 2, "y)"],
  ["sentence change forward", "One. Two. Three.", 2, "c)X<Esc>"],
  ["sentence Visual forward", "One. Two. Three.", 0, ["v)", "y"]],
  ["sentence Visual backward", "One. Two. Three.", 7, ["v(", "y"]],
  ["sentence dot new size", "One. A longer second. Last.", 0, ["d)", "."]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["inner sentence basic", "One.  Two. Three.", 1, "yis"],
  ["around sentence basic", "One.  Two. Three.", 1, "yas"],
  ["inner sentence whitespace", "One.  Two. Three.", 4, "yis"],
  ["around sentence whitespace", "One.  Two. Three.", 4, "yas"],
  ["inner sentence final", "One.  Two.", 8, "yis"],
  ["around sentence final", "One.  Two.", 8, "yas"],
  ["inner sentence counted", "One.  Two. Three.", 1, "2yis"],
  ["around sentence counted", "One.  Two. Three.", 1, "2yas"],
  ["inner sentence counted whitespace", "One.  Two. Three.", 4, "2yis"],
  ["inner sentence multiline", "One\ncontinues.\nTwo.", 3, "yis"],
  ["inner sentence empty lines", "One\n\nTwo", 4, "yis"],
  ["around sentence empty lines", "One\n\nTwo", 4, "yas"],
  ["inner sentence delete", "One.  Two. Three.", 1, "dis"],
  ["around sentence delete", "One.  Two. Three.", 1, "das"],
  ["sentence change inner", "One.  Two. Three.", 1, "cisX<Esc>"],
  ["sentence Visual inner", "One.  Two. Three.", 1, ["vis", "y"]],
  ["sentence Visual around", "One.  Two. Three.", 1, ["vas", "y"]],
  ["sentence Visual repeated inner", "One.  Two. Three.", 1, ["vis", "is", "is"]],
  ["sentence Visual repeated around", "One.  Two. Three.", 1, ["vas", "as"]],
  ["sentence Visual backwards", "One.  Two. Three.", 7, ["vhh", "is"]],
  ["sentence object dot new size", "One.  A longer second. Last.", 1, ["das", "."]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["sentence object indentation", "  One. Next.", 3, "yis"],
  ["sentence object leading blanks", "  One. Next.", 0, "yis"],
  ["sentence object leading blanks around", "  One. Next.", 0, "yas"],
  ["sentence object no punctuation", "one\ntwo", 1, "yis"],
  ["sentence object final newline", "One.\n", 1, "yis"],
  ["sentence object multiline Visual", "One\ncontinues.\nTwo.", 2, ["vis", "y"]],
  ["sentence object newline with indent", "One.\n  Two.", 1, "2yis"],
  ["sentence object trailing space before newline", "One. \nTwo.", 1, "yis"],
  ["sentence object empty document", "", 0, "yis"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["sentence inner newline count", "One.\nTwo.", 1, "2yis"],
  ["sentence inner newline body", "One.\nTwo.", 1, "yis"],
  ["sentence object no terminator trailing spaces", "One  ", 1, "yis"],
  ["sentence object final separator", "One.  ", 1, "yis"],
  ["sentence object repeated empty lines", "One\n\n\nTwo", 4, "yis"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["sentence Visual single separator", "One. Two. Three.", 4, ["vis", "is"]],
  ["sentence Visual empty line", "One\n\nTwo.", 4, ["vis", "is"]],
  ["sentence Visual reversed repeated", "One.  Two. Three.", 14, ["vhhis", "is", "as"]],
  ["sentence Visual line converts", "One\ncontinues. Two.", 2, ["Vjis", "y"]],
  ["sentence Visual sentence converts", "One. Two.", 1, ["Vas", "y"]],
  ["sentence inner count beyond end", "One. Two.", 1, "9yis"],
  ["sentence around count beyond end", "One. Two.", 1, "9yas"],
  ["sentence Unicode punctuation", "😀 café. 中 next! End.", 0, [")", ")", "("]],
  ["sentence Unicode object", "😀 café. 中 next!", 4, "yis"],
  ["sentence Unicode delete undo", "😀 café. 中 next!", 0, ["d)", "u"]],
  ["sentence Unicode closing marks", 'One." 中. End.', 0, ")"],
  ["sentence forward count to EOF", "One. Two.", 0, "2)"],
  ["sentence backward count to BOF", "One. Two.", 7, "2("],
  ["sentence backward inside first", "  One. Two.", 4, "("],
  ["sentence delete last", "One. Two", 5, "d)"],
  ["sentence delete empty paragraph", "One\n\nTwo", 4, "d)"],
  ["sentence macro object", "One\n.PP\nTwo. Next.", 9, "yis"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["sentence Visual line endpoints", "One\ncontinues. Two.", 2, ["Vjis", "o", "O"]],
  ["sentence Visual line backwards", "One\ncontinues. Two.", 8, ["Vkisas", "o"]],
  ["sentence Visual count growth", "One.  Two. Three. Four.", 1, ["vis", "2is", "2as"]],
  ["sentence inner count three", "One.  Two. Three.", 1, "3yis"],
  ["sentence around counted whitespace", "One.  Two. Three.", 4, "2yas"],
  ["sentence punctuation run", "Really?! Yes... Next.", 1, [")", ")", "("]],
  ["sentence punctuation at cursor", "One. Two. Three.", 3, [")", "("]],
  ["sentence form-feed boundary", "One\n\fTwo\nThree", 0, [")", ")", "("]],
  ["sentence whitespace only", "  \t ", 0, [")", "("]],
  ["sentence around whitespace only", "  \t ", 0, "yas"],
  ["sentence combining letters", "cafe\u0301. 中. End.", 0, [")", "("]],
  ["sentence combining punctuation", "One.\u0301 Two.", 0, ")"],
  ["sentence object combining punctuation", "One.\u0301 Two.", 1, "yis"],
  ["sentence delete yank preservation", "One. Two.", 1, ["yiw", "9d)"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

// Composable line transforms: counts, selection direction, redo, and register preservation.
for (const [name, text, cursor, keys] of [
  ["shift word motion", "one two\nthree", 4, ">w"],
  ["shift backward motion", "one two\nthree", 4, ">0"],
  ["shift counted motion", "one\ntwo\nthree\nfour", 1, "2>j"],
  ["shift doubled count", "one\ntwo\nthree\nfour", 1, "2>2>"],
  ["shift paragraph", "one\ntwo\n\nthree", 0, ">ip"],
  ["shift whole buffer", "one\n\ntwo\n", 1, ">G"],
  ["shift empty buffer", "", 0, ">>"],
  ["shift whitespace line", "  \n\t\none", 0, ">>"],
  ["unshift short indent", "   one\n next", 4, "<lt><lt>"],
  ["unshift mixed indent", " \t  one\n next", 4, "<lt><lt>"],
  ["unshift no indent redo", "one\n\ttwo", 0, ["<lt><lt>", "j."]],
  ["shift undo redo", "one\ntwo\nthree", 1, ["2>>", "u", "<C-r>"]],
  ["shift dot", "one\ntwo\nthree", 1, [">>", "j."]],
  ["shift dot override", "one\ntwo\nthree\nfour", 0, [">>", "j2."]],
  ["shift reversed Visual", "one\ntwo\nthree", 5, ["vkh>", "gv"]],
  ["shift counted Visual", "one\ntwo\nthree", 0, ["Vj3>", "gv", "<lt>"]],
  ["shift Visual dot", "one\ntwo\nthree\nfour", 0, ["Vj>", "jj."]],
  ["shift Visual dot count", "one\ntwo\nthree\nfour", 0, ["Vj>", "jj2."]],
  ["shift tab cursor column", "\tone\nabcdefghijk", 0, [">>", "j"]],
  ["unshift tab Visual cursor", "\tone\n\ttwo", 0, ["Vj<lt>", "j"]],
  ["unshift desired cell in tab", "  one\n\ttwo", 2, ["j<lt><lt>"]],
  ["join leading indentation", "  one\n  two\nthree", 3, "J"],
  ["join existing trailing space", "one \n two", 0, "J"],
  ["join existing trailing tab", "one\t\n two", 0, "J"],
  ["join closing parenthesis", "one\n) two", 0, "J"],
  ["join closing bracket", "one\n] two", 0, "J"],
  ["join empty first line", "\none", 0, "J"],
  ["join empty next line", "one\n\ntwo", 0, "J"],
  ["join through empty line", "one\n\ntwo", 0, "3J"],
  ["join whitespace-only line", "one\n  \ntwo", 0, "3J"],
  ["join sentence punctuation", "one.\ntwo!\nthree?", 0, "3J"],
  ["join wide text", "世界\n你好", 0, "J"],
  ["join oversized count", "one\ntwo\nthree", 1, "99J"],
  ["join last line no-op", "one\ntwo", 5, "J"],
  ["join oversized last line", "one\ntwo", 5, "99J"],
  ["join terminal empty row", "one\n", 0, "J"],
  ["join Visual one row", "one\ntwo\nthree", 1, "vlJ"],
  ["join Visual reversed", "one\ntwo\nthree", 5, "vkJ"],
  ["join Visual explicit count", "one\ntwo\nthree\nfour", 0, "Vj3J"],
  ["join dot", "one\ntwo\nthree\nfour", 0, ["J", "."]],
  ["join dot count", "one\ntwo\nthree\nfour", 0, ["J", "3."]],
  ["join Visual dot", "one\ntwo\nthree\nfour", 0, ["VjJ", "."]],
  ["join undo redo", "one\ntwo\nthree", 0, ["3J", "u", "<C-r>"]],
  ["join raw indentation", "one\n  two\n three", 1, "3gJ"],
  ["join raw Visual one row", "one\n two\nthree", 1, "vlgJ"],
  ["join raw dot", "one\n two\nthree", 0, ["gJ", "."]],
  ["uppercase short doubled", "one two\nthree", 3, "gUU"],
  ["lowercase short doubled", "ONE TWO\nTHREE", 3, "guu"],
  ["toggle short doubled", "One Two\nThree", 3, "g~~"],
  ["uppercase full doubled", "one\ntwo\nthree", 1, "2gUgU"],
  ["lowercase full doubled", "ONE\nTWO\nTHREE", 1, "2gugu"],
  ["uppercase short count", "one\ntwo\nthree", 1, "gU2U"],
  ["case backward motion", "one two\nthree", 5, "gU0"],
  ["case multiline motion", "one\ntwo\nthree", 1, "gUj"],
  ["case empty buffer", "", 0, "gUU"],
  ["tilde punctuation", "a!2B?", 0, "5~"],
  ["tilde newline boundary", "abc\ndef", 1, "99~"],
  ["tilde empty line", "\none", 0, "~"],
  ["tilde dot", "aBcDe", 0, ["2~", "."]],
  ["case dot word", "one two three", 0, ["gUiw", "w."]],
  ["case no-op dot", "ONE two", 0, ["gUiw", "w."]],
  ["case counted dot", "one two three", 0, ["gUiw", "w2."]],
  ["case Visual dot", "one two three", 0, ["viwU", "w."]],
  ["case Visual line dot", "one\ntwo\nthree", 1, ["VjU", "jj."]],
  ["case Visual reversed", "one two", 5, "vhhhU"],
  ["case Visual operator", "one two", 0, "viwgU"],
  ["case Visual undo redo", "One two", 0, ["viw~", "u", "<C-r>"]],
  ["case Unicode Latin", "éÉ øØ åÅ ñÑ", 0, "g~~"],
  ["case Unicode sharp s", "straße ß ẞ", 0, "gUU"],
  ["case Unicode dotted i", "İ ı i I", 0, ["guu", "gUU"]],
  ["case Unicode Greek", "αΑ σΣ ς ǅǆ", 0, "g~~"],
  ["case combining grapheme", "é É aͅ", 0, "g~~"],
  ["case Unicode length change", "Ⱥⱥ 😀 abc", 0, ["2~", "u"]],
  ["case emoji skip", "a😀b👩‍💻C", 0, "5~"],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const [name, text, keys] of [
  ["slash", "// one\n// two\n// three", "3J"],
  ["hash", "# one\n# two", "J"],
  ["percent", "% one\n% two", "J"],
  ["quote", "> one\n> two", "J"],
  ["nested quote", ">> one\n>> two", "J"],
  ["dash", "- one\n- two", "J"],
  ["raw slash", "// one\n// two", "gJ"],
  ["different leaders", "// one\n# two", "J"],
  ["block", "/* one\n * two\n */", "3J"],
  ["no leader", "one\n// two", "J"],
  ["closed block", "/* one */\n/* two */", "J"],
] as const)
  neovimCases.push(scenario(`join clean comments ${name}`, text, 0, keys))

for (const [name, text, keys, options] of [
  ["shift spaces", "one\ntwo", "2>>", { expandtab: true, shiftwidth: 2 }],
  ["shift tabs and remainder", "   one\n two", ">>", { shiftwidth: 2, tabstop: 4 }],
  ["unshift partial tab", "\tone", "<lt><lt>", { shiftwidth: 2, tabstop: 8 }],
  ["shift round up", "   one", ">>", { shiftwidth: 4, shiftround: true }],
  ["shift round down", "   one", "<lt><lt>", { shiftwidth: 4, shiftround: true }],
  ["shift round multiple", "   one\ntwo", "Vj2<lt>", { shiftwidth: 2, shiftround: true }],
  ["shift zero width", "one", ">>", { shiftwidth: 0, tabstop: 4 }],
  ["join double sentences", "one.\ntwo!\nthree?", "3J", { joinspaces: true }],
  ["join sentence trailing space", "one. \ntwo", "J", { joinspaces: true }],
  ["join raw double sentences", "one.\n two", "gJ", { joinspaces: true }],
] as const)
  neovimCases.push({ ...scenario(name, text, 0, keys), options })

for (const [name, text] of [
  ["raw quote", "> one\n> two"],
  ["raw nested quote", "> > one\n> > two"],
  ["raw hash", "# one\n# two"],
  ["raw indented slash", "  // one\n  // two"],
  ["raw block", "/* one\n * two\n */"],
  ["XCOMM", "XCOMM one\nXCOMM two"],
  ["asterisk", " * one\n * two"],
  ["text before leader", "one // comment\n// two"],
] as const)
  neovimCases.push(
    scenario(`join clean comments ${name}`, text, 0, name.startsWith("raw") ? "3gJ" : "J")
  )

neovimCases.push(scenario("case Unicode Greek simple uppercase", "ᾀ ᾐ ᾠ ᾳ ῃ ῳ ΐ", 0, "gUU"))
neovimCases.push(scenario("case Unicode Greek simple lowercase", "ᾈ ᾘ ᾨ ᾼ ῌ ῼ", 0, "guu"))

// Insert-mode undo boundaries are independent of mode transitions and semantic redo.
for (const [name, text, cursor, keys] of [
  ["undo break insert checkpoints", "", 0, ["iabc<C-g>u", "def<Esc>", "u", "u", "<C-r>", "<C-r>"]],
  ["undo break repeated", "", 0, ["ia<C-g>u<C-g>ub<C-g>uc<Esc>", "u", "u", "u"]],
  ["undo break at start", "word", 0, ["i<C-g>uabc<Esc>", "u"]],
  ["undo break at end", "word", 0, ["iabc<C-g>u<Esc>", "u"]],
  ["undo break empty insert", "word", 0, ["i<C-g>u<Esc>", "u"]],
  ["undo break dot", "word next", 0, ["iabc<C-g>udef<Esc>", "w.", "u", "u"]],
  ["undo break dot after undo", "word", 0, ["iabc<C-g>udef<Esc>", "u", "."]],
  ["undo break counted insert", "end", 0, ["3ia<C-g>ub<Esc>", "u", "u"]],
  ["undo break counted dot", "end", 0, ["2ia<C-g>ub<Esc>", ".", "u"]],
  ["undo break change word", "word next", 1, ["ciwabc<C-g>udef<Esc>", "u", "u"]],
  ["undo break change dot", "word next last", 1, ["ciwabc<C-g>udef<Esc>", "w.", "u"]],
  ["undo break change no suffix", "word next", 1, ["ciwabc<C-g>u<Esc>", "u", "."]],
  ["undo break append", "word", 1, ["aabc<C-g>udef<Esc>", "u", "u"]],
  ["undo break open below", "  word", 3, ["oabc<C-g>udef<Esc>", "u", "u"]],
  ["undo break counted open", "  word", 3, ["2oabc<C-g>udef<Esc>", "u", "u"]],
  ["undo break newline", "", 0, ["iabc\n<C-g>udef<Esc>", "u", "u"]],
  ["undo break backspace", "", 0, ["iabc<C-g>u<BS>x<Esc>", "u", "u"]],
  ["undo break join backspace", "one\ntwo", 4, ["i<C-g>u<BS>X<Esc>", "u"]],
  ["undo break Unicode", "", 0, ["i😀é<C-g>u界<Esc>", "u", "u"]],
  [
    "undo break prefix mapping form",
    "",
    0,
    ["ione,<C-g>utwo.<C-g>uthree;<C-g>ufour<Esc>", "u", "u", "u", "u"],
  ],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["undo break append at start", "word", 1, ["a<C-g>uX<Esc>", "u", "<C-r>"]],
  ["undo break open at start", "  word", 3, ["o<C-g>uX<Esc>", "u", "u", "<C-r>", "<C-r>"]],
  ["undo break counted no suffix", "end", 0, ["3ia<C-g>u<Esc>", "u", "u"]],
  ["undo break counted multiple", "end", 0, ["3ia<C-g>ub<C-g>uc<Esc>", "u", "u", "u"]],
  ["undo break with cursor motion", "abcd", 2, ["iX<C-g>u<Left>Y<Esc>", "u", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const [name, text, cursor, keys] of [
  ["angle inner open alias", "x<  one  >y", 5, ["yi<lt>", "di<lt>", "u"]],
  ["angle inner close alias", "x<  one  >y", 5, ["yi>", "di>", "u"]],
  ["angle around open alias", "x<  one  >y", 5, ["ya<lt>", "da<lt>", "u"]],
  ["angle around close alias", "x<  one  >y", 5, ["ya>", "da>", "u"]],
  ["angle nested inner", "<outer <inner> end>", 10, ["yi>", "y2i>", "2di>"]],
  ["angle nested around", "<outer <inner> end>", 10, ["ya<lt>", "2ya<lt>", "2da>"]],
  ["angle count exhausted", "<outer <inner> end>", 10, "3di>"],
  ["angle opening delimiter", "x<one>y", 1, ["yi>", "di>"]],
  ["angle closing delimiter", "x<one>y", 5, ["yi<lt>", "da>"]],
  ["angle forward search", "before <one <two>> after", 0, ["yi>", "2yi>"]],
  ["angle empty inner", "x<>y", 1, ["yi>", "ci>word<Esc>", "u"]],
  ["angle whitespace", "<   >", 2, ["yi>", "di>", "u"]],
  ["angle multiline", "pre < one\n  two\n > post", 13, ["yi>", "di>", "u"]],
  ["angle inner trailing newline", "<one\n> tail", 2, ["yi>", "di>", "u"]],
  ["angle missing", "one two", 2, "di>"],
  ["angle unmatched", "a<one", 3, "di<lt>"],
  ["angle escapes remain literal", String.raw`<one \<two\> end>`, 9, ["yi>", "2yi>"]],
  ["angle quotes remain literal", '<one "<two>" end>', 8, ["yi>", "2yi>"]],
  ["angle Unicode", "😀<é 界> z", 5, ["yi<lt>", "di>", "u"]],
  ["angle Visual inner", "x<one>y", 3, ["vi<lt>", "y"]],
  ["angle Visual around", "x<one>y", 3, ["va>", "y"]],
  ["angle Visual backwards", "x<one>y", 4, ["vhha>", "y"]],
  ["angle Visual grow", "<outer <inner> end>", 10, ["vi>", "i>", "y"]],
  ["angle Visual count", "<outer <inner> end>", 10, ["v2a<lt>", "y"]],
  ["angle Visual line conversion", "x<one>y", 3, ["Vi>", "y"]],
  ["angle delete dot", "<one> <two>", 2, ["di>", "f>ll.", "u"]],
  ["angle change dot", "<one> <two>", 2, ["ci>NEW<Esc>", "f>lll.", "u"]],
  ["angle delete around dot", "<one> <two>", 2, ["da>", ".", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["angle leading newline", "<\none\n>", 3, ["yi>", "di>", "u"]],
  ["angle only newline", "<\n>", 0, ["yi>", "vi>", "<Esc>"]],
  ["angle blank lines", "<\n\none\n\n>", 4, ["yi>", "di>", "u"]],
  ["angle opening indent", "<  \none\n  >", 5, ["yi>", "di>", "u"]],
  ["angle Visual multiline", "<one\n  two\n >", 3, ["vi>", "y"]],
  ["paren Visual backwards balanced", "x(one)y", 4, ["vhha)", "y"]],
  ["bracket Visual repeated growth", "[outer [inner] end]", 10, ["vi]", "i]", "y"]],
  ["brace trailing closing indent", "{one\n  }", 3, ["yi}", "di}", "u"]],
  ["paren escaped pair", String.raw`(one \(two\) end)`, 9, ["yi)", "2yi)"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))

for (const autoindent of [false, true]) {
  for (const [name, text, cursor, keys] of [
    ["open below", "  one\nnext", 3, ["oX<Esc>", "u"]],
    ["open above", "  one\nnext", 3, ["OX<Esc>", "u"]],
    ["open from indentation", "  one", 0, ["oX<Esc>", "u"]],
    ["counted open below", "  one", 3, ["3oX<Esc>", "u"]],
    ["counted open above", "  one", 3, ["3OX<Esc>", "u"]],
    ["dot open", "  one\n    two", 3, ["oX<Esc>", "j.", "u"]],
    ["newline", "  one", 5, ["a<CR>X<Esc>", "u"]],
    ["newline split indent", "    one", 0, ["li<CR>X<Esc>", "u"]],
    ["newline split content", "  one two", 5, ["i<CR>X<Esc>", "u"]],
    ["newline dot", "  one\n    two", 5, ["i<CR>X<Esc>", "j.", "u"]],
    ["mixed whitespace open", "\t  one", 4, ["oX<Esc>", "u"]],
  ] as const)
    neovimCases.push({
      ...scenario(`autoindent=${autoindent} ${name}`, text, cursor, keys),
      options: { autoindent },
    })
}
for (const expandtab of [false, true]) {
  for (const [name, text, cursor, keys] of [
    ["tab at indent", "x", 0, ["i<Tab>X<Esc>", "u"]],
    ["tab after text", "abc", 2, ["a<Tab>X<Esc>", "u"]],
    ["tab after wide text", "😀x", 2, ["a<Tab>X<Esc>", "u"]],
    ["tab after existing tab", "\tx", 1, ["a<Tab>X<Esc>", "u"]],
  ] as const)
    neovimCases.push({
      ...scenario(`expandtab=${expandtab} ${name}`, text, cursor, keys),
      options: { expandtab, shiftwidth: 4, tabstop: 4 },
    })
}
for (const [name, text, cursor, keys] of [
  ["Visual s charwise", "one two", 0, ["vllsX<Esc>", "u"]],
  ["Visual s backwards", "one two", 2, ["vhhsX<Esc>", "u"]],
  ["Visual s linewise", "  one\n  two\nthree", 3, ["VjsX<Esc>", "u"]],
  ["Visual s multiline", "one\ntwo\nthree", 1, ["vjsX<Esc>", "u"]],
  ["Visual s dot", "one two three", 0, ["vllsX<Esc>", "w.", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["autoindent empty open below", "  one\nnext", 3, ["o<Esc>", "u"]],
  ["autoindent empty open above", "  one\nnext", 3, ["O<Esc>", "u"]],
  ["autoindent empty counted open", "  one", 3, ["3o<Esc>", "u"]],
  ["autoindent empty open dot", "  one\n    two", 3, ["o<Esc>", "j.", "u"]],
  ["autoindent empty newline", "  one", 4, ["a<CR><Esc>", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
for (const [name, text, cursor, keys] of [
  ["autoindent blank newline retains column", "  one\n    two", 4, ["a<CR><Esc>", "j", "u"]],
  ["autoindent blank open above retains column", "  one\n    two", 3, ["O<Esc>", "j", "u"]],
  ["autoindent blank count above", "  one", 3, ["3O<Esc>", ".", "u"]],
] as const)
  neovimCases.push(scenario(name, text, cursor, keys))
