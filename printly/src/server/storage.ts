/** Private file storage. Nothing here is ever served by URL: the API reads it after checking the caller. */
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";

export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Takes a file already on this machine (a big upload) without reading it into memory. The source is gone afterwards. */
  putFile(key: string, source: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** The file as a stream, so a big one is never held in memory. */
  open(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number }>;
  delete(key: string): Promise<void>;
}

// Keys are made by the server; this is the guard against one that isn't.
const KEY = /^docs\/[0-9a-f-]{36}\/(original|print)\.(pdf|jpg|png|docx|xlsx|pptx)$/;

export function localStorage(root = process.env.PRINTLY_STORAGE_DIR || join(process.cwd(), "data", "files")): Storage {
  const path = (key: string) => {
    if (!KEY.test(key)) throw new Error("Bad storage key");
    return join(root, key);
  };
  return {
    async put(key, bytes) {
      await mkdir(dirname(path(key)), { recursive: true });
      await writeFile(path(key), bytes, { mode: 0o600 });
    },
    async putFile(key, source) {
      await mkdir(dirname(path(key)), { recursive: true });
      try {
        await rename(source, path(key));
      } catch {
        // Another disk: copy, then remove the original.
        await copyFile(source, path(key));
        await rm(source, { force: true });
      }
    },
    get: (key) => readFile(path(key)),
    async open(key) {
      const size = (await stat(path(key))).size;
      return { stream: Readable.toWeb(createReadStream(path(key))) as ReadableStream<Uint8Array>, size };
    },
    delete: (key) => rm(path(key), { force: true }),
  };
}
