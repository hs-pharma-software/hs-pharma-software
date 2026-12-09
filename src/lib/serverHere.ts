/** The website's data functions (src/lib/repo/*) normally talk to the database
 * of the browser or desktop they run in. The server sets this once so that,
 * while it runs one of them for a request (the Android app's pages), they use
 * that request's checked database and the business's own clock instead.
 * In a browser nothing sets it, so nothing changes there. */
export interface ServerHere {
  select(sql: string, params: unknown[]): Promise<Record<string, unknown>[]>;
  execute(sql: string, params: unknown[]): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  /** The same moment on the business's wall clock (its day, its hours). */
  wall(d: Date): Date;
}

let find: () => ServerHere | undefined = () => undefined;
export const provideServerHere = (f: () => ServerHere | undefined) => { find = f; };
export const serverHere = () => find();
