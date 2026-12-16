/**
 * Loaded into the demo server (`npm run demo`) before anything else: it may
 * connect to this computer only. Anything else (the live database, mail, AI,
 * tax services) is refused, even if a setting was missed.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded with --require, before the app
const net = require("node:net");

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "::", "0.0.0.0", "::ffff:127.0.0.1"]);

/** The host a socket is being opened to; null for a local pipe. */
function hostOf(args) {
  let first = args[0];
  // net.connect() hands on its arguments already normalised, as one array.
  if (Array.isArray(first)) first = first[0];
  if (first && typeof first === "object") return first.path ? null : String(first.host || "localhost");
  if (typeof first === "string" && Number.isNaN(Number(first))) return null;
  return String(typeof args[1] === "string" ? args[1] : "localhost");
}

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const host = hostOf(args);
  if (host !== null && !LOCAL.has(host.toLowerCase())) {
    const error = new Error(`Demo mode: a connection to ${host} was refused. The demo uses this computer only.`);
    error.code = "EDEMOLOCALONLY";
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return connect.apply(this, args);
};
