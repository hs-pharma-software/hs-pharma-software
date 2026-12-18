/**
 * In an ordinary browser, from the tiles on the shop's Overview page. Files are
 * still handled on the computer and saved as downloads; the website is asked only
 * which tools this shop has. Does nothing in the Windows or phone app.
 */
if (!(window as any).tools) {
  const chosen = new Map<string, File>();
  (window as any).tools = {
    async info() {
      const res = await fetch("/api/shop/overview");
      if (res.status === 401 || res.status === 403) {
        location.href = "/login";
        await new Promise(() => {});
      }
      if (!res.ok) throw new Error("Couldn't check your shop. Reload the page.");
      const shop = await res.json();
      return { folder: "your Downloads folder", off: shop.tenant.tools_off, premium: shop.premium === true };
    },
    chooseFolder: async () => "your Downloads folder",
    openFolder: async () => {},
    async save({ name, bytes }: { name: string; bytes: Uint8Array }) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return `Downloads › ${name}`;
    },
    scanners: async () => {
      throw new Error("A browser can't use the scanner. Open PrintLey Shop on the computer the scanner is connected to, or add pictures that were already scanned.");
    },
    scan: async () => new Uint8Array(),
    pathOf(file: File) {
      chosen.set(file.name, file);
      return file.name;
    },
    htmlToPdf: async () => {
      throw new Error("Saving a web page as PDF works in the PrintLey Windows app and phone app.");
    },
  };
  document.body.classList.add("web");
  if (matchMedia("(max-width: 900px)").matches) document.body.classList.add("phone");
}
// A page within the shop's portal shows the tool and nothing around it.
if (new URLSearchParams(location.search).has("embed")) document.body.classList.add("embed");
