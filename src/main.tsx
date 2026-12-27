import { createRoot } from "react-dom/client";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Search, Database, X, RefreshCw, ChevronUp } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { api, Summary, StatusDialog, Tip } from "./Common";
import { DartSettings } from "./DartSettings";
import { FilterBar, exportList } from "./Filters";
import { DetailView } from "./DetailView";
import { TableView } from "./TableView";
import { Calendar } from "./Calendar";
import {
  blank,
  dateFmt,
  defaultSort,
  fmt,
  matches,
  searchable,
  sorted,
  mergeMarket,
  type ChangeSet,
  type SearchStock,
  type Stock,
  type Note,
  type Notes,
  type Progress,
  type Sort,
  type DataSet,
  type Filters,
} from "./lib/domain";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./theme.css";

function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function saveLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    window.alert("브라우저 저장 공간을 확인해 주세요.");
  }
}
const searchIndex = new WeakMap<Stock, { note?: Note; row: SearchStock }>();
function indexed(stock: Stock, note?: Note) {
  const old = searchIndex.get(stock);
  if (old && old.note === note) return old.row;
  const row = searchable(stock, note);
  searchIndex.set(stock, { note, row });
  return row;
}
async function marketUpdate(prev: string, signal: AbortSignal) {
  const response = await fetch("/api/market" + (prev ? "?since=" + encodeURIComponent(prev) : ""), {
    signal,
  });
  if (!response.ok) throw new Error(String(response.status));
  return {
    dataset: (await response.json()) as DataSet | ChangeSet,
    revision: response.headers.get("X-Market-Revision"),
  };
}
const pages = ["종목 탐색", "배당 캘린더", "관심 종목"];
function App() {
  const [data, load] = useState<DataSet>(),
    [status, progress] = useState<Progress>();
  const [page, pageTo] = useState(0),
    [query, type] = useState(""),
    [filters, filter] = useState(blank),
    [sort, order] = useState<Sort>(defaultSort);
  const [view, setView] = useState("dividend"),
    [selected, open] = useState(""),
    [info, toggle] = useState(false);
  const [fav, setFav] = useState(() => readLocal<string[]>("divlog-favs", []));
  const [notes, setNotes] = useState(() => readLocal<Notes>("divlog-notes", {}));
  const [err, fail] = useState(false),
    [scrolled, scroll] = useState(false);
  const box = useRef<HTMLInputElement>(null);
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
    const shortcuts = (e: KeyboardEvent) => {
      if (
        (e.key === "k" && (e.ctrlKey || e.metaKey)) ||
        (e.key === "/" &&
          !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))
      ) {
        e.preventDefault();
        box.current?.focus();
        box.current?.select();
      }
    };
    const onScroll = () => scroll(window.scrollY > 600);
    window.addEventListener("keydown", shortcuts);
    window.addEventListener("scroll", onScroll);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      alive = false;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("keydown", shortcuts);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const all = useMemo(() => data?.stocks.map((s) => indexed(s, notes[s.code])) || [], [data, notes]);
  const sectors = useMemo(
    () =>
      [...new Set(all.map((s) => s.industry).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko")),
    [all],
  );
  const pool = useMemo(
    () => (page === 2 ? all.filter((s) => fav.includes(s.code)) : all),
    [all, page, fav],
  );
  const rows = useMemo(
    () => sorted(matches(pool, query, filters, notes), sort),
    [pool, query, filters, notes, sort],
  );
  const stock = all.find((s) => s.code === selected);
  const follow = useCallback(
    (code: string) => {
      const list = fav.includes(code) ? fav.filter((c) => c !== code) : [...fav, code];
      setFav(list);
      saveLocal("divlog-favs", list);
    },
    [fav],
  );
  const reset = useCallback(() => {
    filter(blank);
    type("");
    order(defaultSort);
  }, []);
  function nav(p: number) {
    pageTo(p);
    reset();
    window.scrollTo(0, 0);
  }
  function viewChange(v: string) {
    setView(v);
    order(defaultSort);
  }
  return (
    <TooltipProvider delayDuration={320}>
      <header className="top">
        <div className="shell top-inner">
          <button className="brand" onClick={() => nav(0)} aria-label="배당로그 홈">
            <img src="/logo.svg" alt="" />
            배당로그
          </button>
          <nav>
            {pages.map((p, i) => (
              <button onClick={() => nav(i)} className={page === i ? "active" : ""} key={p}>
                {p}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            <label className="search-box">
              <Search size={18} />
              <Input
                ref={box}
                aria-label="종목 검색"
                placeholder="종목명, 코드, 업종 검색"
                value={query}
                onKeyDown={(e) => {
                  if (e.key === "Escape") type("");
                }}
                onChange={(e) => {
                  type(e.target.value);
                  window.scrollTo(0, 0);
                }}
              />
              {query ? (
                <button onClick={() => type("")} aria-label="검색어 지우기">
                  <X size={16} />
                </button>
              ) : (
                <kbd>/</kbd>
              )}
            </label>
            <DartSettings shortcut />
            <Tip text="데이터 수집 현황">
              <button
                aria-label="데이터 수집 현황"
                className={
                  "icon-button db " + (err ? "failed" : status?.jobs.filings.phase || "pending")
                }
                onClick={() => toggle(true)}
              >
                <Database size={19} />
              </button>
            </Tip>
          </div>
        </div>
      </header>
      <main className="shell">
        {err && (
          <p className="error">
            서버 연결을 다시 확인하고 있어요. <button onClick={() => location.reload()}>새로고침</button>
          </p>
        )}
        {status?.heartbeat && status.time - status.heartbeat > 90 && (
          <p className="error">수집 응답이 지연되어 마지막으로 확인한 자료를 표시하고 있어요.</p>
        )}
        {!data ? (
          <div className="empty-state">
            <RefreshCw className="animate-spin" />
            종목을 불러오고 있어요.
            <Button variant="secondary" onClick={() => toggle(true)}>
              수집 현황
            </Button>
          </div>
        ) : (
          <>
            {page === 0 && !query && (
              <Summary
                data={data}
                calendar={() => nav(1)}
                progress={status}
                showStatus={() => toggle(true)}
              />
            )}
            {page === 1 ? (
              <Calendar today={data.today} stocks={rows.map((r) => r.s)} open={open} />
            ) : (
              <>
                <div className="between heading">
                  <div className="heading-left">
                    <h1>{page === 2 ? "관심 종목" : query ? "검색 결과" : "국내 주식"}</h1>
                    <span className="count">{fmt(rows.length)}</span>
                    <button className="asof" onClick={() => toggle(true)}>
                      <span /> {dateFmt(data.date)}{" "}
                      {data.indices[0]?.status === "CLOSE" ? "장 마감" : "기준"}
                    </button>
                  </div>
                  <Tabs value={view} onValueChange={viewChange}>
                    <TabsList className="view-switch">
                      <TabsTrigger value="dividend">배당 정보</TabsTrigger>
                      <TabsTrigger value="financial">재무 정보</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <FilterBar
                  f={filters}
                  set={filter}
                  today={data.today}
                  sectors={sectors}
                  count={(f: Filters) => matches(pool, query, f, notes).length}
                  download={() => exportList(rows, data.date)}
                  canSave={!!rows.length}
                />
                <TableView
                  pageKey={JSON.stringify([filters, query, page, sort, view])}
                  view={view}
                  sort={sort}
                  rows={rows}
                  setSort={order}
                  fav={fav}
                  follow={follow}
                  today={data.today}
                  isEmptyWatch={page === 2 && !fav.length}
                  reset={!fav.length && page === 2 ? () => nav(0) : reset}
                  open={open}
                />
              </>
            )}
            <footer>
              시세와 공시 내용은 변경될 수 있어요.{" "}
              <button onClick={() => toggle(true)}>출처와 산출 기준</button>
            </footer>
          </>
        )}
      </main>
      {scrolled && (
        <button
          className="back-top icon-button"
          aria-label="맨 위로"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <ChevronUp />
        </button>
      )}
      {stock && data && (
        <DetailView
          key={stock.code}
          stock={stock}
          today={data.today}
          close={() => open("")}
          note={notes[stock.code] || {}}
          save={(note) => {
            const next = { ...notes, [stock.code]: note };
            setNotes(next);
            saveLocal("divlog-notes", next);
          }}
          follow={follow}
          fav={fav}
        />
      )}
      <StatusDialog open={info} onOpenChange={toggle} status={status} />
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
