"use client";
import { useEffect, useState } from "react";
import type { Filter } from "@/lib/contracts";

export class ClientError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function navigateAfterAuth(path: string) {
  // Discard the client router cache when the current session changes.
  window.location.replace(new URL(path, window.location.origin));
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ClientError(error.error || error.message || "The request could not be completed.", response.status);
  }
  return response.json() as Promise<T>;
}

export const tracker = <T>(action: string, body: unknown) => request<T>("/api/tracker/" + action, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export function filterQuery(filter: Filter) {
  return new URLSearchParams(Object.entries(filter).map(([key, value]) => [key, String(value)])).toString();
}

export function useResource<T>(path: string | null, revision = 0) {
  const key = path ? path + "|" + revision : "";
  const [result, setResult] = useState<{ key: string; data?: T; error?: string; expired?: boolean }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<T>(path, { signal: controller.signal }).then(data => setResult({ key, data })).catch(error => {
        if (!controller.signal.aborted) setResult({ key, error: error.message, expired: error.status === 401 });
      });
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [path, key]);
  useEffect(() => {
    if (result?.expired && result.key === key) navigateAfterAuth("/login");
  }, [result, key]);
  return result?.key === key ? result : undefined;
}
