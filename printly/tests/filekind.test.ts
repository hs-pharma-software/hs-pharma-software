import assert from "node:assert/strict";
import { test } from "node:test";
import { realKind } from "../src/ui/filekind.ts";

const b = (s: string) => new TextEncoder().encode(s);

test("a file is judged by its first bytes, not its name", () => {
  assert.equal(realKind(b("%PDF-1.7\n"), "photo.jpg"), "pdf");
  assert.equal(realKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]), "a.pdf"), "jpg");
  assert.equal(realKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "a.bin"), "png");
  assert.equal(realKind(b("MZ program"), "invoice.pdf"), "other");
});

test("Office files are told apart, and macros are never opened", () => {
  assert.equal(realKind(b("PK\x03\x04 word/document.xml"), "a.docx"), "docx");
  assert.equal(realKind(b("PK\x03\x04 xl/workbook.xml"), "a.xlsx"), "xlsx");
  assert.equal(realKind(b("PK\x03\x04 word/document.xml vbaProject.bin"), "a.docm"), "other");
  assert.equal(realKind(b("PK\x03\x04 something else"), "a.zip"), "other");
});

test("a table needs a .csv name and must be text", () => {
  assert.equal(realKind(b("a,b\n1,2\n"), "p.csv"), "csv");
  assert.equal(realKind(b("a,b\n1,2\n"), "p.txt"), "other");
  assert.equal(realKind(new Uint8Array([97, 0, 98]), "p.csv"), "other");
});
