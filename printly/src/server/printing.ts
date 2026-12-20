/**
 * The print queue and the agent's side of it.
 *
 * One rule decides what happens when contact is lost: before the agent says
 * "submitting", nothing can be on paper, so the job goes back in the queue.
 * From "submitting" on it might be, so a person decides. Nothing is printed
 * twice on a guess.
 */
import { standing } from "./campaigns.ts";
import { logoWanted, stampLogo, STAMP_MOST_BYTES } from "./brand.ts";
import { randomUUID } from "node:crypto";
import { PHOTO_SIZES } from "../layout.ts";
import { requirePlatform, requireShop } from "./auth.ts";
import type { Session } from "./auth.ts";
import { limits } from "./config.ts";
import type { Db, Q, Row } from "./db.ts";
import { deleteFiles } from "./documents.ts";
import { notify, requireRefund } from "./orders.ts";
import { compose, needsCompose, pictureAsPage } from "./compose.ts";
import { supports } from "./pricing.ts";
import type { PrintOptions } from "./pricing.ts";
import { applyPrintSettings, canSetUp, presetKey } from "./shop.ts";
import type { Storage } from "./storage.ts";
import { AppError, audit, bad, conflict, missing, newToken, rateLimit, sha256, text, uuid } from "./util.ts";

export interface Agent {
  id: string;
  branch_id: string;
  name: string;
}

export async function pairAgent(db: Db, input: any, ip: string) {
  await rateLimit(db, `pair:${sha256(ip)}`, 10, 600);
  const code = text(input?.code, "Pairing code", { max: 20 }).toUpperCase();
  const name = text(input?.name, "Computer name", { max: 80 });
  return db.tx(async (q) => {
    const [used] = await q.query("UPDATE pairing_codes SET used_at=now() WHERE code_hash=$1 AND used_at IS NULL AND expires_at > now() RETURNING branch_id", [sha256(code)]);
    if (!used) throw new AppError(401, "bad_code", "That code is wrong or has expired. Make a new one in the shop portal.");
    const id = randomUUID(), token = newToken();
    await q.query("INSERT INTO agents (id, branch_id, name, token_hash, last_seen_at) VALUES ($1,$2,$3,$4,now())", [id, used.branch_id, name, sha256(token)]);
    const [b] = await q.query("SELECT name, tenant_id FROM branches WHERE id=$1", [used.branch_id]);
    await audit(q, b.tenant_id, id, "agent.paired", id, { name });
    return { agentId: id, token, shop: b.name };
  });
}

export async function agentFromToken(db: Db, token: string): Promise<Agent> {
  const [agent] = token ? await db.query<Agent>("SELECT id, branch_id, name FROM agents WHERE token_hash=$1 AND revoked_at IS NULL", [sha256(token)]) : [];
  if (!agent) throw new AppError(401, "agent_unknown", "This computer is no longer connected to the shop.");
  return agent;
}

/** A fresh token for the same computer; the old one stops working at once. */
export async function rotateToken(db: Db, agent: Agent) {
  const token = newToken();
  await db.query("UPDATE agents SET token_hash=$2 WHERE id=$1", [agent.id, sha256(token)]);
  return { token };
}

const HEALTH = ["ready", "offline", "paper_out", "jam", "error", "unknown"];

