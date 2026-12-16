"use client";

import { useCallback, useEffect, useState } from "react";
import { anyUserExists } from "@/lib/repo/users";
import { useAuthStore, type SessionTenant, type SessionUser } from "@/store/authStore";
import { isTauriShell } from "@/lib/platform";
import { isTursoConfigured, pullAuthData } from "@/lib/sync/engine";
import { Button } from "@/components/ui/Button";
import { SetupSuperAdmin } from "./SetupSuperAdmin";
import { StandaloneSetup } from "@/components/standalone/StandaloneSetup";
import { localBridge, localSession, unwrap } from "@/lib/edition";
import { resumeServerSession } from "@/lib/auth";
import { LoginScreen } from "./LoginScreen";
import { usePublicPage } from "./usePublicPage";
import { SERVER_DB, SESSION_EXPIRED_EVENT, desktopViaServer, serverJson } from "@/lib/serverMode";
import { desktopBridge } from "@/lib/desktopBridge";
import { Skeleton } from "@/components/haseena/Skeleton";

type GateState = "checking" | "setup" | "login" | "offline";

/** Root gate mounted in the app layout, outside `SyncProvider`/`AppShell`.
 * Works in both Tauri (desktop) and browser (Vercel web).
 * Shows, in order:
 *   1. Loading spinner while checking DB (desktop: first downloads plans,
 *      tenants and users from Turso, since sync only runs after login)
 *   2. First-run Setup screen (only when no users exist anywhere)
 *   3. "Connect to the internet" when a fresh install can't reach Turso
 *   4. Login screen (when no session)
 *   5. The real app (when logged in) */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const publicPage = usePublicPage();
  const currentUser = useAuthStore((s) => s.currentUser);
  const logout = useAuthStore((s) => s.logout);
  const [state, setState] = useState<GateState>("checking");
  const [desktopUnlockChecked, setDesktopUnlockChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) {
      setDesktopUnlockChecked(true);
      return;
    }
    let active = true;
    void bridge.status().then(async (result) => {
      if (!active) return;
      if (!result.ok || result.value.passwordLoginRequired !== false) logout();
      else {
        // The desktop's remembered login (after a PIN: the PIN's own) is the page's session,
        // and the offline engine is signed in with it.
        const current = useAuthStore.getState().currentUser?.id;
        const resumed = await bridge.resumeSession?.(current).catch(() => null);
        const session = resumed?.ok ? (resumed.value as { user: SessionUser; tenant: SessionTenant | null } | null) : null;
        if (!active) return;
        if (current && session?.user?.id && session.user.id !== current) useAuthStore.getState().setSession(session.user, session.tenant ?? null);
      }
      setDesktopUnlockChecked(true);
    }).catch(() => {
      if (!active) return;
      logout();
      setDesktopUnlockChecked(true);
    });
    return () => { active = false; };
  }, [logout]);

  const check = useCallback(async () => {
    setState("checking");
    setError(null);
    // Mavin Pharmacy Offline: its own first setup, then its own sign-in.
    const local = localBridge();
    if (local) {
      try {
        const info = await unwrap(local.info());
        setState(info.setupDone ? "login" : "setup");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setState("login");
      }
      return;
    }
    // Desktop through the server: the server checks the login, then the app
    // downloads that business's accounts (lib/auth.ts login).
    if (desktopViaServer()) {
      // The MAVIN Windows app: the login last signed in here opens signed in (after its PIN, if one is set).
      const resumed = await desktopBridge()?.resumeSession?.().catch(() => null);
      const session = resumed?.ok ? (resumed.value as { user: SessionUser; tenant: SessionTenant | null } | null) : null;
      if (session?.user?.id) {
        useAuthStore.getState().setSession(session.user, session.tenant ?? null);
        // Online: the login's current permissions and plan, from MAVIN.pk (the saved one may be days old).
        void resumeServerSession().then((fresh) => {
          if (fresh && fresh.user.id === session.user.id) useAuthStore.getState().setSession(fresh.user, fresh.tenant);
        }).catch(() => undefined);
        return;
      }
      setState("login");
      return;
    }
    // Web version: already signed in on the server (the Android app's own sign-in): no second login.
    if (SERVER_DB) {
      const resumed = await resumeServerSession().catch(() => null);
      if (resumed) {
        useAuthStore.getState().setSession(resumed.user, resumed.tenant);
        return;
      }
    }
    const synced = isTauriShell() && isTursoConfigured();
    if (synced) {
      try {
        await pullAuthData();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
    let exists: boolean;
    try {
      exists = await anyUserExists();
    } catch (e) {
      // The server or database could not be reached: show the sign-in screen
      // with the reason instead of loading forever.
      setError(e instanceof Error ? e.message : String(e));
      setState("login");
      return;
    }
    // A synced install with no local users must reach Turso first: creating
    // a new Super Admin here would add a stray admin to the shared database.
    if (!exists) setState(synced ? "offline" : "setup");
    else setState("login");
  }, []);

  // Web version through the server: a session the server ended (expired, login
  // deactivated) logs out here, and a remembered session is checked on load.
  useEffect(() => {
    if (!SERVER_DB) return;
    const onExpired = () => logout();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [logout]);
  // Standalone: a session ended on this computer (logout elsewhere, Super Admin recovery) signs out here.
  useEffect(() => {
    const local = localBridge();
    if (!local || !currentUser) return;
    void local.checkSession({ session: localSession() }).then((r) => { if (r.ok && !r.value.valid) logout(); });
  }, [currentUser?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!SERVER_DB || !currentUser) return;
    serverJson<{ userId: string }>("/api/auth/me/")
      .then((me) => { if (me.userId !== currentUser.id) logout(); })
      .catch(() => undefined); // a 401 fires SESSION_EXPIRED_EVENT
  }, [currentUser?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Landing page and already-logged-in: skip DB check
    if (publicPage || currentUser) return;
    void check();
  }, [publicPage, currentUser, check]);

  // Landing page and online lab reports are public — no auth needed
  if (publicPage) return <>{children}</>;

  // Already logged in — show the app
  if (currentUser) {
    return <>{children}</>;
  }

  if (!desktopUnlockChecked || state === "checking") {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-neutral-50">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-amber-500 border-t-transparent" />
        <Skeleton rows={2} label="Loading accounts" />
      </div>
    );
  }

  if (state === "offline") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-100 px-4">
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl ring-1 ring-black/5">
          <h1 className="font-serif text-xl text-neutral-800">Connect to the internet</h1>
          <p className="mt-2 text-sm text-neutral-500">
            This is the first sign-in on this computer. MAVIN.pk needs an internet connection once to download your
            accounts.
          </p>
          {error && <p className="mt-3 break-words rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
          <Button variant="primary" className="mt-4 justify-center" onClick={() => void check()}>
            Try Again
          </Button>
        </div>
      </div>
    );
  }

  // No users anywhere (no cloud database configured) — first-run setup
  if (state === "setup") {
    if (localBridge()) return <StandaloneSetup onDone={() => setState("login")} />;
    return <SetupSuperAdmin onDone={() => setState("login")} />;
  }

  // Users exist but not logged in — show login
  return <LoginScreen notice={error} />;
}
