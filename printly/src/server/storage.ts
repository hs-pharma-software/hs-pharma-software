/** Private file storage. Nothing here is ever served by URL: the API reads it after checking the caller. */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array>;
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
    get: (key) => readFile(path(key)),
    delete: (key) => rm(path(key), { force: true }),
  };
}
