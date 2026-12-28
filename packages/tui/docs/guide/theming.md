# Theming

A theme is a flat record of semantic slots — `primary`, `bg`, `fg`, `error`, `mdCode`, etc. — each resolving to a color or style. Widgets reference slots by name (`fg: "primary"`, `borderStyle: "border"`), and the framework resolves them against the active theme.

## Picking a theme

Load themes from `@zaly/tui/themes` and pass the resolved object to the renderer:

```ts
import { createRenderer } from "@zaly/tui/renderer"
import { loadTheme } from "@zaly/tui/themes"

const theme = await loadTheme("dracula")
const renderer = await createRenderer({ theme })
```

`loadTheme()` uses the default TokyoNight Moon palette when called without an argument. Built-in and registered themes load by ID; each built-in palette is dynamically imported when requested. `BuiltinTheme` is the union of bundled IDs, including `"system"` for the terminal palette.

For a custom JSON file, pass its path:

```ts
import { loadTheme } from "@zaly/tui/themes"

const theme = await loadTheme({ path: "/path/to/my-theme.json" })
```

File loading dynamically imports a standalone Ajv validator. Built-in themes skip that validation path. For applications with resource discovery, `themeCollection(paths)` accepts explicit JSON file paths; `collection.load(id)` checks collection registrations and matching file names before the built-in registry.

## Theme slots

A theme includes:

- Base colors: `fg`, `bg`, `primary`, `accent`, `selection`.
- Status colors: `success`, `info`, `warn`, `error`.
- Text styles: `muted`, `quiet`, `comment`, `title`, `border`, and related slots.
- Widget styles: Markdown, diff, input, and overlay slots.
- Syntax styles: `syntaxString`, `syntaxNumber`, `syntaxBoolean`, `syntaxFunction`, `syntaxField`, `syntaxConstant`, `syntaxSpecial`, `syntaxDelimiter`, and `syntaxBracket`.

See `src/themes/types.ts` for the complete type and `src/themes/default.ts` for fallback values. `id`, `name`, `appearance`, and `shiki` are metadata rather than style slots.

A slot can be a color or a style object:

```json
{
  "primary": "#82aaff",
  "title": { "fg": "primary", "bold": true },
  "borderTitle": "title"
}
```

Theme JSON colors accept:

- Hex literals, including alpha forms such as `"#82aaff80"`.
- Slot references such as `"primary"` and `"error"`.
- Lightness adjustments such as `"primary+5"` and `"bg-3"`.
- `"inherit"`, except for the theme's base `fg` and `bg`.

ANSI names such as `red` and `brightBlue` are supported by runtime styles and the system theme's terminal fallback, but are not accepted in theme JSON.

## Syntax highlighting

The optional `shiki` field selects a bundled Shiki theme. When it is absent or `"auto"`, highlighting is generated from the theme's syntax slots and comment style. Generated palettes preserve terminal-native ANSI colors and text attributes.

Widgets rendering code ([`markdown`](../widgets/markdown), [`code`](../widgets/code), [`diff`](../widgets/diff)) use the active theme automatically. For standalone highlighting, pass a `Theme` or a bundled Shiki name directly:

```ts
import { codeToAnsi } from "@zaly/tui/shiki"
import { loadTheme } from "@zaly/tui/themes"

const theme = await loadTheme("system")
const highlighted = await codeToAnsi('const message = "hello"', "typescript", { theme })
const bundled = await codeToAnsi("true", "typescript", { theme: "github-dark" })
```

`shikiThemes()` lists bundled highlighting themes; `shikiLangs()` lists supported language names and aliases. Both are exported from `@zaly/tui/shiki`. Unknown languages and terminals without color support return the original source.

In Zaly, [`ui.shiki`](/config/#syntax-highlighting) overrides the active UI theme's highlighting preference when set to a bundled name.

## Overriding live

Treat theme objects as snapshots. Replace the object when changing colors so reactive consumers and style caches observe the new theme:

```ts
renderer.theme = { ...renderer.theme, primary: "#ffaa00" }
```

## Authoring a custom theme

1. Copy a bundled JSON file from `assets/themes/` as a starting point.
2. Edit its slots. Custom files are validated at load time without modifying their contents.
3. Load it with `loadTheme({ path: "/path/to/my-theme.json" })`.
4. The schema derives from `CustomTheme` in `src/themes/default.ts`; semantic constraints are enriched by `packages/dev/src/schemas-theme.ts`. `bun z build` regenerates the JSON schema and standalone validator.

To add a built-in theme, place its JSON under `assets/themes/` and run the package's `build:themes-4-builtin` script to regenerate the loader map.

## See also

- [Styling](./styling) — the theme-bound style builder and slot resolution.
- `bun demo/theme.ts` — exercise theme slots against a sample layout.
