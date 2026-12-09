/** Runs the Android app's described pages: the module's own store over the same
 * policy check and business / branch rewrite as the website's, writes in one
 * transaction each. */
import { randomUUID } from "node:crypto";
import { HttpError } from "../db";
import { appMenu } from "../appMenu";
import type { Sql } from "../subSupers";
import type { Caller } from "../sqlPolicy";
import type { Schema, Scope } from "../tenantScope";
import type { Done, Page, Params, Screen, Values } from "./types";

export interface ScreenEnv {
  sql: Sql;
  caller: Caller;
  schema: { names: Set<string>; schema: Schema };
  branch?: Scope["branch"];
}

export type Execute = Pick<Sql, "execute">;

export interface Module<S> {
  /** The business type these pages are for. */
  type: string;
  open(env: ScreenEnv, x: Execute, newId: () => string): Promise<S>;
  /** Runs `work` with what `open` gives, for modules whose data functions need the request's login while they run. */
  within?<T>(env: ScreenEnv, x: Execute, newId: () => string, work: (s: S) => Promise<T>): Promise<T>;
  /** A refusal of the module's store as an answer; anything else is rethrown. */
  refusal(e: unknown): HttpError | null;
  pages: Record<string, Page<S>>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModule = Module<any>;

/** `Op.once` of a module whose writes make no record of their own to carry the phone's id: the request's id is kept in the audit log. */
export const ONCE_AUDIT = "server_audit_log";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createScreens(modules: AnyModule[]) {
  /** The pages this business type has, for the app to know which are its own screens. */
  const pathsFor = (type: string) => modules.filter((m) => m.type === type).flatMap((m) => Object.keys(m.pages));

  async function find(env: ScreenEnv, path: unknown) {
    const p = typeof path === "string" ? path.replace(/(.)\/$/, "$1") : "";
    const owner = modules.find((m) => m.type === env.caller.businessType && m.pages[p]);
    if (!owner) throw new HttpError(404, "This page is not available in the app.");
    if (!env.caller.tenantId || (env.caller.role !== "owner" && env.caller.role !== "staff")) throw new HttpError(403, "This login cannot use this page.");
    const page = owner.pages[p];
    const menu = await appMenu(env.sql, env.caller);
    if (![page.menu].flat().some((m) => menu.has(m))) throw new HttpError(403, "Your login does not have this page.");
    return { owner, page };
  }

  async function answered<T>(owner: AnyModule, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      throw owner.refusal(e) ?? e;
    }
  }

  const using = <T>(owner: AnyModule, env: ScreenEnv, x: Execute, newId: () => string, work: (s: unknown) => Promise<T>): Promise<T> =>
    owner.within ? owner.within(env, x, newId, work) : owner.open(env, x, newId).then(work);

  async function view(env: ScreenEnv, path: unknown, params: Params): Promise<Screen> {
    const { owner, page } = await find(env, path);
    return answered(owner, () => using(owner, env, env.sql, randomUUID, (s) => page.view(s, params)));
  }

  async function act(env: ScreenEnv, body: { page?: unknown; op?: unknown; args?: unknown; values?: unknown; clientId?: unknown }): Promise<Done> {
    const { owner, page } = await find(env, body.page);
    const op = typeof body.op === "string" && Object.hasOwn(page.ops ?? {}, body.op) ? page.ops![body.op] : null;
    if (!op) throw new HttpError(400, "Unknown request. Update the app.");
    const id = typeof body.clientId === "string" && UUID.test(body.clientId) ? body.clientId : null;
    if (op.once && !id) throw new HttpError(400, "The request has no id. Update the app.");
    if (!env.sql.transaction) throw new HttpError(500, "This database cannot save safely.");
    const args = (body.args ?? {}) as Values;
    const values = (body.values ?? {}) as Values;
    if (op.direct) return answered(owner, async () => (await using(owner, env, env.sql, randomUUID, (s) => op.run(s, args, values))) ?? { message: "Saved." });
    return answered(owner, () =>
      env.sql.transaction!(async (x) => {
        let newId: () => string = randomUUID;
        if (op.once) {
          const before = (await x.execute(`SELECT tenant_id FROM ${op.once} WHERE id = ?`, [id])).rows[0];
          if (before) {
            if (String(before.tenant_id) !== env.caller.tenantId) throw new HttpError(409, "This id is already used.");
            return { message: "Already saved." };
          }
          // The first record the save makes takes the phone's id.
          let first = true;
          newId = () => {
            if (!first) return randomUUID();
            first = false;
            return id!;
          };
        }
        const done = (await using(owner, env, x, newId, (s) => op.run(s, args, values))) ?? { message: "Saved." };
        if (op.once === ONCE_AUDIT) {
          await x.execute(`INSERT INTO server_audit_log (id, user_id, tenant_id, role, verb, tables, statement, ip, created_at) VALUES (?, ?, ?, ?, 'APP', ?, ?, NULL, ?)`,
            [id, env.caller.userId, env.caller.tenantId, env.caller.role, String(body.page).slice(0, 100), String(body.op).slice(0, 100), new Date().toISOString()]);
        }
        return done;
      }),
    );
  }

  return { pathsFor, view, act };
}
