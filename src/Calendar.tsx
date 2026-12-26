import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Company } from "./Common";
import { monthOf, monthDay, won, fmt, type SearchStock } from "./lib/domain";
export function Calendar({
  stocks,
  today,
  open,
}: {
  stocks: SearchStock[];
  today: string;
  open: (code: string) => void;
}) {
  const [month, change] = useState(monthOf(today)),
    [day, pick] = useState(""),
    [mode, view] = useState<"date" | "payment">("date");
  const events = stocks
    .flatMap((s) =>
      s.events.filter((e) => e[mode]?.startsWith(month)).map((e) => ({ s, e, d: e[mode]! })),
    )
    .sort((a, b) => a.d.localeCompare(b.d));
  const first = new Date(month + "-01T00:00Z").getUTCDay();
  const length = new Date(Date.parse(monthOf(month, 1) + "-01") - 86400000).getUTCDate();
  const rows = day ? events.filter((e) => e.d === day) : events;
  function setMonth(v: string) {
    change(v);
    pick("");
  }
  return (
    <section className="calendar-page">
      <div className="between">
        <h1>배당 캘린더</h1>
        <div className="choices">
          <button
            aria-pressed={mode === "date"}
            onClick={() => {
              view("date");
              pick("");
            }}
          >
            배당기준일
          </button>
          <button
            aria-pressed={mode === "payment"}
            onClick={() => {
              view("payment");
              pick("");
            }}
          >
            지급 예정일
          </button>
        </div>
      </div>
      <div className="month-head">
        <button
          className="icon-button"
          aria-label="이전 달"
          onClick={() => setMonth(monthOf(month, -1))}
        >
          <ChevronLeft />
        </button>
        <h2>
          {month.slice(0, 4)}년 {+month.slice(-2)}월
        </h2>
        <button className="icon-button" aria-label="다음 달" onClick={() => setMonth(monthOf(month, 1))}>
          <ChevronRight />
        </button>
        <Button variant="secondary" onClick={() => setMonth(monthOf(today))}>
          이번 달
        </Button>
      </div>
      <div className="cal-layout">
        <div className="grid-days">
          {[..."일월화수목금토"].map((d) => (
            <i key={d}>{d}</i>
          ))}
          {Array.from({ length: first }, (_, i) => (
            <span key={i} />
          ))}
          {Array.from({ length }, (_, i) => {
            const d = month + "-" + String(i + 1).padStart(2, "0");
            const count = events.filter((e) => e.d === d).length;
            return (
              <button
                className={d === today ? "today" : ""}
                key={d}
                aria-pressed={d === day}
                onClick={() => pick(day === d ? "" : d)}
              >
                <b>{i + 1}</b>
                {count > 0 && (
                  <span>
                    {count}
                    <span>개</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="event-list">
          <div className="between">
            <h3>
              {day ? monthDay(day) : "이번 달 전체"} <small>{fmt(rows.length)}건</small>
            </h3>
            {day && <button onClick={() => pick("")}>전체 보기</button>}
          </div>
          {!rows.length && <p className="empty-small">확인된 일정이 없어요.</p>}
          {rows.map(({ s, d, e }) => (
            <button className="cal-event" key={d + s.code + e.id} onClick={() => open(s.code)}>
              <span>{d.slice(5).replace("-", ".")}</span>
              <Company s={s} />
              <b>{e.amount == null ? "미정" : won(e.amount)}</b>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
