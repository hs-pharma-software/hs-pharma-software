const $ = (id) => document.getElementById(id);
const api = window.printley;

async function run(action) {
  $("error").hidden = true;
  try {
    await action();
  } catch (e) {
    // Electron prefixes "Error invoking remote method 'x': Error: ".
    $("error").textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, "");
    $("error").hidden = false;
  }
  await refresh();
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function options(select, printers, chosen) {
  if (document.activeElement === select) return;
  select.replaceChildren(el("option", { value: "", textContent: "Any printer that can" }), ...printers.map((p) => el("option", { value: p.id, textContent: p.system_name })));
  select.value = chosen ?? "";
}

const HEALTH = { ready: "Ready", offline: "Offline", paper_out: "Out of paper", jam: "Paper jam", error: "Needs attention", unknown: "Status unknown" };

let drawn = "";
function list(printers) {
  const key = JSON.stringify(printers);
  if (key === drawn) return; // don't pull a button from under the pointer
  drawn = key;
  $("printers").replaceChildren(
    ...printers.map((p) => {
      const button = (label, action) => el("button", { type: "button", className: "ghost", textContent: label, onclick: () => run(action) });
      return el(
        "li",
        {},
        el("div", {}, el("strong", { textContent: p.system_name }), el("small", { textContent: `${p.capabilities.colour ? "Colour" : "Black & white"}${p.capabilities.duplex ? " · both sides" : ""}` })),
        el("span", { className: `tag ${p.health === "ready" ? "good" : "warn"}`, textContent: HEALTH[p.health] ?? p.health }),
        el(
          "div",
          { className: "buttons" },
          button("Printer settings", () => api.dialog({ name: p.system_name, kind: "preferences" })),
          button("Properties", () => api.dialog({ name: p.system_name, kind: "properties" })),
          button("Test page", () => api.test(p.system_name)),
        ),
      );
    }),
  );
  if (!printers.length) $("printers").replaceChildren(el("li", { textContent: "Looking for printers…" }));
}

async function refresh() {
  const s = await api.state();
  $("connect").hidden = s.connected;
  $("main").hidden = !s.connected;
  $("renderer").hidden = s.renderer;
  $("status").textContent = !s.connected ? "Not connected" : s.online ? "Online" : "No internet";
  $("status").className = `tag ${s.connected && s.online ? "good" : "warn"}`;
  $("startup").checked = s.startWithWindows;
  $("log").textContent = s.log.join("\n");
  if (!s.settings) return;
  const { settings } = s;
  $("shop").textContent = settings.shop;
  options($("bw"), settings.printers, settings.bwPrinterId);
  options($("colour"), settings.printers.filter((p) => p.capabilities.colour), settings.colourPrinterId);
  $("auto").checked = settings.autoPrint;
  list(settings.printers);
}

$("connect").onsubmit = (e) => {
  e.preventDefault();
  void run(() => api.connect({ server: $("server").value, code: $("code").value }));
};
$("bw").onchange = (e) => run(() => api.save({ bwPrinterId: e.target.value || null }));
$("colour").onchange = (e) => run(() => api.save({ colourPrinterId: e.target.value || null }));
$("auto").onchange = (e) => run(() => api.save({ autoPrint: e.target.checked }));
$("startup").onchange = (e) => run(() => api.startWithWindows(e.target.checked));
$("orders").onclick = () => run(() => api.orders());
$("disconnect").onclick = () => confirm("Stop printing from this computer?") && run(() => api.disconnect());
$("tools").onclick = () => run(() => api.tools());
$("studio").onclick = () => run(() => api.studio());
$("get-renderer").onclick = () => run(() => api.getRenderer());

