import { useEffect, useState } from "react";
import { api, marketUpdate } from "./lib/api";
import { mergeMarket, type DataSet, type Progress } from "./lib/domain";

// Keep the last complete snapshot while a newer revision is in flight.
export function useMarket() {
  const [data, load] = useState<DataSet>(),
    [status, progress] = useState<Progress>();
  const [err, fail] = useState(false);
  useEffect(() => {
    let alive = true,
      prev = "",
      pending = false,
      current: DataSet | undefined;
    const controller = new AbortController();
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
        const [state, first] = await Promise.all([
          api<Progress>("status", signal),
          current ? null : marketUpdate("", signal),
        ]);
        if (!alive) return;
        progress(state);
        const key =
          state.revision ??
          Object.values(state.jobs)
            .map((x) => [x.updated, x.done].join("."))
            .join("/") +
            "-" +
            Math.floor((state.time + 32400) / 86400);
        if (!current || key !== prev) {
          const { dataset, revision } = first ?? (await marketUpdate(prev, signal));
          const next = mergeMarket(current, dataset);
          if (alive && next.stocks.length) {
            current = next;
            load(next);
            prev = revision ?? key;
          }
        }
        fail(false);
      } catch {
        if (alive) fail(true);
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, 8000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return { data, status, err };
}
