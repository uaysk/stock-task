import { useState, useEffect } from "react";
import { ExternalLink, X, Check, Columns3 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetClose } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { api } from "./lib/api";
import { Company, Follow, InteractiveChart, usePoints } from "./Common";
import {
  color,
  countdown,
  dateFmt,
  decimal,
  fmt,
  amountKR,
  pct,
  reportLink,
  won,
  type Detail,
  type Stock,
  type Note,
  type Maybe,
} from "./lib/domain";
import { DividendCalculator } from "./DividendCalculator";
import type { Actions } from "./TableView";

function Info({ items }: { items: [string, string][] }) {
  return (
    <dl className="info-grid">
      {items.map(([title, val]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{val}</dd>
        </div>
      ))}
    </dl>
  );
}
function Financials({ detail }: { detail: Detail }) {
  const [annual, change] = useState(false);
  const rows = annual ? detail.years : detail.quarters;
  const chart = rows.slice(-8);
  const max = Math.max(1, ...chart.flatMap((p) => [Math.abs(p.op || 0), Math.abs(p.net || 0)]));
  const num = (n?: Maybe) => (n == null ? "–" : fmt(Math.round(n / 1e8)));
  return (
    <>
      <div className="between">
        <h3>
          기업 실적
          {!annual && rows.length > 0 && (
            <small>
              {" "}
              · {rows.at(-1)!.date.slice(0, 4)}년 {rows.at(-1)!.quarter}분기
            </small>
          )}
        </h3>
        <div className="choices">
          <button aria-pressed={!annual} onClick={() => change(false)}>
            분기
          </button>
          <button aria-pressed={annual} onClick={() => change(true)}>
            연간
          </button>
        </div>
      </div>
      {rows.length ? (
        <>
          <div className="bar-legend">
            <span>영업이익</span>
            <span>당기순이익</span>
          </div>
          <div className="bars">
            {chart.map((p) => (
              <div
                key={p.date}
                title={p.date + " 영업이익 " + amountKR(p.op) + " · 순이익 " + amountKR(p.net)}
              >
                {[p.op, p.net].map(
                  (v, i) =>
                    v != null && (
                      <i
                        key={i}
                        style={{
                          height: Math.max(1, (Math.abs(v) / max) * 47) + "%",
                          [v < 0 ? "top" : "bottom"]: "50%",
                        }}
                      />
                    ),
                )}
                <span>{p.date.slice(2, 4) + (annual ? "년" : "Q" + p.quarter)}</span>
              </div>
            ))}
          </div>
          <p className="subtle small">단위 억원 · 최근 {rows[rows.length - 1].scope} 기준</p>
          <div className="overflow-x-auto">
            <table className="financial-table">
              <thead>
                <tr>
                  <th>결산월</th>
                  <th>매출액</th>
                  <th>영업이익</th>
                  <th>순이익</th>
                  <th>자본총계</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((p) => (
                  <tr key={p.date}>
                    <td>
                      {dateFmt(p.date).slice(0, 7)}
                      {p.scope !== rows.at(-1)?.scope && <small> {p.scope}</small>}
                    </td>
                    <td>{num(p.sales)}</td>
                    <td>{num(p.op)}</td>
                    <td>{num(p.net)}</td>
                    <td>{num(p.equity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="empty-small">확인된 재무제표가 없어요.</p>
      )}
    </>
  );
}
function Journal({ note, save }: { note: Note; save: (n: Note) => void }) {
  const [edit, set] = useState(note),
    [stored, done] = useState(false);
  const update = (n: Note) => {
    set({ ...edit, ...n });
    done(false);
  };
  return (
    <>
      <h3>내 투자의견</h3>
      <div className="choices">
        {["상", "중", "하", "미설정"].map((o) => (
          <button
            key={o}
            aria-pressed={(edit.opinion || "미설정") === o}
            onClick={() => update({ opinion: o === "미설정" ? "" : o })}
          >
            {o}
          </button>
        ))}
      </div>
      <h3>특이사항</h3>
      <div className="choices">
        {["거래중지", "상장폐지", "감사부적격", "감사의견중지"].map((v) => (
          <button
            key={v}
            aria-pressed={edit.flag === v}
            onClick={() => update({ flag: edit.flag === v ? "" : v })}
          >
            {v}
          </button>
        ))}
      </div>
      <h3>투자 메모</h3>
      <textarea
        className="journal"
        aria-label="투자 메모"
        value={edit.memo || ""}
        maxLength={5000}
        onChange={(e) => update({ memo: e.target.value })}
        placeholder="관심을 갖게 된 이유와 살펴볼 내용을 적어 보세요."
      />
      <p className="subtle small">의견과 메모는 이 브라우저에만 저장돼요.</p>
      <Button
        className="w-full mt-4"
        onClick={() => {
          save({ ...edit, saved: new Date().toISOString() });
          done(true);
        }}
      >
        {stored ? (
          <>
            <Check />
            저장했어요
          </>
        ) : (
          "저장"
        )}
      </Button>
    </>
  );
}
export function DetailView({
  stock: s,
  compare,
  compareFull,
  note,
  save,
  close,
  follow,
  fav,
  today,
}: {
  compare: () => void;
  compareFull: boolean;
  stock: Stock;
  note: Note;
  save: (n: Note) => void;
  close: () => void;
  today: string;
} & Pick<Actions, "fav" | "follow">) {
  const [detail, set] = useState<Detail>(),
    [error, fail] = useState(false);
  const points = usePoints(s.code);
  const announcement = s.events.findLast((d) => d.date && d.date >= today);
  useEffect(() => {
    let active = true;
    const load = () =>
      api<Detail>("stocks/" + s.code)
        .then((v) => {
          if (active) {
            set(v);
            fail(false);
          }
        })
        .catch(() => fail(true));
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [s.code]);
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <SheetContent className="panel detail-panel" showCloseButton={false}>
        <header className="panel-head">
          <SheetTitle>
            <Company s={s} />
          </SheetTitle>
          <button
            className="icon-button"
            aria-label={compareFull ? "비교 목록 관리" : s.name + " 종목 비교"}
            title={compareFull ? "비교 목록 관리" : "종목 비교"}
            onClick={compare}
          >
            <Columns3 size={18} />
          </button>
          <Follow s={s} on={follow} fav={fav.includes(s.code)} />
          <SheetClose aria-label="상세 닫기" className="icon-button">
            <X size={21} />
          </SheetClose>
        </header>
        <SheetDescription className="sr-only">{s.name}의 배당 공시와 재무실적</SheetDescription>
        <div className="scroll detail-scroll">
          <div className="price-detail">
            {won(s.price)} <span className={color(s.change)}>{pct(s.change, true)}</span>
            <small>{dateFmt(s.asOf)} 기준</small>
          </div>
          <Tabs defaultValue="dividends">
            <TabsList className="view-switch">
              <TabsTrigger value="dividends">배당</TabsTrigger>
              <TabsTrigger value="finance">재무</TabsTrigger>
              <TabsTrigger value="overview">기업 정보</TabsTrigger>
              <TabsTrigger value="memo">내 메모</TabsTrigger>
            </TabsList>
            <TabsContent value="dividends">
              <Info
                items={[
                  ["최근 1년 주당배당금", won(s.annual)],
                  ["배당수익률", pct(s.yield)],
                  [
                    "다가오는 기준일",
                    announcement?.date
                      ? dateFmt(announcement.date) + " · " + countdown(announcement.date, today)
                      : "–",
                  ],
                  [
                    "예정 주당배당금",
                    announcement && announcement.amount == null ? "미정" : won(announcement?.amount),
                  ],
                ]}
              />
              <DividendCalculator s={s} />
              <h3>
                배당 이력 <span className="subtle">{s.events.length}</span>
              </h3>
              {s.events.length ? (
                <>
                  <div className="div-head">
                    <span>배당기준일</span>
                    <span>주당배당금</span>
                    <span>지급 예정일</span>
                    <span>출처</span>
                  </div>
                  {s.events.map((d) => (
                    <a
                      className="div-row"
                      key={d.id + (d.date || "")}
                      href={reportLink(d.id) + (d.id.startsWith("month-") ? "#record-" + d.date : "")}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span>
                        {dateFmt(d.date)}
                        <small>{d.method === "현물배당" ? "현물배당" : d.category}</small>
                      </span>
                      <b>
                        {d.amount == null ? "미정" : won(d.amount)}
                        {d.rate != null && <small title="공시에 기재한 시가배당률">{pct(d.rate)}</small>}
                      </b>
                      <span>{dateFmt(d.payment)}</span>
                      <span>
                        {d.id.startsWith("month-")
                          ? "배당수첩"
                          : d.id.startsWith("dart-")
                            ? "DART"
                            : "KIND"}
                        <ExternalLink size={12} />
                      </span>
                    </a>
                  ))}
                  <p className="help">
                    주당배당금 아래의 비율은 공시 시가배당률이에요. 배당기준일과 지급일은 달라요. 최근
                    1년 배당수익률은 확인된 현금배당만 합산해요. 수집 중에는 일부 자료가 빠질 수 있어요.
                    각 행에서 출처를 확인할 수 있어요.
                  </p>
                </>
              ) : (
                <p className="empty-small">현재 확인된 배당 공시가 없어요.</p>
              )}
            </TabsContent>
            <TabsContent value="finance">
              <Info
                items={[
                  ["PER", s.per == null ? "–" : decimal(s.per) + "배"],
                  ["PBR", s.pbr == null ? "–" : decimal(s.pbr) + "배"],
                  ["ROE", pct(s.roe)],
                  ["순이익 전년 동기 대비", pct(s.yoy, true)],
                  ["전년 연간 대비 누적 순이익", pct(s.annualRatio)],
                  ["최근 실적 기준일", dateFmt(s.report)],
                ]}
              />
              {detail ? (
                <Financials detail={detail} />
              ) : (
                <p>{error ? "재무자료를 불러오지 못했어요." : "재무자료를 불러오고 있어요."}</p>
              )}
            </TabsContent>
            <TabsContent value="overview">
              <h3>{s.corp}</h3>
              <p className="help">{s.industry}</p>
              <p className="products">{s.products}</p>
              <Info
                items={[
                  ["시가총액", amountKR(s.cap)],
                  ["결산월", detail?.endMonth || "–"],
                  ["거래량", s.volume == null ? "–" : fmt(s.volume) + "주"],
                  ["상장주식수", s.shares == null ? "–" : fmt(s.shares) + "주"],
                  ["상장일", dateFmt(detail?.listed)],
                  ["대표자", detail?.ceo || "–"],
                  ["소재지", detail?.region || "–"],
                ]}
              />
              <h3>주가 추이</h3>
              {points ? <InteractiveChart data={points} stock /> : <p className="subtle">조회 중</p>}
            </TabsContent>
            <TabsContent value="memo">
              <Journal note={note} save={save} />
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