export async function heartbeat(db: Db, agent: Agent, input: any) {
  await db.query("UPDATE agents SET last_seen_at=now(), version=$2 WHERE id=$1", [agent.id, text(input?.version, "Version", { max: 20, optional: true })]);
  const seen: string[] = [];
  for (const p of Array.isArray(input?.printers) ? input.printers.slice(0, 30) : []) {
    const systemName = text(p?.systemName, "Printer name", { max: 200 });
    const caps = {
      colour: !!p.capabilities?.colour,
      duplex: !!p.capabilities?.duplex,
      paper: (Array.isArray(p.capabilities?.paper) ? p.capabilities.paper : []).filter((x: unknown) => typeof x === "string").slice(0, 20),
      auto: !!p.capabilities?.auto,
      photo: !!p.capabilities?.photo,
      sizes: PHOTO_SIZES.map((s) => s.id).filter((id) => Array.isArray(p.capabilities?.sizes) && p.capabilities.sizes.includes(id)),
    };
    seen.push(systemName);
    // New printers arrive switched off: the owner chooses which ones take customer jobs.
    await db.query(
      `INSERT INTO printers (id, branch_id, agent_id, system_name, label, capabilities, health) VALUES ($1,$2,$3,$4,$4,$5::jsonb,$6)
       ON CONFLICT (agent_id, system_name) DO UPDATE SET capabilities=excluded.capabilities, health=excluded.health`,
      [randomUUID(), agent.branch_id, agent.id, systemName, JSON.stringify(caps), HEALTH.includes(p.health) ? p.health : "unknown"],
    );
  }
  await db.query("UPDATE printers SET health='offline' WHERE agent_id=$1 AND NOT (system_name IN (SELECT jsonb_array_elements_text($2::jsonb)))", [agent.id, JSON.stringify(seen)]);
  // Test pages asked for in the portal are handed out once.
  const tests = await db.query<{ system_name: string }>("UPDATE printers SET test_requested_at=NULL WHERE agent_id=$1 AND test_requested_at > now() - interval '5 minutes' RETURNING system_name", [agent.id]);
  const enabled = await db.query<{ system_name: string }>("SELECT system_name FROM printers WHERE agent_id=$1 AND enabled", [agent.id]);
  return { intervalSeconds: limits.agentHeartbeatSeconds, enabled: enabled.map((p) => p.system_name), testPages: tests.map((p) => p.system_name) };
}

/** What the desktop app shows: this computer's printers and the shop's two choices. */
export async function agentSettings(db: Db, agent: Agent) {
  const [b] = await db.query("SELECT b.name, b.slug, b.bw_printer_id, b.colour_printer_id, b.auto_print, t.id AS tenant_id, t.tools_off FROM branches b JOIN tenants t ON t.id=b.tenant_id WHERE b.id=$1", [agent.branch_id]);
  const printers = await db.query("SELECT id, system_name, enabled, health, capabilities FROM printers WHERE agent_id=$1 ORDER BY label", [agent.id]);
  return { shop: b.name, slug: b.slug, autoPrint: b.auto_print, bwPrinterId: b.bw_printer_id, colourPrinterId: b.colour_printer_id, printers, toolsOff: b.tools_off, premium: (await standing(db, "shop", b.tenant_id)).premium };
}

/** The paired computer may choose printers for its own shop, and nothing about money. */
export async function saveAgentSettings(db: Db, agent: Agent, input: any) {
  const [b] = await db.query("SELECT tenant_id FROM branches WHERE id=$1", [agent.branch_id]);
  await db.tx((q) => applyPrintSettings(q, b.tenant_id, agent.branch_id, input));
  await audit(db, b.tenant_id, agent.id, "printing.settings", agent.branch_id);
}

/** Jobs whose agent went quiet. */
export async function recoverLeases(db: Db) {
  await db.tx(async (q) => {
    const safe = await q.query(
      `UPDATE print_jobs SET state='queued', agent_id=NULL, printer_id=NULL, lease_until=NULL, detail='The print computer stopped responding; queued again'
       WHERE state IN ('claimed','downloading') AND lease_until < now() RETURNING id`,
    );
    for (const job of safe) await q.query("UPDATE print_attempts SET outcome='abandoned', ended_at=now() WHERE job_id=$1 AND ended_at IS NULL", [job.id]);
    const unsure = await q.query(
      `UPDATE print_jobs j SET state='needs_attention', lease_until=NULL, detail='Contact was lost while printing. Check the printer before printing again.'
       FROM orders o, branches b WHERE j.state IN ('submitting','submitted','printing') AND j.lease_until < now() AND o.id=j.order_id AND b.id=j.branch_id
       RETURNING j.id, j.branch_id, b.tenant_id, o.collection_code`,
    );
    for (const job of unsure) {
      await q.query("UPDATE print_attempts SET outcome='uncertain', ended_at=now() WHERE job_id=$1 AND ended_at IS NULL", [job.id]);
      await notify(q, job.tenant_id, job.branch_id, "needs_attention", `Check the printer: job ${job.collection_code} may or may not have printed.`);
    }
  });
}

