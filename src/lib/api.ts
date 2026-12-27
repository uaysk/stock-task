import type { DataSet, ChangeSet } from "./domain";

export async function api<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/" + path, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export async function marketUpdate(prev: string, signal: AbortSignal) {
  const response = await fetch("/api/market" + (prev ? "?since=" + encodeURIComponent(prev) : ""), {
    signal,
  });
  if (!response.ok) throw new Error(String(response.status));
  return {
    dataset: (await response.json()) as DataSet | ChangeSet,
    revision: response.headers.get("X-Market-Revision"),
  };
}
