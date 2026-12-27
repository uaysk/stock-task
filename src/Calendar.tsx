import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Heart, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Company } from "./Common";
import { monthOf, monthDay, won, fmt, countdown, dateFmt, type SearchStock } from "./lib/domain";
export function Calendar({
  stocks,
  fav,
  today,
  open,
}: {
  stocks: SearchStock[];
  fav: string[];
  today: string;
  open: (code: string) => void;
}) {
  const [month, change] = useState(monthOf(today)),
    [day, pick] = useState(""),
    [mode, view] = useState<"date" | "payment">("date");
  const [personal, setPersonal] = useState(false);
  const [limit, more] = useState(50);
  const { events, counts, next } = useMemo(() => {
    const watched = new Set(fav);
    const events: { s: SearchStock; e: SearchStock["events"][number]; d: string }[] = [];
    const counts = new Map<string, number>();
    let next = "";
    for (const s of stocks) {
      if (personal && !watched.has(s.code)) continue;
      for (const e of s.events) {
        const d = e[mode];
        if (!d) continue;
        if (d >= today && (!next || d < next)) next = d;
        if (!d.startsWith(month)) continue;
        counts.set(d, (counts.get(d) ?? 0) + 1);
        events.push({ s, e, d });
      }
    }
    events.sort((a, b) => a.d.localeCompare(b.d));
    return { events, counts, next };
  }, [stocks, month, mode, today, fav, personal]);
  function selectDay(d: string) {
    pick(d);
    more(50);
  }
  const first = new Date(month + "-01T00:00Z").getUTCDay();
  const length = new Date(Date.parse(monthOf(month, 1) + "-01") - 86400000).getUTCDate();
  const rows = day ? events.filter((e) => e.d === day) : events;
  function setMonth(v: string) {
    change(v);
    selectDay("");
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
              selectDay("");
            }}
          >
            배당기준일
          </button>
          <button
            aria-pressed={mode === "payment"}
            onClick={() => {
              view("payment");
              selectDay("");
            }}
          >
            지급 예정일
          </button>
        </div>
      </div>
      <div className="cal-tools">
        <button
          className="personal-cal"
          aria-pressed={personal}
          onClick={() => {
            setPersonal(!personal);
            selectDay("");
          }}
        >
          <Heart size={15} fill={personal ? "currentColor" : "none"} />
          관심 종목만
        </button>
        {next && (
          <button
            className="next-cal"
            onClick={() => {
              change(next.slice(0, 7));
              selectDay(next);
            }}
          >
            <CalendarClock size={15} />
            가장 가까운 일정{" "}
            <strong>
              {dateFmt(next)} · {countdown(next, today)}
            </strong>
            <ChevronRight size={14} />
          </button>
        )}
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
            const count = counts.get(d) ?? 0;
            return (
              <button
                className={d === today ? "today" : ""}
                key={d}
                aria-pressed={d === day}
                aria-label={monthDay(d) + " 일정 " + count + "건"}
                aria-current={d === today ? "date" : undefined}
                onClick={() => selectDay(day === d ? "" : d)}
              >
                <b>{i + 1}</b>
                {count > 0 && (
                  <span>
                    {count}
                    <span>건</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="event-list">
          <div className="between">
            <h3>
              {day ? monthDay(day) : +month.slice(5) + "월 전체"} <small>{fmt(rows.length)}건</small>
            </h3>
            {day && <button onClick={() => selectDay("")}>전체 보기</button>}
          </div>
          {!rows.length && (
            <p className="empty-small">
              {personal && !fav.length
                ? "종목 옆 하트를 누르면 관심 종목의 일정을 모아 볼 수 있어요."
                : "확인된 일정이 없어요."}
            </p>
          )}
          {rows.slice(0, limit).map(({ s, d, e }) => (
            <button className="cal-event" key={d + s.code + e.id} onClick={() => open(s.code)}>
              <span>
                {d.slice(5).replace("-", ".")}
                <em>{countdown(d, today)}</em>
              </span>
              <Company s={s} />
              <b>{e.amount == null ? "미정" : won(e.amount)}</b>
            </button>
          ))}
          {rows.length > limit && (
            <Button variant="secondary" className="w-full mt-3" onClick={() => more(limit + 50)}>
              일정 더 보기 · {fmt(rows.length - limit)}건 남음
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