export async function claimJob(db: Db, agent: Agent) {
  await recoverLeases(db);
  return db.tx(async (q) => {
    const mine = await q.query("SELECT * FROM printers WHERE agent_id=$1 AND health IN ('ready','unknown')", [agent.id]);
    if (!mine.length) return null;
    // One job at a time per computer.
    if ((await q.query("SELECT 1 FROM print_jobs WHERE agent_id=$1 AND state IN ('claimed','downloading','submitting') LIMIT 1", [agent.id])).length) return null;
    const [route] = await q.query("SELECT bw_printer_id, colour_printer_id, presets FROM branches WHERE id=$1", [agent.branch_id]);
    // Ordinary prints use the switched-on printers, keeping photo-paper ones for last.
    const reserved = new Set(Object.values(route.presets ?? {}));
    const printers = mine.filter((p) => p.enabled).sort((a, b) => Number(reserved.has(a.id)) - Number(reserved.has(b.id)));
    const able = (p: Row, options: PrintOptions) => supports({ ...p.capabilities, colour: !!p.capabilities.colour, duplex: !!p.capabilities.duplex, paper: p.capabilities.paper ?? [] }, options);
    // The shop's chosen printer for this kind of work, wherever it is plugged in.
    const chosen = await q.query("SELECT * FROM printers WHERE id IN ($1::uuid, $2::uuid) AND enabled", [route.bw_printer_id, route.colour_printer_id]);
    const waiting = await q.query(
      `SELECT j.*, o.collection_code FROM print_jobs j JOIN orders o ON o.id=j.order_id
       WHERE j.branch_id=$1 AND j.state='queued' AND j.not_before <= now() AND o.pay_state='paid'
       ORDER BY o.paid_at, j.seq LIMIT 20 FOR UPDATE OF j SKIP LOCKED`,
      [agent.branch_id],
    );
    for (const job of waiting) {
      const preset = presetKey(job.options);
      const wanted = chosen.find((p) => p.id === (job.options.colour ? route.colour_printer_id : route.bw_printer_id));
      const ready = preset ? route.presets?.[preset] : undefined;
      // Photo paper and high quality go to the printer the shop set up for them, or, with none set up,
      // to one this computer can set up itself.
      const fits = (p: Row) => able(p, job.options) && (!preset || canSetUp(p.capabilities, job.options));
      // Otherwise, if the chosen printer can do this job, only it will: a B&W job must not drift to the colour printer.
      const printer = ready
        ? mine.find((p) => p.id === ready && able(p, job.options))
        : wanted && fits(wanted) ? printers.find((p) => p.id === wanted.id) : printers.find(fits);
      if (!printer) continue;
      const number = job.attempts + 1, attemptId = randomUUID();
      await q.query("UPDATE print_jobs SET state='claimed', agent_id=$2, printer_id=$3, attempts=$4, detail=NULL, lease_until = now() + make_interval(secs => $5) WHERE id=$1", [job.id, agent.id, printer.id, number, limits.leaseSeconds]);
      await q.query("INSERT INTO print_attempts (id, job_id, agent_id, printer_id, number) VALUES ($1,$2,$3,$4,$5)", [attemptId, job.id, agent.id, printer.id, number]);
      return { jobId: job.id as string, attemptId, printer: printer.system_name as string, options: job.options, collectionCode: job.collection_code as string };
    }
    return null;
  });
}

/** The job, only if this agent holds this attempt right now. */
async function heldJob(q: Q, agent: Agent, jobId: string, attemptId: string) {
  const [job] = await q.query(
    `SELECT j.* FROM print_jobs j JOIN print_attempts a ON a.job_id=j.id
     WHERE j.id=$1 AND a.id=$2 AND a.agent_id=$3 AND j.agent_id=$3 AND j.branch_id=$4 AND a.number=j.attempts FOR UPDATE OF j`,
    [uuid(jobId, "Job"), uuid(attemptId, "Attempt"), agent.id, agent.branch_id],
  );
  if (!job) throw conflict("This job is no longer yours to print.", "lost_claim");
  return job;
}

/** The pages as they were uploaded, before any choice of paper. A picture is
 * taken at its own shape, without the margin it was given for A4. */
async function sourcePages(storage: Storage, doc: Row) {
  const kind = doc.kind as string;
  if ((kind === "jpg" || kind === "png") && doc.original_key) return pictureAsPage(await storage.get(doc.original_key), kind);
  return storage.get(doc.print_key);
}

