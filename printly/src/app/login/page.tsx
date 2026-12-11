"use client";

import { KeyRound, LogIn, Mail } from "lucide-react";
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
  // "Forgot password": ask for an emailed code, then set a new password with it.
  const [forgot, setForgot] = useState<"" | "ask" | "code" | "done">("");
  const [requestId, setRequestId] = useState("");
  const [code, setCode] = useState("");
  if (forgot) {
    return (
      <>
        <Header right={<a className="nav-link" href="/signup">Register your shop</a>} />
        <main className="auth">
          <AuthAside />
          <div>
            <h1>Forgot your password?</h1>
            {forgot === "ask" && (
              <>
                <p className="muted">Type your login email. We email you a 6-digit code.</p>
                <form className="card" onSubmit={(e) => {
                  e.preventDefault();
                  void action.run(async () => {
                    const out = await api("/auth/forgot", { body: { email } });
                    setRequestId(out.requestId);
                    setForgot("code");
                  });
                }}>
                  <label>Email or username<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                  <p className="muted">A staff login with a username and no email can&apos;t get a code. Ask your shop owner or PrintLey support to reset it.</p>
                  <Problem text={action.error} />
                  <button className="wide" disabled={action.busy}><Mail size={18} aria-hidden />{action.busy ? "Sending…" : "Email me a code"}</button>
                </form>
              </>
            )}
            {forgot === "code" && (
              <>
                <p className="muted">If that login has an email address, a code is on its way. It works for 10 minutes. Check the spam folder too.</p>
                <form className="card" onSubmit={(e) => {
                  e.preventDefault();
                  void action.run(async () => {
                    if (next !== again) throw new Error("The two passwords don't match.");
                    await api("/auth/forgot/reset", { body: { requestId, code, password: next } });
                    setPassword("");
                    setNext("");
                    setAgain("");
                    setForgot("done");
                  });
                }}>
                  <label>6-digit code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></label>
                  <label>New password (at least 8 characters)<input type="password" autoComplete="new-password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} /></label>
                  <label>Type it again<input type="password" autoComplete="new-password" required minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} /></label>
                  <Problem text={action.error} />
                  <button className="wide" disabled={action.busy}><KeyRound size={18} aria-hidden />{action.busy ? "Saving…" : "Save my password"}</button>
                  <button type="button" className="ghost" onClick={() => { setCode(""); setForgot("ask"); }}>Send a new code</button>
                </form>
              </>
            )}
            {forgot === "done" && (
              <div className="card">
                <p>Your password is changed. Sign in with it now.</p>
                <button className="wide" onClick={() => setForgot("")}><LogIn size={18} aria-hidden />Go to sign in</button>
              </div>
            )}
          </div>
        </main>
      </>
    );
  }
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
            <button type="button" className="ghost" onClick={() => setForgot("ask")}>Forgot password?</button>
          </form>
        </div>
      </main>
    </>
  );
}
