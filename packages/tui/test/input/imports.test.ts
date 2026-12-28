import { spawnSync } from "node:child_process"
import { expect, test } from "vitest"

test("action registration and ASCII Vim keys do not import the buffer or initialize segmentation", () => {
  const actions = new URL("../../src/input/actions.ts", import.meta.url).href
  const keys = new URL("../../src/vim/core/keys.ts", import.meta.url).href
  const buffer = new URL("../../src/edit/buffer.ts", import.meta.url).href
  const script = `
    const Original = Intl.Segmenter;
    let constructions = 0;
    Intl.Segmenter = class extends Original {
      constructor(...args) { super(...args); constructions++; }
    };
    (async () => {
      const { Actions } = await import(${JSON.stringify(actions)});
      const catalog = new Actions();
      catalog.register({ test: { keys: ["ctrl-x"], normal: ["gj", "<leader>x"] } });
      const { vimKeys } = await import(${JSON.stringify(keys)});
      vimKeys("abc gj<C-x>");
      const ascii = constructions;
      const bufferLoaded = Object.keys(typeof require === "undefined" ? {} : require.cache)
        .some(path => path.endsWith("/edit/buffer.ts"));
      const { TextBuffer } = await import(${JSON.stringify(buffer)});
      const imported = constructions;
      const unicode = vimKeys("e\\u0301👩🏽‍💻");
      const segmented = constructions;
      const text = new TextBuffer("e\\u0301", () => {});
      const snapped = text.snap(1);
      text.remove();
      process.stdout.write(JSON.stringify({ ascii, bufferLoaded, imported, unicode, segmented, snapped, final: constructions }));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `
  const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    ascii: 0,
    bufferLoaded: false,
    imported: 0,
    unicode: ["e\u0301", "👩🏽‍💻"],
    segmented: 1,
    snapped: 0,
    final: 1,
  })
})
