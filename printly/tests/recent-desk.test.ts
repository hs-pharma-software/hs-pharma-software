import { test } from "node:test";
import assert from "node:assert/strict";
import { reopen } from "../src/ui/recent.ts";

/** In the Windows app a Recent entry is a path, read back through the app's own bridge. */
test("a recent file picked in the Windows app is opened again through the bridge", async () => {
  const asked: string[] = [];
  const bridge = {
    openFile: async () => null,
    saveFile: async () => null,
    writeFile: async () => {},
    readFile: async (job: { path: string }) => {
      asked.push(job.path);
      return { name: "Letter.docx", path: job.path, bytes: new Uint8Array([80, 75, 3, 4]) };
    },
  };
  const w = { printleyShop: bridge };
  (globalThis as any).window = Object.assign(w, { parent: w });
  try {
    const entry = { id: "docs:Letter.docx", app: "docs", name: "Letter.docx", at: 1, handle: { desk: true, path: "C:/Docs/Letter.docx", name: "Letter.docx" } };
    const got = await reopen(entry);
    assert.deepEqual(asked, ["C:/Docs/Letter.docx"]);
    assert.equal(got?.file.name, "Letter.docx");
    assert.equal(got?.file.size, 4);
    assert.equal(got?.handle.path, "C:/Docs/Letter.docx", "Ctrl+S can write back to the same place");

    // A file that has gone: the list says so instead of crashing.
    bridge.readFile = async () => { throw new Error("That file has been moved or deleted."); };
    assert.equal(await reopen(entry), null);
  } finally {
    delete (globalThis as any).window;
  }
});

test("outside the Windows app a path-only entry can't be opened", async () => {
  (globalThis as any).window = {};
  try {
    assert.equal(await reopen({ id: "docs:a.docx", app: "docs", name: "a.docx", at: 1, handle: { desk: true, path: "C:/a.docx", name: "a.docx" } }), null);
  } finally {
    delete (globalThis as any).window;
  }
});
