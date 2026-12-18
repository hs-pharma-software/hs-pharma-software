/**
 * Inside the phone app there is no Electron: the same actions are asked of the
 * app through its message channel. On a computer this file does nothing.
 */
const app = (window as any).PrintLeyApp as { postMessage(message: string): void } | undefined;

if (app) {
  const waiting = new Map<number, [(value: any) => void, (error: Error) => void]>();
  let next = 0;
  const ask = (method: string, args: Record<string, unknown>) =>
    new Promise<any>((resolve, reject) => {
      waiting.set(++next, [resolve, reject]);
      app.postMessage(JSON.stringify({ id: next, method, ...args }));
    });
  (window as any).plReply = (id: number, value: unknown, error: string | null) => {
    const found = waiting.get(id);
    waiting.delete(id);
    if (found) error ? found[1](new Error(error)) : found[0](value);
  };

  const toText = (bytes: Uint8Array) => {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary);
  };
  const toBytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const chosen = new Map<string, File>();

  (window as any).tools = {
    info: async () => ({ folder: "My files" }),
    chooseFolder: async () => "My files",
    openFolder: async () => {},
    save: ({ name, bytes }: { name: string; bytes: Uint8Array }) => ask("save", { name, data: toText(bytes) }),
    scanners: async () => [],
    scan: async () => {
      throw new Error("Use Scan document on the home screen.");
    },
    pathOf(file: File) {
      chosen.set(file.name, file);
      return file.name;
    },
    fetchUrl: async (address: string) => {
      const got = await ask("fetchUrl", { url: address });
      return { bytes: toBytes(got.data), type: String(got.type ?? "") };
    },
    // A finished file opens in the app's own viewer. The name is the last part of "My files › name".
    showFile: async (path: string) => void (await ask("showFile", { name: path.split("›").pop()!.trim() })),
    htmlToPdf: async ({ url, file }: { url?: string; file?: string }) => toBytes(await ask("htmlToPdf", url ? { url } : { html: await chosen.get(file!)!.text() })),
  };
  document.body.classList.add("phone");
}
