"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { api, Problem, useAction, useLoad } from "./client.tsx";

/** The shared font library: what is kept for everyone, and a search of free fonts to add. */
export function FontsAdmin() {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const list = useLoad<any>(`/admin/fonts?q=${encodeURIComponent(asked)}`);
  const action = useAction();
  const run = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await list.reload(); });
  const kept: any[] = list.data?.kept ?? [];
  const found: any[] = list.data?.found ?? [];
  return (
    <>
      <Problem text={action.error || list.error?.message || ""} />
      <section className="card">
        <h2>Font library</h2>
        <p className="muted">Free-licence fonts kept on PrintLey's server. Print a file and Mavin Office use them so a file keeps its look. A font a file needs that is missing is looked up and added automatically.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setAsked(q); }}>
          <input aria-label="Search free fonts" placeholder="Search free fonts, e.g. Jameel, Calibri, Roboto" value={q} onChange={(e) => setQ(e.target.value)} />
          <button disabled={action.busy}><Search size={18} aria-hidden />Search</button>
        </form>
        {asked && !found.length && <p className="muted">No free font found with that name.</p>}
        {found.map((f) => (
          <div className="row between" key={f.id} style={{ marginTop: ".5rem" }}>
            <span>{f.family} <span className="muted">· {f.subsets.join(", ")}</span></span>
            {f.installed ? <span className="tag good">Added</span> : <button disabled={action.busy} onClick={() => run("/admin/fonts", { id: f.id })}>Add for everyone</button>}
          </div>
        ))}
      </section>
      <section className="card">
        <h3>Kept ({kept.length})</h3>
        {kept.map((f) => (
          <div className="row between" key={f.id} style={{ marginTop: ".4rem" }}>
            <span>{f.family} <span className="muted">· {f.scripts.join(", ")}{f.stands_for?.length ? ` · stands in for ${f.stands_for.join(", ")}` : ""}</span></span>
            <button className="ghost" disabled={action.busy} onClick={() => confirm(`Remove ${f.family} from the library?`) && run(`/admin/fonts/${f.id}/remove`, {})}>Remove</button>
          </div>
        ))}
        {!kept.length && <p className="muted">Nothing yet. The starter set is added in the background when the server starts.</p>}
      </section>
    </>
  );
}
