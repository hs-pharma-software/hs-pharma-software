"use client";

import { KeyRound, LogIn } from "lucide-react";
import { useState } from "react";
import { AuthAside } from "../../ui/aside.tsx";
import { api, Header, Problem, useAction } from "../../ui/client.tsx";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();
  // Set after signing in with a one-time password: where to go once they have their own.
  const [firstTime, setFirstTime] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  if (firstTime) {
    return (
      <>
        <Header />
        <main className="auth">
          <AuthAside />
          <div>
            <h1>Create your own password</h1>
            <p className="muted">The password you were given works only until you set a new one.</p>
            <form className="card" onSubmit={(e) => {
              e.preventDefault();
              void action.run(async () => {
                if (next !== again) throw new Error("The two passwords don't match.");
                await api("/auth/password", { body: { current: password, password: next } });
                location.href = firstTime;
              });
            }}>
              <label>New password (at least 8 characters)<input type="password" autoComplete="new-password" required minLength={8} autoFocus value={next} onChange={(e) => setNext(e.target.value)} /></label>
              <label>Type it again<input type="password" autoComplete="new-password" required minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} /></label>
              <Problem text={action.error} />
              <button className="wide" disabled={action.busy}><KeyRound size={18} aria-hidden />{action.busy ? "Saving…" : "Save my password"}</button>
            </form>
          </div>
        </main>
      </>
    );
  }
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
              const home = me.platformRole ? "/admin" : "/portal";
              if (me.mustChangePassword) setFirstTime(home);
              else location.href = home;
            });
          }}>
            <label>Email or username<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <Problem text={action.error} />
            <button className="wide" disabled={action.busy}><LogIn size={18} aria-hidden />{action.busy ? "Signing in…" : "Sign in"}</button>
          </form>
        </div>
      </main>
    </>
  );
}
