/**
 * A self-signed certificate for the shop computer's own receiver. The phone does
 * not trust any authority: it remembers this certificate's fingerprint from the
 * pairing QR and accepts only that one. So the certificate itself carries no
 * names, only a key.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const len = (n: number) => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const oid = (bytes: number[]) => der(0x06, Buffer.from(bytes));
const OID_ECDSA_SHA256 = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02];
const OID_CN = [0x55, 0x04, 0x03];
const name = (cn: string) => der(0x30, der(0x31, der(0x30, oid(OID_CN), der(0x0c, Buffer.from(cn)))));
const utc = (d: Date) => der(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`));

export interface Identity {
  /** PEM private key and certificate. */
  key: string;
  cert: string;
  /** SHA-256 of the certificate, in hex: what the phone pins. */
  fingerprint: string;
}

export function fingerprintOf(certDer: Buffer) {
  return createHash("sha256").update(certDer).digest("hex");
}

export function makeIdentity(commonName = "PrintLey Shop", years = 20): Identity {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const signature = der(0x30, oid(OID_ECDSA_SHA256));
  const from = new Date(Date.now() - 24 * 3600_000), to = new Date(from.getTime() + years * 365 * 24 * 3600_000);
  const serial = randomBytes(8); serial[0] &= 0x7f; if (serial[0] === 0) serial[0] = 1;
  const tbs = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), signature, name(commonName), der(0x30, utc(from), utc(to)), name(commonName), spki);
  const sig = sign("sha256", tbs, { key: privateKey, dsaEncoding: "der" });
  const cert = der(0x30, tbs, signature, der(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const pem = (label: string, body: Buffer) => `-----BEGIN ${label}-----\n${body.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END ${label}-----\n`;
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), cert: pem("CERTIFICATE", cert), fingerprint: fingerprintOf(cert) };
}
