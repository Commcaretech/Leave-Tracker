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

// In-memory cache of successful tracker responses, keyed by request path +
// revision. It is deliberately not persisted: it only makes returning to a
// tab visited in this session instant (stale-while-revalidate). Errors are
// never cached, and a revision bump (after a save) is a different key, so
// saved changes are always refetched instead of served from the cache.
const resourceCache = new Map<string, unknown>();

export function useResource<T>(path: string | null, revision = 0) {
  const key = path ? path + "|" + revision : "";
  const [result, setResult] = useState<{ key: string; data?: T; error?: string; expired?: boolean }>();
  // Data already fetched for this exact key: show it on this render, with
  // no "Loading…" flash, while the effect below revalidates it.
  const cached = key ? resourceCache.get(key) as T | undefined : undefined;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const fetchData = () => {
      request<T>(path, { signal: controller.signal }).then(data => {
        resourceCache.set(key, data);
        if (!controller.signal.aborted) setResult({ key, data });
      }).catch(error => {
        if (controller.signal.aborted) return;
        if (error instanceof ClientError && error.status === 401) {
          // Session expired: redirect even when stale data is on screen.
          setResult({ key, error: error.message, expired: true });
        } else if (cached === undefined) {
          // First load failed and there is nothing to show.
          setResult({ key, error: error.message });
        }
        // Otherwise keep showing the cached data; the background refresh
        // simply failed and the next visit or revision will retry.
      });
    };
    // With cached data, revalidate immediately. Without it, keep the
    // previous 100ms delay so a fast unmount (e.g. a passing navigation)
    // does not start a fetch that is immediately discarded.
    if (cached !== undefined) {
      fetchData();
      return () => { controller.abort(); };
    }
    const timer = window.setTimeout(fetchData, 100);
    return () => { clearTimeout(timer); controller.abort(); };
    // `cached` is read only to decide whether this key needs the delay;
    // re-running the effect when it changes would refetch in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key]);
  useEffect(() => {
    if (result?.expired && result.key === key) navigateAfterAuth("/login");
  }, [result, key]);
  if (result?.key === key) return result;
  if (cached !== undefined) return { key, data: cached };
  return undefined;
}
