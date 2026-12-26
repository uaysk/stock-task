import { useState } from "react";
import { SlidersHorizontal, ChevronDown, Check, Search, RotateCcw, X, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from "@/components/ui/sheet";
import {
  blank,
  addDays,
  monthOf,
  fmt,
  reportLink,
  isActive,
  invalidRange,
  rangeLabel,
  ranges,
  numericKeys,
  type Filters,
  type RangeKey,
  type Row,
  type Bound,
} from "./lib/domain";
import { Tip } from "./Common";

type Apply = (f: Filters) => void;
type FilterProps = { f: Filters; set: Apply };
function changeBounds(f: Filters, key: RangeKey, pair: Bound) {
  const ranges = { ...f.ranges };
  if (pair[0] || pair[1]) ranges[key] = pair;
  else delete ranges[key];
  return { ...f, ranges };
}
const chips = {
  type: ["보통주", "우선주"],
  dividends: ["금액 공시", "금액 미정", "현금배당", "분기배당", "중간배당", "결산배당"],
  trading: ["거래 중", "거래정지"],
  opinion: ["상", "중", "하", "미설정"],
} as const;
function Choices({
  items,
  value,
  onChange,
}: {
  items: readonly string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="choices">
      {["", ...items].map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(value === v ? "" : v)}
          aria-pressed={v === value}
        >
          {v || "전체"}
        </button>
      ))}
    </div>
  );
}
function Bounds({ f, set, field }: { field: RangeKey } & FilterProps) {
  const [a, b] = f.ranges[field] || ["", ""];
  const [title, suffix] = ranges[field];
  return (
    <div className="bounds">
      {([a, b] as const).map((n, i) => (
        <label key={i}>
          <Input
            type="number"
            step="any"
            inputMode="decimal"
            aria-label={title + " " + (i ? "최대" : "최소")}
            value={n}
            placeholder={i ? "최대" : "최소"}
            onChange={(e) => set(changeBounds(f, field, i ? [a, e.target.value] : [e.target.value, b]))}
          />
          <span>{suffix}</span>
        </label>
      ))}
    </div>
  );
}
function Dates({ f, set, today }: FilterProps & { today: string }) {
  const current = monthOf(today);
  const next = monthOf(today, 1);
  const options = [
    ["전체", "", ""],
    ["이번 달", current + "-01", addDays(next + "-01", -1)],
    ["다음 달", next + "-01", addDays(monthOf(today, 2) + "-01", -1)],
    ["오늘부터 30일", today, addDays(today, 29)],
    ["최근 1년", addDays(today, -364), today],
  ];
  return (
    <>
      <div className="choices">
        {options.map(([label, a, b]) => (
          <button
            type="button"
            key={label}
            aria-pressed={f.dateFrom === a && f.dateTo === b}
            onClick={() => set({ ...f, dateFrom: a, dateTo: b })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="date-range">
        <Input
          type="date"
          aria-label="배당기준일 시작"
          value={f.dateFrom}
          onChange={(e) => set({ ...f, dateFrom: e.target.value })}
        />
        <span>~</span>
        <Input
          type="date"
          aria-label="배당기준일 종료"
          value={f.dateTo}
          onChange={(e) => set({ ...f, dateTo: e.target.value })}
        />
      </div>
    </>
  );
}
function MoreFilters({
  f,
  set,
  today,
  count,
}: { today: string; count: (f: Filters) => number } & FilterProps) {
  const [open, toggle] = useState(false),
    [draft, update] = useState(f);
  const invalid = invalidRange(draft);
  const field = (k: keyof typeof chips) => (
    <Choices value={draft[k]} items={chips[k]} onChange={(v) => update({ ...draft, [k]: v })} />
  );
  const extra = applied(f).length;
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        toggle(o);
        if (o) update(f);
      }}
    >
      <SheetTrigger asChild>
        <Button variant="secondary" className={"filter-btn advanced-trigger " + (extra ? "chosen" : "")}>
          <SlidersHorizontal size={16} />
          상세 필터{extra > 0 && <b>{extra}</b>}
        </Button>
      </SheetTrigger>
      <SheetContent showCloseButton={false} className="panel advanced-panel">
        <header className="panel-head">
          <SheetTitle>상세 필터</SheetTitle>
          <SheetClose aria-label="필터 닫기" className="icon-button">
            <X size={21} />
          </SheetClose>
        </header>
        <SheetDescription className="sr-only">여러 조건을 조합해 기업을 찾아보세요.</SheetDescription>
        <div className="scroll fields">
          <h3>종목 구분</h3>
          {field("type")}
          <h3>거래 상태</h3>
          {field("trading")}
          <h3>배당 구분</h3>
          {field("dividends")}
          <h3>배당기준일</h3>
          <Dates f={draft} set={update} today={today} />
          <h3>내 투자의견</h3>
          {field("opinion")}
          <div className="form-sep" />
          {numericKeys.map((k) => (
            <div key={k}>
              <h3>{ranges[k][0]}</h3>
              <Bounds field={k} f={draft} set={update} />
            </div>
          ))}
        </div>
        {invalid && <p className="error">최솟값과 최댓값의 순서를 확인해 주세요.</p>}
        <div className="panel-footer">
          <Button
            variant="secondary"
            onClick={() => update({ ...blank, market: f.market, industry: f.industry })}
          >
            <RotateCcw size={16} />
            초기화
          </Button>
          <Button
            disabled={!!invalid}
            onClick={() => {
              set(draft);
              toggle(false);
            }}
          >
            {invalid || !open ? "조건 적용" : fmt(count(draft)) + "개 종목 보기"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
function Quick({
  kind,
  f,
  set,
  sectors,
  today,
}: { kind: "industry" | "yield" | "date"; sectors: string[]; today: string } & FilterProps) {
  const [open, toggle] = useState(false),
    [draft, update] = useState(f),
    [query, search] = useState("");
  const text =
    kind === "industry"
      ? f.industry
      : kind === "yield"
        ? rangeLabel(f.ranges.yield || ["", ""], "%")
        : f.dateFrom || f.dateTo
          ? [f.dateFrom.slice(2), f.dateTo.slice(2)].join(" ~ ").replaceAll("-", ".")
          : "";
  const label = { industry: "업종", yield: "배당수익률", date: "배당기준일" }[kind];
  const invalid = invalidRange(draft);
  function apply(value: Filters) {
    set(value);
    toggle(false);
  }
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        toggle(o);
        if (o) {
          update(f);
          search("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          className={"filter-btn " + (text ? "chosen" : "")}
          variant="secondary"
          aria-label={label + (text ? " " + text : "")}
        >
          <span>{text ? (kind === "yield" ? "수익률 " + text : text) : label}</span>
          <ChevronDown size={15} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="quick-pop" align="start" sideOffset={8}>
        {kind === "industry" ? (
          <>
            <label className="inline-search">
              <Search size={17} />
              <Input
                aria-label="업종 검색"
                placeholder="업종 검색"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div className="sectors scroll">
              {["", ...sectors]
                .filter((v) => (v || "전체 업종").includes(query.trim()))
                .map((v) => (
                  <button
                    type="button"
                    key={v}
                    onClick={() => apply({ ...f, industry: v })}
                    className={v === f.industry ? "active" : ""}
                  >
                    {v || "전체 업종"}
                    {v === f.industry && <Check size={16} />}
                  </button>
                ))}
              {query && !sectors.some((v) => v.includes(query)) && (
                <p className="empty-small">일치하는 업종이 없어요.</p>
              )}
            </div>
          </>
        ) : (
          <>
            <h3>{label}</h3>
            {kind === "date" ? (
              <Dates f={draft} set={update} today={today} />
            ) : (
              <>
                <div className="choices">
                  {["", "1", "3", "5", "7"].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={(draft.ranges.yield?.[0] || "") === n && !draft.ranges.yield?.[1]}
                      onClick={() => update(changeBounds(draft, "yield", [n, ""]))}
                    >
                      {n ? n + "% 이상" : "전체"}
                    </button>
                  ))}
                </div>
                <Bounds f={draft} set={update} field="yield" />
              </>
            )}
            {invalid && <p className="error">입력 범위를 확인해 주세요.</p>}
            <Button disabled={!!invalid} className="w-full mt-4" onClick={() => apply(draft)}>
              적용하기
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
function applied(f: Filters) {
  const items: { label: string; clear: Filters }[] = [];
  for (const k of Object.keys(chips) as (keyof typeof chips)[]) {
    if (f[k])
      items.push({ label: (k === "opinion" ? "투자의견 " : "") + f[k], clear: { ...f, [k]: "" } });
  }
  for (const k of numericKeys) {
    const value = f.ranges[k];
    if (value && k !== "yield")
      items.push({
        label: ranges[k][0] + " " + rangeLabel(value, ranges[k][1]),
        clear: changeBounds(f, k, ["", ""]),
      });
  }
  return items;
}
export function FilterBar({
  f,
  set,
  today,
  sectors,
  count,
  download,
  canSave,
}: {
  today: string;
  sectors: string[];
  count: (f: Filters) => number;
  download: () => void;
  canSave: boolean;
} & FilterProps) {
  const items = applied(f);
  return (
    <>
      <div className="filter-bar">
        <div className="market-chips" role="group" aria-label="시장 선택">
          {(["", "KOSPI", "KOSDAQ"] as const).map((v) => (
            <button key={v} aria-pressed={v === f.market} onClick={() => set({ ...f, market: v })}>
              {v === "KOSPI" ? "코스피" : v === "KOSDAQ" ? "코스닥" : "전체"}
            </button>
          ))}
        </div>
        <span className="vline" />
        <div className="quick-controls">
          {(["industry", "yield", "date"] as const).map((kind) => (
            <Quick key={kind} kind={kind} f={f} set={set} sectors={sectors} today={today} />
          ))}
        </div>
        <MoreFilters f={f} set={set} today={today} count={count} />
        {(f.market || isActive(f)) && (
          <button
            className="icon-button reset"
            aria-label="필터 초기화"
            onClick={() => set(blank)}
            title="필터 초기화"
          >
            <RotateCcw size={16} />
          </button>
        )}
        <Tip text="현재 결과를 CSV로 저장">
          <Button
            variant="ghost"
            disabled={!canSave}
            className="download"
            aria-label="검색 결과 다운로드"
            onClick={download}
          >
            <Download size={16} />
            <span>다운로드</span>
          </Button>
        </Tip>
      </div>
      {items.length > 0 && (
        <div className="applied">
          {items.map((item) => (
            <button
              key={item.label}
              onClick={() => set(item.clear)}
              aria-label={item.label + " 필터 해제"}
            >
              {item.label}
              <X size={13} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
export function exportList(rows: Row[], date: string) {
  const escape = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const str = String(v).replaceAll('"', '""');
    return '"' + (typeof v === "string" && /^[=+\-@\t\r]/.test(str) ? "'" : "") + str + '"';
  };
  const text = [
    [
      "종목명",
      "종목코드",
      "시장",
      "업종",
      "시세 기준일",
      "현재가(원)",
      "등락률(%)",
      "시가총액(원)",
      "배당기준일",
      "주당배당금(원)",
      "배당수익률(%)",
      "배당구분",
      "PER",
      "PBR",
      "ROE(%)",
      "최근분기",
      "영업이익(원)",
      "당기순이익(원)",
      "순이익 증감률(%)",
      "전년 연간 대비 누적 순이익(%)",
      "공시 시가배당률(%)",
      "지급 예정일",
      "공시 출처",
    ],
    ...rows.map(({ s, date, dps, dividend }) => [
      s.name,
      s.code,
      s.market,
      s.industry,
      s.asOf,
      s.price,
      s.change,
      s.cap,
      date,
      dps,
      s.yield,
      dividend?.category,
      s.per,
      s.pbr,
      s.roe,
      s.report,
      s.op,
      s.net,
      s.yoy,
      s.annualRatio,
      dividend?.rate,
      dividend?.payment,
      dividend ? reportLink(dividend.id) : null,
    ]),
  ]
    .map((r) => r.map(escape).join(","))
    .join("\r\n");
  const el = document.createElement("a");
  el.href = URL.createObjectURL(new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" }));
  el.download = "배당로그_" + date + ".csv";
  el.click();
  setTimeout(() => URL.revokeObjectURL(el.href), 1000);
}
