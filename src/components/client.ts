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

export function useFilterQuery(filter: Filter) {
  const [search, setSearch] = useState(filter.q);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(filter.q), filter.q ? 180 : 0);
    return () => clearTimeout(timer);
  }, [filter.q]);
  return filterQuery({ ...filter, q: filter.q ? search : "" });
}

// Recent responses belong to the current browser document. Saves advance the
// revision, and sign-in or sign-out replaces the document and its cache.
const resourceCache = new Map<string, unknown>();
const pending = new Map<string, { response: Promise<unknown>; controller: AbortController; consumers: number }>();

function remember(key: string, data: unknown) {
  resourceCache.delete(key);
  resourceCache.set(key, data);
  const oldest = resourceCache.keys().next();
  if (resourceCache.size > 48 && !oldest.done) resourceCache.delete(oldest.value);
}

function loadResource(key: string, path: string, cache: boolean) {
  const existing = pending.get(key);
  if (existing) return existing;
  const controller = new AbortController();
  const response = request(path, { signal: controller.signal }).then(data => {
    if (cache && !controller.signal.aborted) remember(key, data);
    return data;
  }).finally(() => {
    if (pending.get(key)?.controller === controller) pending.delete(key);
  });
  const load = { response, controller, consumers: 0 };
  pending.set(key, load);
  return load;
}

export function useResource<T>(path: string | null, revision = 0, { initial, cache = true }: { initial?: T | null; cache?: boolean } = {}) {
  const key = path ? path + "|" + revision + (cache ? "" : "|uncached") : "";
  const [result, setResult] = useState<{ key: string; data?: T; error?: string; expired?: boolean }>();
  const cached = key && cache ? resourceCache.get(key) as T | undefined : undefined;
  useEffect(() => {
    if (!path) return;
    if (initial != null && cache) {
      remember(key, initial);
      return;
    }
    let subscribed = true;
    const load = loadResource(key, path, cache);
    load.consumers++;
    load.response.then(data => {
      if (subscribed) setResult({ key, data: data as T });
    }).catch(error => {
      if (!subscribed) return;
      if (error instanceof ClientError && [401, 403, 404].includes(error.status)) {
        resourceCache.delete(key);
        setResult({ key, error: error.message, expired: error.status === 401 });
      } else if (cached === undefined) {
        setResult({ key, error: (error as Error).message });
      }
    });
    return () => {
      subscribed = false;
      if (--load.consumers === 0 && pending.get(key) === load) {
        pending.delete(key);
        load.controller.abort();
      }
    };
    // The cached value is a fallback for this request, not a fetch trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, cache, initial]);
  useEffect(() => {
    if (result?.expired && result.key === key) navigateAfterAuth("/login");
  }, [result, key]);
  if (initial != null && key) return { key, data: initial };
  if (result?.key === key) return result;
  if (cached !== undefined) return { key, data: cached };
  return undefined;
}