/** The pages exactly as they will print. */
async function printedPages(storage: Storage, doc: Row, options: PrintOptions, logo = false) {
  const laidOut = needsCompose(options) ? await compose(await sourcePages(storage, doc), options) : null;
  if (laidOut) return logo ? stampLogo(laidOut) : laidOut;
  // Not rearranged: sent straight from disk, so a big file never sits in memory.
  const file = await storage.open(doc.print_key);
  if (!logo || file.size > STAMP_MOST_BYTES) return file;
  return stampLogo(new Uint8Array(await new Response(file.stream).arrayBuffer()));
}

export async function jobDocument(db: Db, storage: Storage, agent: Agent, jobId: string, attemptId: string) {
  const found = await db.tx(async (q) => {
    const job = await heldJob(q, agent, jobId, attemptId);
    if (job.state !== "claimed" && job.state !== "downloading") throw conflict("This job is not waiting to be downloaded.", "lost_claim");
    await q.query("UPDATE print_jobs SET state='downloading', lease_until = now() + make_interval(secs => $2) WHERE id=$1", [job.id, limits.leaseSeconds]);
    const [doc] = await q.query("SELECT kind, original_key, print_key FROM documents WHERE id=$1 AND deleted_at IS NULL", [job.document_id]);
    if (!doc?.print_key) throw missing("The file");
    return { doc, options: job.options as PrintOptions, orderId: job.order_id as string };
  });
  return printedPages(storage, found.doc, found.options, await logoWanted(db, found.orderId));
}

// What may follow what. "uncertain" and "failed" are handled separately.
const NEXT: Record<string, string[]> = {
  submitting: ["claimed", "downloading"],
  submitted: ["submitting"],
  printing: ["submitted"],
  completed: ["submitting", "submitted", "printing", "needs_attention"],
};

export async function reportJob(db: Db, storage: Storage, agent: Agent, jobId: string, input: any) {
  const status = String(input?.status);
  const detail = text(input?.detail, "Detail", { max: 300, optional: true });
  const finished = await db.tx(async (q) => {
    const job = await heldJob(q, agent, jobId, input?.attemptId);
    const end = (outcome: string) => q.query("UPDATE print_attempts SET outcome=$2, detail=$3, ended_at=now() WHERE id=$1", [input.attemptId, outcome, detail]);
    const [b] = await q.query("SELECT b.tenant_id, o.collection_code FROM branches b, orders o WHERE b.id=$1 AND o.id=$2", [job.branch_id, job.order_id]);
    if (job.state === status) return null; // the same report sent again

    if (status === "failed") {
      // Only the agent can know nothing reached the printer; it may say "failed" up to that point.
      if (!["claimed", "downloading", "submitting"].includes(job.state)) throw conflict("This job already went to the printer.");
      await end("failed");
      if (job.attempts < limits.maxAttempts) {
        await q.query("UPDATE print_jobs SET state='queued', agent_id=NULL, printer_id=NULL, lease_until=NULL, detail=$2, not_before = now() + make_interval(secs => $3) WHERE id=$1", [job.id, detail, 30 * job.attempts]);
      } else {
        await q.query("UPDATE print_jobs SET state='failed', lease_until=NULL, detail=$2 WHERE id=$1", [job.id, detail]);
        await notify(q, b.tenant_id, job.branch_id, "print_failed", `Printing failed for ${b.collection_code}. Retry it or refund the customer.`);
      }
      return null;
    }
    if (status === "uncertain") {
      if (["completed", "cancelled", "expired"].includes(job.state)) throw conflict("This job is already closed.");
      await end("uncertain");
      await q.query("UPDATE print_jobs SET state='needs_attention', lease_until=NULL, detail=$2 WHERE id=$1", [job.id, detail || "The printer didn't confirm. Check before printing again."]);
      await notify(q, b.tenant_id, job.branch_id, "needs_attention", `Check the printer: job ${b.collection_code} may or may not have printed.`);
      return null;
    }
    if (!NEXT[status]?.includes(job.state)) throw conflict(`A job that is ${job.state} can't become ${status}.`, "bad_transition");
    if (status === "completed") {
      await end("completed");
      await q.query("UPDATE print_jobs SET state='completed', lease_until=NULL, detail=$2, finished_at=now() WHERE id=$1", [job.id, detail || null]);
      return job.document_id as string;
    }
    await q.query("UPDATE print_jobs SET state=$2, detail=$3, lease_until = now() + make_interval(secs => $4) WHERE id=$1", [job.id, status, detail || null, limits.leaseSeconds]);
    return null;
  });
  // Printed: the file is no longer needed.
  if (finished) await deleteIfDone(db, storage, finished);
}

