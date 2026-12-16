/** Customer uploads: validation, page counting, conversion to the PDF that is priced and printed. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { limits } from "./config.ts";
import type { Db } from "./db.ts";
import { kioskState } from "./shop.ts";
import type { Storage } from "./storage.ts";
import { AppError, bad, conflict, missing, newToken, rateLimit, sha256, uuid } from "./util.ts";

export type Kind = "pdf" | "jpg" | "png" | "docx" | "xlsx" | "pptx";

/** Office files are turned into a PDF first, and the customer checks that PDF. */
export const isOffice = (kind: string) => kind === "docx" || kind === "xlsx" || kind === "pptx";
const OFFICE_PARTS: [string, Kind][] = [["word/document.xml", "docx"], ["xl/workbook.xml", "xlsx"], ["ppt/presentation.xml", "pptx"]];

/** Decided by the bytes, never by the file name or the type the browser claims. */
export function detectKind(bytes: Uint8Array): Kind {
  const head = Buffer.from(bytes.subarray(0, 8));
  if (head.subarray(0, 5).toString() === "%PDF-") return "pdf";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpg";
  if (head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // Names inside a zip are stored uncompressed.
    const zip = Buffer.from(bytes);
    if (zip.includes("vbaProject.bin")) throw bad("Files with macros aren't accepted. Save it as a PDF and upload that.", "macros");
    const office = OFFICE_PARTS.find(([part]) => zip.includes(part));
    if (office) return office[1];
  }
  throw bad("Upload a PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), JPG or PNG file.", "bad_type");
}

async function countPdfPages(bytes: Uint8Array) {
  let pages: number;
  try {
    // A damaged file can load and only fail when its pages are read.
    pages = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  } catch (e) {
    if (e instanceof Error && /encrypt/i.test(e.message)) throw bad("This PDF is password protected. Remove the password and upload it again.", "encrypted");
    throw bad("This PDF is damaged and can't be read.", "damaged");
  }
  if (pages < 1) throw bad("This PDF has no pages.", "damaged");
  if (pages > limits.maxPages) throw bad(`A file can have at most ${limits.maxPages} pages.`, "too_long");
  return pages;
}

const A4 = { width: 595.28, height: 841.89 };

/** A photo on one A4 page, turned to match its shape, with a small margin. */
async function imageToPdf(bytes: Uint8Array, kind: "jpg" | "png") {
  const doc = await PDFDocument.create();
  let image;
  try {
    image = kind === "jpg" ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  } catch {
    throw bad("This picture is damaged and can't be read.", "damaged");
  }
  const landscape = image.width > image.height;
  const page = doc.addPage(landscape ? [A4.height, A4.width] : [A4.width, A4.height]);
  const margin = 18;
  const scale = Math.min((page.getWidth() - margin * 2) / image.width, (page.getHeight() - margin * 2) / image.height);
  const width = image.width * scale, height = image.height * scale;
  page.drawImage(image, { x: (page.getWidth() - width) / 2, y: (page.getHeight() - height) / 2, width, height });
  return doc.save();
}