// ── Offline LAN printing ──
const STATE = { awaiting_approval: ["Awaiting approval", "warn"], queued: ["Queued", "warn"], on_hold_payment: ["Waiting for online payment", "warn"], submitting: ["Sending to printer", "warn"], sent: ["Sent to printer", "good"], printed: ["Printed", "good"], needs_attention: ["Needs attention", "warn"], cancelled: ["Cancelled", ""], rejected: ["Rejected", ""] };
let lanDrawn = "";
let pairUntil = 0;
async function lanRefresh() {
  const s = await api.lanState();
  const on = $("lan-on");
  if (document.activeElement !== on) on.checked = s.enabled;
  $("lan-body").hidden = !s.enabled;
  if (!s.enabled) { pairUntil = 0; $("lan-qr").hidden = true; return; }
  const printerSelect = $("lan-printer");
  if (document.activeElement !== printerSelect) {
    printerSelect.replaceChildren(el("option", { value: "", textContent: "Choose a printer" }), ...s.printers.map((p) => el("option", { value: p.name, textContent: p.name })));
    printerSelect.value = s.printer;
  }
  if (document.activeElement !== $("lan-mode")) $("lan-mode").value = s.mode;
  $("lan-auto-warn").hidden = s.mode !== "auto";
  $("lan-fw").hidden = s.firewall;
  const printer = s.printers.find((p) => p.name === s.printer);
  $("lan-state").className = `note ${s.running && printer ? "good" : "warn"}`;
  $("lan-state").textContent = !s.running ? "Not running." : !s.printer ? "Choose a printer to be ready." : `Ready on ${s.addresses.join(", ") || "no network found"} · printing to ${s.printer}${printer && printer.health !== "ready" ? ` (${HEALTH[printer.health] ?? printer.health})` : ""}`;
  if (pairUntil && Date.now() > pairUntil) { pairUntil = 0; $("lan-qr").hidden = true; }
  else if (pairUntil) $("lan-left").textContent = `${Math.max(0, Math.ceil((pairUntil - Date.now()) / 1000))} seconds`;
  const mb = (n) => `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`;
  const arriving = s.uploads ?? [];
  $("lan-uploads-box").hidden = !arriving.length;
  $("lan-uploads").replaceChildren(...arriving.map((u) => el("li", {}, el("div", {}, el("strong", { textContent: u.name || "PDF" }), el("small", { textContent: `${u.from} · ${mb(u.received)} of ${mb(u.size)} · ${Math.floor((u.received * 100) / u.size)}% · ${u.live ? "receiving" : "waiting for the phone to carry on"}` }), el("progress", { max: u.size, value: u.received, style: "width:100%" })), el("span", { className: `tag ${u.live ? "good" : "warn"}`, textContent: u.live ? "Receiving" : "Paused" }))));
  const key = JSON.stringify([s.devices, s.jobs]);
  if (key === lanDrawn || document.activeElement?.closest?.("#lan-jobs")) return;
  lanDrawn = key;
  $("lan-devices").replaceChildren(...(s.devices.length ? s.devices.map((d) => el("li", {}, el("div", {}, el("strong", { textContent: d.name }), el("small", { textContent: `Paired ${new Date(d.pairedAt).toLocaleDateString()}` })), el("button", { type: "button", className: "ghost", textContent: "Remove", onclick: () => confirm(`Stop ${d.name} from sending prints here?`) && run(() => api.lanRevoke(d.id)) }))) : [el("li", { textContent: "No phones are paired yet." })]));
  $("lan-jobs").replaceChildren(...(s.jobs.length ? s.jobs.map((j) => {
    const [label, tone] = STATE[j.state] ?? [j.state, "warn"];
    const cash = el("input", { type: "number", min: "0", step: "1", placeholder: "Cash received (Rs)", value: j.cash ?? "", style: "width:9em" });
    const b = (text, fn, cls = "ghost") => el("button", { type: "button", className: cls, textContent: text, onclick: () => run(fn) });
    const open = ["awaiting_approval", "queued", "needs_attention"].includes(j.state);
    return el("li", {}, el("div", {}, el("strong", { textContent: j.name }), el("small", { textContent: `${j.from} · ${j.copies} ${j.copies === 1 ? "copy" : "copies"}${j.colour ? " · colour" : ""}${j.duplex !== "none" ? " · both sides" : ""} · ${j.pay === "online" ? "online payment" : "cash"}${j.detail ? ` · ${j.detail}` : ""}` })), el("span", { className: `tag ${tone}`, textContent: label }),
      el("div", { className: "buttons" },
        ...(open ? [cash, b("Release to print", () => api.lanRelease({ id: j.id, cash: cash.value === "" ? undefined : Number(cash.value) }), ""), b("Reject", () => api.lanReject(j.id))] : []),
        ...(j.state === "on_hold_payment" ? [cash, b("Customer paid cash", () => api.lanPaidCash({ id: j.id, cash: Number(cash.value || 0) })), b("Reject", () => api.lanReject(j.id))] : []),
        ...(j.state === "needs_attention" || j.state === "sent" ? [b("It printed", () => api.lanMarkPrinted(j.id))] : [])));
  }) : [el("li", { textContent: "No jobs yet." })]));
}
$("lan-on").onchange = (e) => run(() => api.lanSet({ enabled: e.target.checked }).then(lanRefresh));
$("lan-printer").onchange = (e) => run(() => api.lanSet({ printer: e.target.value }));
$("lan-mode").onchange = (e) => run(() => api.lanSet({ mode: e.target.value }));
$("lan-fw-btn").onclick = () => run(() => api.lanFirewall());
$("lan-pair").onclick = () => run(async () => {
  const r = await api.lanPair();
  const doc = new DOMParser().parseFromString(r.svg, "image/svg+xml").documentElement;
  doc.setAttribute("width", "260"); doc.setAttribute("height", "260");
  $("lan-qr-img").replaceChildren(document.importNode(doc, true));
  pairUntil = r.expires; $("lan-qr").hidden = false;
});
setInterval(() => void lanRefresh().catch(() => {}), 2500);
void lanRefresh().catch(() => {});

void refresh();
setInterval(refresh, 5000);