export async function deleteIfDone(db: Db, storage: Storage, documentId: string) {
  const [doc] = await db.query(
    `SELECT * FROM documents d WHERE d.id=$1 AND d.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM print_jobs j WHERE j.document_id=d.id AND j.state NOT IN ('completed','cancelled','expired'))`,
    [documentId],
  );
  if (!doc) return;
  // The server is only a courier: the file goes the moment every page is printed.
  await deleteFiles(db, storage, doc as any);
}

/** A person looked at the printer and says what happened. */
export async function resolveJob(db: Db, storage: Storage, s: Session, jobId: string, decision: unknown) {
  requireShop(s, "money");
  if (decision !== "printed" && decision !== "reprint" && decision !== "refund") throw bad("Choose printed, print again or refund.");
  const done = await db.tx(async (q) => {
    const [job] = await q.query("SELECT j.* FROM print_jobs j JOIN branches b ON b.id=j.branch_id WHERE j.id=$1 AND b.tenant_id=$2 FOR UPDATE OF j", [uuid(jobId, "Job"), s.tenantId]);
    if (!job || (s.branchId && job.branch_id !== s.branchId)) throw missing("That job");
    if (job.state !== "needs_attention" && job.state !== "failed") throw conflict("This job doesn't need a decision.");
    await audit(q, s.tenantId, s.userId, `job.resolved_${decision}`, job.id);
    if (decision === "printed") {
      await q.query("UPDATE print_jobs SET state='completed', finished_at=now(), detail='Confirmed printed by staff' WHERE id=$1", [job.id]);
      return job.document_id as string;
    }
    if (decision === "reprint") {
      // The customer has already paid: printing again costs them nothing.
      const [doc] = await q.query("SELECT 1 FROM documents WHERE id=$1 AND deleted_at IS NULL", [job.document_id]);
      if (!doc) throw conflict("The file has already been deleted. Refund the customer, or ask them to upload it again.");
      await q.query("UPDATE print_jobs SET state='queued', agent_id=NULL, printer_id=NULL, attempts=attempts, not_before=now(), detail='Printing again, approved by staff' WHERE id=$1", [job.id]);
      return null;
    }
    await requireRefund(q, job.order_id, "The print did not come out");
    return job.document_id as string;
  });
  if (done) await deleteIfDone(db, storage, done);
}

async function shopJobFile(db: Db, s: Session, jobId: string) {
  requireShop(s, "queue");
  const [job] = await db.query("SELECT j.id, j.branch_id, j.document_id, j.options, j.order_id FROM print_jobs j JOIN branches b ON b.id=j.branch_id WHERE j.id=$1 AND b.tenant_id=$2", [uuid(jobId, "Job"), s.tenantId]);
  if (!job || (s.branchId && job.branch_id !== s.branchId)) throw missing("That file");
  const [doc] = await db.query("SELECT kind, original_key, print_key FROM documents WHERE id=$1 AND deleted_at IS NULL AND hold_until IS NULL", [job.document_id]);
  if (!doc?.print_key) throw missing("The file");
  await audit(db, s.tenantId, s.userId, "document.viewed", job.id);
  return { doc, options: job.options as PrintOptions, orderId: job.order_id as string };
}

/** The "View" button: the pages exactly as they will print, for this shop's staff. Recorded. */
export async function fileForShop(db: Db, storage: Storage, s: Session, jobId: string) {
  const { doc, options, orderId } = await shopJobFile(db, s, jobId);
  return printedPages(storage, doc, options, await logoWanted(db, orderId));
}

/** What the "Adjust on screen" window moves about on the paper. */
export async function sourceForShop(db: Db, storage: Storage, s: Session, jobId: string) {
  const { doc } = await shopJobFile(db, s, jobId);
  return sourcePages(storage, doc);
}

