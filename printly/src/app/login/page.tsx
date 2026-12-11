"use client";

import { LogIn } from "lucide-react";
import { useState } from "react";
import { AuthAside } from "../../ui/aside.tsx";
import { api, Header, Problem, useAction } from "../../ui/client.tsx";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();
  return (
    <>
      <Header right={<a className="nav-link" href="/signup">Register your shop</a>} />
      <main className="auth">
        <AuthAside />
        <div>
          <h1>Welcome back</h1>
          <p className="muted">Sign in to your shop.</p>
          <form className="card" onSubmit={(e) => {
            e.preventDefault();
            void action.run(async () => {
              const { me } = await api("/auth/login", { body: { email, password } });
              location.href = me.platformRole ? "/admin" : "/portal";
            });
          }}>
            <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <Problem text={action.error} />
            <button className="wide" disabled={action.busy}><LogIn size={18} aria-hidden />{action.busy ? "Signing in…" : "Sign in"}</button>
          </form>
        </div>
      </main>
    </>
  );
}
