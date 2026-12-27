import { useState } from "react";
import { Bookmark, CalendarClock, ChevronRight, Columns3, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  addDays,
  applied,
  blank,
  dateFmt,
  defaultSort,
  invalidRange,
  markets,
  numericKeys,
  rangeLabel,
  ranges,
  type Filters,
  type Sort,
} from "./lib/domain";
import { readLocal, saveLocal } from "./lib/local";

type Screen = { query: string; filters: Filters; view: string; sort: Sort };
type Saved = Screen & { name: string; next30Days?: boolean };
const key = "divlog-screens-v1";
function savedScreens() {
  const raw = readLocal<unknown>(key, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Saved => {
      if (
        !r ||
        typeof r.name !== "string" ||
        typeof r.query !== "string" ||
        !["dividend", "financial"].includes(r.view) ||
        typeof r.sort?.asc !== "boolean" ||
        ![...numericKeys, "name", "date", "volume", "annual", "report"].includes(r.sort.key)
      )
        return false;
      const f = r.filters;
      if (
        !f ||
        !f.ranges ||
        !Object.keys(blank).every((k) => k === "ranges" || typeof f[k] === "string")
      )
        return false;
      return (
        Object.entries(f.ranges).every(
          ([k, v]) =>
            numericKeys.some((n) => n === k) &&
            Array.isArray(v) &&
            v.length === 2 &&
            v.every((x) => typeof x === "string" && Number.isFinite(+x)),
        ) && !invalidRange(f)
      );
    })
    .slice(0, 12);
}
function describe({ filters: f, query, view, sort }: Screen) {
  const key = sort.key;
  const sortName =
    key in ranges
      ? ranges[key as keyof typeof ranges][0]
      : (
          {
            name: "종목명",
            date: "기준일",
            volume: "거래량",
            annual: "연간 배당금",
            report: "실적일",
          } as Record<string, string>
        )[key];
  return [
    query,
    markets[f.market as keyof typeof markets],
    f.industry,
    f.ranges.yield && rangeLabel(f.ranges.yield, "%"),
    (f.dateFrom || f.dateTo) && [f.dateFrom, f.dateTo].join(" ~ "),
    ...applied(f).map((i) => i.label),
    view === "financial" ? "재무" : "배당",
    sortName + (sort.asc ? " ↑" : " ↓"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function StudyTools({
  current,
  apply,
  today,
  compare,
  count,
}: {
  current: Screen;
  apply: (screen: Screen) => void;
  today: string;
  compare: () => void;
  count: number;
}) {
  const [saved, setSaved] = useState(savedScreens),
    [name, setName] = useState(""),
    [open, setOpen] = useState(false);
  const [removed, undo] = useState<Saved>();
  const upcoming = current.filters.dateFrom === today && current.filters.dateTo === addDays(today, 29);
  function toggleSoon() {
    apply({
      ...current,
      filters: {
        ...current.filters,
        dateFrom: upcoming ? "" : today,
        dateTo: upcoming ? "" : addDays(today, 29),
      },
      sort: upcoming ? defaultSort : { key: "date", asc: true },
      view: "dividend",
    });
  }
  function store(list: Saved[]) {
    setSaved(list);
    saveLocal(key, list);
  }
  const clean = name.trim();
  const exists = saved.some((s) => s.name === clean);
  return (
    <div className="study-tools">
      <button
        className="soon-button"
        aria-pressed={upcoming}
        title={dateFmt(today) + " ~ " + dateFmt(addDays(today, 29))}
        onClick={toggleSoon}
      >
        <CalendarClock />
        30일 내 기준일
      </button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          setName("");
          undo(undefined);
        }}
      >
        <DialogTrigger asChild>
          <button>
            <Bookmark />내 조건{saved.length > 0 && <b>{saved.length}</b>}
          </button>
        </DialogTrigger>
        <DialogContent className="app-dialog screens-dialog" showCloseButton={false}>
          <header>
            <DialogTitle>내 조건</DialogTitle>
            <DialogClose className="icon-button" aria-label="닫기">
              <X size={20} />
            </DialogClose>
          </header>
          <DialogDescription>
            이 브라우저에 검색어, 필터, 정렬과 보기 방식을 저장해요. 불러오면 현재 목록에 최신 데이터로
            적용돼요.
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!clean || (saved.length >= 12 && !exists)) return;
              store([
                { ...current, name: clean, next30Days: upcoming },
                ...saved.filter((s) => s.name !== clean),
              ]);
              setName("");
              undo(undefined);
            }}
          >
            <div className="screen-description">{describe(current)}</div>
            <div className="screen-form">
              <Input
                maxLength={28}
                placeholder="예: 코스피 분기배당"
                aria-label="검색 조건 이름"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Button disabled={!clean || (saved.length >= 12 && !exists)} type="submit">
                {exists ? "덮어쓰기" : "조건 저장"}
              </Button>
            </div>
          </form>
          <div className="screen-head">
            <strong>
              저장한 조건 <small>{saved.length} / 12</small>
            </strong>
            {removed && saved.length < 12 && (
              <button
                onClick={() => {
                  store([removed, ...saved]);
                  undo(undefined);
                }}
              >
                삭제 취소
              </button>
            )}
          </div>
          {!saved.length && (
            <p className="subtle">자주 쓰는 조건을 저장하면 여기서 바로 찾을 수 있어요.</p>
          )}
          {saved.map((s) => (
            <div key={s.name} className="saved-screen">
              <button
                onClick={() => {
                  apply(
                    s.next30Days
                      ? { ...s, filters: { ...s.filters, dateFrom: today, dateTo: addDays(today, 29) } }
                      : s,
                  );
                  setOpen(false);
                }}
                aria-label={s.name + " 불러오기"}
              >
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {s.next30Days
                      ? "30일 내 기준일 · " +
                        describe({ ...s, filters: { ...s.filters, dateFrom: "", dateTo: "" } })
                      : describe(s)}
                  </small>
                </div>
                <ChevronRight size={16} />
              </button>
              <button
                className="icon-button"
                aria-label={s.name + " 삭제"}
                onClick={() => {
                  store(saved.filter((x) => x !== s));
                  undo(s);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </DialogContent>
      </Dialog>
      <button className="compare-trigger" onClick={compare}>
        <Columns3 />
        종목 비교{count > 0 && <b>{count}</b>}
      </button>
    </div>
  );
}