/** A job the customer asked the shop to print by hand, for this shop's staff only, once it is paid. */
async function handJob(q: Q, s: Session, jobId: string) {
  const [job] = await q.query(
    `SELECT j.*, o.pay_state FROM print_jobs j JOIN branches b ON b.id=j.branch_id JOIN orders o ON o.id=j.order_id
     WHERE j.id=$1 AND b.tenant_id=$2 FOR UPDATE OF j`,
    [uuid(jobId, "Job"), s.tenantId],
  );
  if (!job || (s.branchId && job.branch_id !== s.branchId) || !job.by_hand) throw missing("That file");
  if (job.pay_state !== "paid") throw conflict("Mark the order as paid first.", "not_paid");
  if (job.state !== "held") throw conflict("This file has already been printed or cancelled.");
  return job;
}

/** The customer's original file. */
export async function originalForShop(db: Db, storage: Storage, s: Session, jobId: string) {
  requireShop(s, "queue");
  const doc = await db.tx(async (q) => {
    const job = await handJob(q, s, jobId);
    const [d] = await q.query("SELECT file_name, kind, original_key FROM documents WHERE id=$1 AND deleted_at IS NULL AND hold_until IS NULL", [job.document_id]);
    if (!d?.original_key) throw missing("The file");
    await audit(q, s.tenantId, s.userId, "document.downloaded", job.id);
    return d;
  });
  return { bytes: await storage.get(doc.original_key), fileName: doc.file_name as string, kind: doc.kind as string };
}

export async function printedByHand(db: Db, storage: Storage, s: Session, jobId: string) {
  requireShop(s, "queue");
  const documentId = await db.tx(async (q) => {
    const job = await handJob(q, s, jobId);
    await q.query("UPDATE print_jobs SET state='completed', finished_at=now(), detail='Printed by hand' WHERE id=$1", [job.id]);
    await audit(q, s.tenantId, s.userId, "job.printed_by_hand", job.id);
    return job.document_id as string;
  });
  await deleteIfDone(db, storage, documentId);
}

/** The retention worker: closes abandoned orders, refunds paid ones that never printed, deletes files. */
export async function sweep(db: Db, storage: Storage) {
  await recoverLeases(db);
  await db.tx(async (q) => {
    const stale = await q.query("UPDATE orders SET pay_state='expired' WHERE pay_state IN ('unpaid','awaiting_cash','verifying') AND expires_at < now() RETURNING id");
    for (const o of stale) await q.query("UPDATE print_jobs SET state='expired', finished_at=now() WHERE order_id=$1", [o.id]);
    const stuck = await q.query(
      `SELECT DISTINCT j.order_id FROM print_jobs j JOIN documents d ON d.id=j.document_id
       WHERE d.expires_at < now() AND d.deleted_at IS NULL AND j.state IN ('held','queued','failed','needs_attention') AND EXISTS (SELECT 1 FROM orders o WHERE o.id=j.order_id AND o.pay_state='paid')`,
    );
    for (const { order_id } of stuck) {
      await requireRefund(q, order_id, "The shop could not print it in time");
      await q.query("UPDATE print_jobs SET state='expired', finished_at=now() WHERE order_id=$1 AND state IN ('held','queued','failed','needs_attention')", [order_id]);
    }
  });
  const due = await db.query(
    `SELECT * FROM documents d WHERE d.deleted_at IS NULL AND (
       (d.hold_until IS NULL AND d.expires_at < now() AND NOT EXISTS (SELECT 1 FROM print_jobs j WHERE j.document_id=d.id AND j.state IN ('claimed','downloading','submitting','submitted','printing')))
       OR (EXISTS (SELECT 1 FROM print_jobs j WHERE j.document_id=d.id) AND COALESCE(d.hold_until, now()) <= now()
           AND NOT EXISTS (SELECT 1 FROM print_jobs j WHERE j.document_id=d.id AND j.state NOT IN ('completed','cancelled','expired'))))
     LIMIT 200`,
  );
  for (const doc of due) await deleteFiles(db, storage, doc as any);
  await db.query("DELETE FROM sessions WHERE expires_at < now()");
  await db.query("DELETE FROM rate_limits WHERE reset_at < now()");
  return { deleted: due.length };
}

