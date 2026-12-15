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

void refresh();
setInterval(refresh, 5000);
