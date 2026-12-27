import { useState, useMemo } from "react";
import { Columns3, Heart, Plus, Search, X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Company, Logo } from "./Common";
import {
  amountKR,
  blank,
  countdown,
  dateFmt,
  decimal,
  matches,
  pct,
  won,
  color,
  type Row,
  type SearchStock,
} from "./lib/domain";

type Props = {
  selected: SearchStock[];
  update: (codes: string[]) => void;
  all: SearchStock[];
  rows: Row[];
  today: string;
  fav: string[];
  close: () => void;
  open: (code: string) => void;
};
type Metric = [string, (s: SearchStock) => string, ((s: SearchStock) => string)?];
function metrics(today: string): Metric[] {
  return [
    ["현재가", (s) => won(s.price)],
    ["등락률", (s) => pct(s.change, true), (s) => color(s.change)],
    ["시가총액", (s) => amountKR(s.cap)],
    ["1년 주당배당금", (s) => won(s.annual)],
    [
      "다음 기준일",
      (s) => {
        const d = s.events.findLast((e) => e.date && e.date >= today)?.date;
        return d ? dateFmt(d) + " · " + countdown(d, today) : "–";
      },
    ],
    [
      "예정 주당배당금",
      (s) => {
        const e = s.events.findLast((e) => e.date && e.date >= today);
        return e && e.amount == null ? "미정" : won(e?.amount);
      },
    ],
    ["PER (배)", (s) => decimal(s.per)],
    ["PBR (배)", (s) => decimal(s.pbr)],
    ["ROE", (s) => pct(s.roe)],
    ["영업이익", (s) => amountKR(s.op)],
    ["당기순이익", (s) => amountKR(s.net)],
    ["순이익 증감률", (s) => pct(s.yoy, true), (s) => color(s.yoy)],
    ["실적 기준일", (s) => dateFmt(s.report)],
    ["시세 기준일", (s) => dateFmt(s.asOf)],
  ];
}
export function CompareDialog({ selected, update, all, rows, today, fav, close, open }: Props) {
  const [limit, setLimit] = useState(24);
  const [term, search] = useState(""),
    [watch, scope] = useState(false),
    [adding, setAdding] = useState(false);
  const picking = selected.length < 2 || (adding && selected.length < 3);
  const codes = selected.map((s) => s.code);
  const choices = useMemo(() => {
    if (!picking) return [];
    const q = term.trim();
    const pool = watch ? all.filter((s) => fav.includes(s.code)) : all;
    const list = q ? matches(pool, q, blank, {}).map((r) => r.s) : watch ? pool : rows.map((r) => r.s);
    return list.filter((s) => !selected.includes(s));
  }, [term, all, rows, selected, fav, picking, watch]);
  function choose(s: SearchStock) {
    update([...codes, s.code]);
    search("");
    setLimit(24);
    setAdding(false);
  }
  const largest = Math.max(0, ...selected.map((s) => s.yield ?? 0));
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="app-dialog compare-dialog" showCloseButton={false}>
        <header>
          <DialogTitle className="flex gap-2 items-center">
            <Columns3 size={19} />
            종목 비교 <small>{codes.length} / 3</small>
          </DialogTitle>
          <DialogClose aria-label="비교 닫기" className="icon-button">
            <X size={20} />
          </DialogClose>
        </header>
        <DialogDescription>
          최대 세 종목의 배당과 실적을 비교해요. 선택한 종목은 이 브라우저에 남아요.
        </DialogDescription>
        <div className="compare-picks">
          {selected.map((s) => (
            <div key={s.code} className="compare-pick">
              <button onClick={() => open(s.code)} title={s.name + " 상세 보기"}>
                <Logo s={s} />
                <strong>{s.name}</strong>
                <small>{s.code}</small>
              </button>
              <button
                aria-label={s.name + " 비교 제외"}
                onClick={() => {
                  update(codes.filter((c) => c !== s.code));
                  search("");
                  setAdding(false);
                }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
          {Array.from({ length: 3 - selected.length }, (_, i) => (
            <button
              key={i}
              className="compare-slot"
              onClick={() => {
                setAdding(true);
                requestAnimationFrame(() => document.getElementById("compare-query")?.focus());
              }}
            >
              <Plus size={17} />
              {selected.length + i === 2 ? "추가 선택" : "종목 선택"}
            </button>
          ))}
        </div>
        {picking ? (
          <div className="compare-picker">
            <div className="inline-search">
              <Search size={18} />
              <Input
                id="compare-query"
                aria-label="비교 종목 검색"
                placeholder="종목명, 초성, 코드, 업종 검색"
                value={term}
                onChange={(e) => {
                  search(e.target.value);
                  setLimit(24);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && choices.length === 1)
                    choose(choices[0]);
                }}
              />
              {term && (
                <button aria-label="비교 검색 지우기" onClick={() => search("")}>
                  <X size={16} />
                </button>
              )}
            </div>
            <div className="pick-head">
              <button aria-pressed={!watch} onClick={() => scope(false)}>
                {term.trim() ? "전체 검색" : "현재 목록"}
              </button>
              <button aria-pressed={watch} onClick={() => scope(true)}>
                <Heart size={14} />
                관심 종목
              </button>
              {selected.length === 2 && (
                <button
                  onClick={() => {
                    setAdding(false);
                    search("");
                  }}
                >
                  비교로 돌아가기
                </button>
              )}
            </div>
            <div className="pick-list" key={term + watch}>
              {!choices.length && (
                <p className="empty-small">
                  {!term.trim() && !watch
                    ? "목록에 추가할 종목이 없어요. 위에서 전체 종목을 검색해 보세요."
                    : "일치하는 다른 종목이 없어요."}
                </p>
              )}
              {choices.slice(0, limit).map((s) => (
                <button key={s.code} onClick={() => choose(s)} aria-label={s.name + " 비교 추가"}>
                  <Company s={s} />
                  <span>
                    {won(s.price)}
                    <small>배당수익률 {pct(s.yield)}</small>
                  </span>
                  <Plus size={16} />
                </button>
              ))}
              {choices.length > limit && (
                <button className="more-picks" onClick={() => setLimit((n) => n + 24)}>
                  비교 후보 더 보기
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="comparison-scroll">
              <table className="comparison" aria-label="종목별 배당과 재무 비교">
                <thead>
                  <tr>
                    <th scope="col">비교 항목</th>
                    {selected.map((s) => (
                      <th key={s.code} scope="col">
                        {s.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="yield-bars">
                    <th scope="row">배당수익률</th>
                    {selected.map((s) => (
                      <td key={s.code}>
                        {pct(s.yield)}
                        <div>
                          <i
                            style={{
                              width:
                                largest && s.yield != null
                                  ? Math.max(0, (s.yield / largest) * 100) + "%"
                                  : "0%",
                            }}
                          />
                        </div>
                      </td>
                    ))}
                  </tr>
                  {metrics(today).map(([label, value, tone]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {selected.map((s) => (
                        <td key={s.code} className={tone?.(s)}>
                          {value(s)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                배당수익률은 지난 365일간 확인된 현금배당 합계와 표시 주가 기준이에요. 종목별 실적
                기준일이 다를 수 있어요. ‘–’는 확인된 자료가 없는 항목이에요.
              </p>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