export function converterPath(): string | null {
  const candidates = [process.env.PRINTLY_SOFFICE, "/usr/bin/soffice", "C:\\Program Files\\LibreOffice\\program\\soffice.exe"];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

export async function startSession(db: Db, slug: string, ip: string) {
  await rateLimit(db, `session:${sha256(ip)}`, 40, 3600);
  const [branch] = await db.query("SELECT * FROM branches WHERE slug=$1", [slug]);
  if (!branch) throw missing("This shop");
  const state = await kioskState(db, branch.id);
  if (!state.open) throw conflict(state.reason, "kiosk_closed");
  const id = randomUUID(), token = newToken();
  await db.query("INSERT INTO upload_sessions (id, branch_id, token_hash, ip_hash, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(mins => $5))", [
    id, branch.id, sha256(token), sha256(ip), limits.unpaidMinutes,
  ]);
  return { token };
}

export async function uploadSession(db: Db, token: string) {
  const [session] = await db.query("SELECT * FROM upload_sessions WHERE token_hash=$1 AND expires_at > now()", [sha256(token || "")]);
  if (!session) throw new AppError(401, "session_over", "This upload has timed out. Scan the shop's QR code again.");
  return session;
}

const publicDocument = (d: any) => ({ id: d.id, fileName: d.file_name, kind: d.kind, status: d.status, pages: d.pages, error: d.error, size: Number(d.size_bytes), shopPrints: !!d.shop_prints, product: d.product ?? null, productCount: d.product_count ?? null });

/** "cnic" or "cnic:4" for a sheet of four copies, "photos:8" for a sheet of eight. Made by the app's own tools; anything else is an ordinary file. */
function readProduct(tag: string, kind: Kind, pages: number | null) {
  const cnic = /^cnic(?::([1-8]))?$/.exec(tag);
  if (cnic && kind === "pdf" && pages! <= 2) return { product: "cnic", count: Number(cnic[1] ?? 1) };
  const photos = /^photos:(\d{1,3})$/.exec(tag);
  if (photos && kind === "pdf" && pages === 1 && Number(photos[1]) >= 1) return { product: "photos", count: Number(photos[1]) };
  return { product: null, count: null };
}

async function checkRoom(db: Db, session: any) {
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM documents WHERE session_id=$1 AND deleted_at IS NULL", [session.id]);
  if (n >= limits.maxFiles) throw bad(`You can add up to ${limits.maxFiles} files at a time.`, "too_many");
  if ((await db.query("SELECT 1 FROM orders WHERE session_id=$1", [session.id])).length) throw conflict("This order is already placed. Start a new one to add files.");
}

/** Only one big PDF is opened at a time: the server has little memory. */
let pageCounting: Promise<unknown> = Promise.resolve();

/** Pages of a PDF on disk, counted in a separate process with its own memory cap. */
export function countPagesOfFile(path: string): Promise<number> {
  const run = async () => {
    const script = join(process.cwd(), "src", "server", "pdf-pages.mjs");
    const out = await new Promise<string>((resolve, reject) =>
      execFile(process.execPath, ["--max-old-space-size=450", script, path], { timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 4096 }, (e, stdout) => (e ? reject(e) : resolve(stdout))),
    ).catch(() => "");
    let answer: { pages?: number; error?: string } = {};
    try {
      answer = JSON.parse(out);
    } catch {
      throw bad("This PDF is too complex to read. Try the smaller-file option in the app, or save it again with less in it.", "too_complex");
    }
    if (answer.error === "encrypted") throw bad("This PDF is password protected. Remove the password and upload it again.", "encrypted");
    if (!answer.pages || answer.pages < 1) throw bad("This PDF is damaged and can't be read.", "damaged");
    if (answer.pages > limits.maxPages) throw bad(`A file can have at most ${limits.maxPages} pages.`, "too_long");
    return answer.pages;
  };
  const next = pageCounting.then(run, run);
  pageCounting = next.catch(() => undefined);
  return next;
}

/**
 * A PDF too big to keep in memory. It was written to a file while it arrived;
 * only its first bytes are looked at here, and the page count is read by a child process.
 */
export async function addBigPdf(db: Db, storage: Storage, token: string, fileName: string, file: string, size: number, tag = "") {
  const session = await uploadSession(db, token);
  if (!size) throw bad("That file is empty.");
  if (size > limits.maxBigPdfBytes) throw bad(`A PDF can be at most ${Math.round(limits.maxBigPdfBytes / 1048576)} MB.`, "too_big");
  const fh = await open(file, "r");
  const head = Buffer.alloc(5);
  try {
    await fh.read(head, 0, 5, 0);
  } finally {
    await fh.close();
  }
  if (head.toString() !== "%PDF-") throw bad(`A file can be at most ${Math.round(limits.maxFileBytes / 1048576)} MB. Only a PDF can be bigger.`, "too_big");
  await checkRoom(db, session);
  const pages = await countPagesOfFile(file);
  const id = randomUUID();
  const key = `docs/${id}/original.pdf`;
  await storage.putFile(key, file);
  const name = (fileName || "document").replace(/[\u0000-\u001f\\/]/g, "").slice(-120) || "document";
  const { product, count } = readProduct(tag, "pdf", pages);
  const [row] = await db.query(
    `INSERT INTO documents (id, session_id, branch_id, file_name, kind, size_bytes, status, pages, original_key, print_key, expires_at, product, product_count)
     VALUES ($1,$2,$3,$4,'pdf',$5,'ready',$6,$7,$7, now() + make_interval(mins => $8), $9, $10) RETURNING *`,
    [id, session.id, session.branch_id, name, size, pages, key, limits.unpaidMinutes, product, count],
  );
  return publicDocument(row);
}

export async function addDocument(db: Db, storage: Storage, token: string, fileName: string, bytes: Uint8Array, tag = "") {
  const session = await uploadSession(db, token);
  if (!bytes.length) throw bad("That file is empty.");
  if (bytes.length > limits.maxFileBytes) throw bad(`A file can be at most ${Math.round(limits.maxFileBytes / 1048576)} MB.`, "too_big");
  await checkRoom(db, session);

  const kind = detectKind(bytes);
  const id = randomUUID();
  let pages: number | null = null, printKey: string | null = null, originalKey: string | null = null;
  if (kind === "pdf") {
    pages = await countPdfPages(bytes);
    printKey = originalKey = `docs/${id}/original.pdf`;
    await storage.put(originalKey, bytes);
  } else if (isOffice(kind)) {
    if (!converterPath()) throw bad("This shop can't accept Word, Excel or PowerPoint files yet. Save it as a PDF and upload that.", "no_converter");
    originalKey = `docs/${id}/original.${kind}`;
    await storage.put(originalKey, bytes);
  } else {
    const pdf = await imageToPdf(bytes, kind as "jpg" | "png");
    pages = 1;
    // Kept so the shop can place the picture itself on photo paper.
    originalKey = `docs/${id}/original.${kind}`;
    await storage.put(originalKey, bytes);
    printKey = `docs/${id}/print.pdf`;
    await storage.put(printKey, pdf);
  }
  const name = (fileName || "document").replace(/[\u0000-\u001f\\/]/g, "").slice(-120) || "document";
  const { product, count } = readProduct(tag, kind, pages);
  const [row] = await db.query(
    `INSERT INTO documents (id, session_id, branch_id, file_name, kind, size_bytes, status, pages, original_key, print_key, expires_at, product, product_count)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(mins => $11), $12, $13) RETURNING *`,
    [id, session.id, session.branch_id, name, kind, bytes.length, isOffice(kind) ? "converting" : "ready", pages, originalKey, printKey, limits.unpaidMinutes, product, count],
  );
  return publicDocument(row);
}

async function sessionDocument(db: Db, token: string, documentId: string) {
  const session = await uploadSession(db, token);
  const [doc] = await db.query("SELECT * FROM documents WHERE id=$1 AND session_id=$2 AND deleted_at IS NULL", [uuid(documentId, "File"), session.id]);
  if (!doc) throw missing("That file");
  return doc;
}

export async function listDocuments(db: Db, token: string) {
  const session = await uploadSession(db, token);
  return (await db.query("SELECT * FROM documents WHERE session_id=$1 AND deleted_at IS NULL ORDER BY created_at", [session.id])).map(publicDocument);
}

/** The customer's own preview of exactly what will be printed. */
export async function previewDocument(db: Db, storage: Storage, token: string, documentId: string) {
  const doc = await sessionDocument(db, token, documentId);
  if (doc.status !== "ready") throw conflict("This file isn't ready yet.");
  return storage.open(doc.print_key);
}

/**
 * "The preview doesn't look right": the customer lets the shop open the original
 * file and print it by hand. Without this the shop never sees a document.
 */
export async function setShopPrints(db: Db, token: string, documentId: string, on: boolean) {
  const doc = await sessionDocument(db, token, documentId);
  if (!isOffice(doc.kind)) throw bad("Only Word, Excel and PowerPoint files can be sent for the shop to print.");
  if (doc.status !== "ready") throw conflict("This file isn't ready yet.");
  if ((await db.query("SELECT 1 FROM print_jobs WHERE document_id=$1", [doc.id])).length) throw conflict("This file is part of an order.");
  const [row] = await db.query("UPDATE documents SET shop_prints=$2 WHERE id=$1 RETURNING *", [doc.id, on]);
  return publicDocument(row);
}

export async function deleteFiles(db: Db, storage: Storage, doc: { id: string; original_key: string | null; print_key: string | null }) {
  for (const key of new Set([doc.original_key, doc.print_key])) if (key) await storage.delete(key);
  await db.query("UPDATE documents SET status='deleted', deleted_at=now(), original_key=NULL, print_key=NULL, file_name='(deleted)' WHERE id=$1", [doc.id]);
}

export async function removeDocument(db: Db, storage: Storage, token: string, documentId: string) {
  const doc = await sessionDocument(db, token, documentId);
  if ((await db.query("SELECT 1 FROM print_jobs WHERE document_id=$1", [doc.id])).length) throw conflict("This file is part of an order.");
  await deleteFiles(db, storage, doc as any);
}

/** Runs the office converter without a shell, on fixed file names, with a time limit. */
async function officeToPdf(bytes: Uint8Array, kind: string) {
  const soffice = converterPath();
  if (!soffice) throw new Error("No converter installed");
  const dir = await mkdtemp(join(tmpdir(), "printly-convert-"));
  try {
    const input = join(dir, `input.${isOffice(kind) ? kind : "docx"}`);
    await writeFile(input, bytes);
    await new Promise<void>((resolve, reject) =>
      execFile(
        soffice,
        [`-env:UserInstallation=${pathToFileURL(join(dir, "profile")).href}`, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, input],
        { timeout: 90_000, killSignal: "SIGKILL" },
        (e) => (e ? reject(e) : resolve()),
      ),
    );
    return new Uint8Array(await readFile(join(dir, "input.pdf")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Converts one waiting office file. Returns false when there is nothing to do. */
export async function convertNext(db: Db, storage: Storage, convert = officeToPdf): Promise<boolean> {
  // Claimed by pushing created_at forward, so a second worker skips it while this one works.
  const [doc] = await db.query(
    `UPDATE documents SET created_at = now() + interval '3 minutes'
     WHERE id = (SELECT id FROM documents WHERE status='converting' AND deleted_at IS NULL AND created_at <= now() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
  );
  if (!doc) return false;
  try {
    const pdf = await convert(await storage.get(doc.original_key), doc.kind);
    const pages = await countPdfPages(pdf);
    const key = `docs/${doc.id}/print.pdf`;
    await storage.put(key, pdf);
    await db.query("UPDATE documents SET status='ready', pages=$2, print_key=$3 WHERE id=$1 AND status='converting'", [doc.id, pages, key]);
  } catch (e) {
    const message = e instanceof AppError ? e.message : "This file couldn't be converted. Save it as a PDF and upload that.";
    await db.query("UPDATE documents SET status='failed', error=$2 WHERE id=$1", [doc.id, message]);
  }
  return true;
}