/** Printed files still held for the hour, for Super Admin. Never the file or its name: only which shop, which order and how long is left. */
export async function recoverable(db: Db, s: Session) {
  requirePlatform(s, "operations");
  return (
    await db.query(
      `SELECT j.id, j.state, o.collection_code, t.name AS shop, d.hold_until, j.finished_at
       FROM documents d JOIN print_jobs j ON j.document_id=d.id JOIN orders o ON o.id=j.order_id JOIN branches b ON b.id=j.branch_id JOIN tenants t ON t.id=b.tenant_id
       WHERE d.deleted_at IS NULL AND d.hold_until > now() ORDER BY d.hold_until DESC LIMIT 200`,
    )
  ).map((r) => ({ id: r.id, shop: r.shop, code: r.collection_code, state: r.state, finishedAt: r.finished_at, holdUntil: r.hold_until }));
}

/** Brings a printed file back for the shop to print again, free to the customer. Only while the hour lasts. */
export async function recoverJob(db: Db, s: Session, jobId: string) {
  requirePlatform(s, "operations");
  await db.tx(async (q) => {
    const [job] = await q.query(
      `SELECT j.*, b.tenant_id FROM print_jobs j JOIN branches b ON b.id=j.branch_id JOIN documents d ON d.id=j.document_id
       WHERE j.id=$1 AND d.deleted_at IS NULL AND d.hold_until > now() FOR UPDATE OF j`,
      [uuid(jobId, "Job")],
    );
    if (!job) throw conflict("The hour is over, so this file has been deleted. Ask the customer to send it again.", "gone");
    if (job.state !== "completed") throw conflict("Only a printed file can be brought back.");
    await q.query("UPDATE documents SET hold_until=NULL, expires_at = now() + make_interval(hours => $2) WHERE id=$1", [job.document_id, limits.paidHours]);
    await q.query("UPDATE print_jobs SET state=$2, finished_at=NULL, agent_id=NULL, printer_id=NULL, not_before=now(), detail='Brought back by Super Admin' WHERE id=$1", [job.id, job.by_hand ? "held" : "queued"]);
    await audit(q, job.tenant_id, s.userId, "job.recovered", job.id);
    await notify(q, job.tenant_id, job.branch_id, "recovered", "A file was brought back for you to print again.");
  });
}

const OFFLINE_STATES = ["awaiting_approval", "queued", "on_hold_payment", "submitting", "sent", "printed", "cancelled", "rejected", "needs_attention"];

/**
 * The shop computer reports the prints it took over the shop's Wi-Fi while the internet was away.
 * A job is saved once, by its own number; hearing about it again only brings it up to date.
 * Returns the numbers the computer may stop reporting.
 */
export async function syncOfflineJobs(db: Db, agent: Agent, input: any) {
  const list = Array.isArray(input?.jobs) ? input.jobs.slice(0, 100) : [];
  const accepted: string[] = [];
  for (const j of list) {
    const id = typeof j?.id === "string" && /^[0-9a-f-]{36}$/i.test(j.id) ? j.id.toLowerCase() : "";
    const state = OFFLINE_STATES.includes(j?.state) ? j.state : "";
    const when = new Date(Number(j?.at));
    if (!id || !state || Number.isNaN(when.getTime())) continue;
    const whole = (v: unknown, hi: number) => Math.min(hi, Math.max(0, Math.floor(Number(v) || 0)));
    await db.query(
      `INSERT INTO offline_jobs (id, branch_id, agent_id, device, bytes, copies, colour, duplex, pay, state, cash_paisa, happened_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET state=EXCLUDED.state, cash_paisa=EXCLUDED.cash_paisa, happened_at=EXCLUDED.happened_at, updated_at=now()
       WHERE offline_jobs.branch_id=EXCLUDED.branch_id`,
      [id, agent.branch_id, agent.id, String(j.device ?? "").slice(0, 60), whole(j.bytes, 2 ** 40), Math.max(1, whole(j.copies, 999)), j.colour !== false, ["none", "long", "short"].includes(j.duplex) ? j.duplex : "none", j.pay === "online" ? "online" : "cash", state, whole(Number(j.cash) * 100, 10 ** 10), when],
    );
    accepted.push(id);
  }
  return { accepted };
}
