"use client";

import { CircleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; raw?: Blob; headers?: Record<string, string> } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined || init.raw ? "POST" : "GET"),
    headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    body: init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? "Something went wrong. Check your connection.", data?.code ?? "error", res.status);
  return data as T;
}

/** Loads a path, and again every `every` ms while the page is visible. */
export function useLoad<T = any>(path: string | null, every = 0, headers?: Record<string, string>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const key = JSON.stringify(headers ?? {});
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path, { headers: JSON.parse(key) }));
      setError(null);
    } catch (e) {
      setError(e as ApiError);
    }
  }, [path, key]);
  useEffect(() => {
    void reload();
    if (!every) return;
    const timer = setInterval(() => !document.hidden && void reload(), every);
    return () => clearInterval(timer);
  }, [reload, every]);
  return { data, error, reload };
}

/** Runs one action at a time and keeps its error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export const rupees = (paisa: number) => `Rs ${(paisa / 100).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

export function Problem({ text }: { text: string }) {
  return text ? (
    <div className="note bad" role="alert">
      <CircleAlert size={20} aria-hidden />
      <span>{text}</span>
    </div>
  ) : null;
}

/** The logo, cut from the brand artwork (brand-src/make-assets.cjs). */
export function Brand() {
  return (
    <a className="logo" href="/" aria-label="PrintLey by Mavin, home">
      <img className="mark" src="/brand/mark.png" alt="" width={39} height={38} />
      <span className="words">
        <img className="word" src="/brand/wordmark.png" alt="PrintLey" />
        <small>by Mavin</small>
      </span>
    </a>
  );
}

export function Header({ right }: { right?: React.ReactNode }) {
  return (
    <header className="top">
      <div className="wrap">
        <Brand />
        {right}
      </div>
    </header>
  );
}

export function Powered() {
  return (
    <div className="powered">
      Powered by <img src="/brand/wordmark.png" alt="PrintLey" />
    </div>
  );
}
