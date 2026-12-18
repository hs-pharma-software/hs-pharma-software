const $ = (id) => document.getElementById(id);
const api = window.receive;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "");
const mb = (n) => `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`;
let until = 0;
let kept = new Set(); // "Keep in queue": hidden here, still waiting in the shop window's queue
let drawn = "";

async function run(job) {
  $("error").hidden = true;
  try { await job(); } catch (e) { $("error").textContent = clean(e); $("error").hidden = false; }
  await refresh();
}

async function newCode() {
  const r = await api.pair();
  const svg = new DOMParser().parseFromString(r.svg, "image/svg+xml").documentElement;
  $("qr").replaceChildren(document.importNode(svg, true));
  until = r.expires;
}

async function refresh() {
  const s = await api.state();
  $("off").hidden = s.enabled;
  $("on").hidden = !s.enabled;
  $("where").textContent = s.enabled && s.addresses.length ? `Wi-Fi address ${s.addresses[0]}` : "Phones on this Wi-Fi";
  if (!s.enabled) return;
  if (!until || Date.now() > until) { try { await newCode(); } catch (e) { $("qr").textContent = clean(e); until = 0; } }
  $("left").textContent = until ? `${Math.max(0, Math.ceil((until - Date.now()) / 1000))} seconds` : "…";

  const arriving = s.uploads ?? [];
  $("incoming-box").hidden = !arriving.length;
  $("incoming").replaceChildren(...arriving.map((u) => el("li", {}, el("div", {}, el("strong", { textContent: u.name || "PDF" }), el("small", { textContent: `${u.from} · ${mb(u.received)} of ${mb(u.size)} · ${u.live ? "receiving" : "paused, waiting for the phone"}` }), el("progress", { max: u.size, value: u.received })))));

  const key = JSON.stringify([s.devices, s.jobs.map((j) => [j.id, j.state]), [...kept]]);
  if (key === drawn) return;
  drawn = key;
  const waiting = s.jobs.filter((j) => ["awaiting_approval", "queued", "needs_attention", "on_hold_payment"].includes(j.state) && !kept.has(j.id));
  const recent = s.jobs.filter((j) => !waiting.includes(j)).slice(0, 4);
  const line = (j) => `${j.from} · ${j.copies} ${j.copies === 1 ? "copy" : "copies"}${j.colour ? " · colour" : " · black & white"}${j.duplex !== "none" ? " · both sides" : ""}`;
  const b = (text, fn, cls = "ghost") => el("button", { type: "button", className: cls, textContent: text, onclick: () => run(fn) });
  $("files").replaceChildren(...(waiting.length || recent.length ? [
    ...waiting.map((j) => el("li", {}, el("div", {}, el("strong", { textContent: j.name }), el("small", { textContent: line(j) })),
      el("div", { className: "act" },
        ...(j.state === "on_hold_payment" ? [el("span", { className: "tag warn", textContent: "Waiting for payment" })] : [b("Print now", () => api.release({ id: j.id }), "")]),
        b("Keep in queue", async () => { kept.add(j.id); }),
        b("Reject", () => api.reject(j.id))))),
    ...recent.map((j) => el("li", {}, el("div", {}, el("strong", { textContent: j.name }), el("small", { textContent: line(j) })), el("span", { className: "tag", textContent: j.state.replace("_", " ") }))),
  ] : [el("li", { textContent: "Nothing yet. Files from paired phones appear here." })]));
  $("devices").replaceChildren(...(s.devices.length ? s.devices.map((d) => el("li", {}, el("div", {}, el("strong", { textContent: d.name }), el("small", { textContent: `Paired ${new Date(d.pairedAt).toLocaleDateString()}` })), b("Remove", () => confirm(`Stop ${d.name} from sending files here?`) ? api.revoke(d.id) : undefined))) : [el("li", { textContent: "No phones paired yet. Scan the code above." })]));
}

$("turn-on").onclick = () => run(async () => { await api.enable(true); });
$("again").onclick = () => run(newCode);
$("close").onclick = () => api.close();
setInterval(() => void refresh().catch(() => {}), 1500);
void refresh().catch((e) => { $("error").textContent = clean(e); $("error").hidden = false; });
