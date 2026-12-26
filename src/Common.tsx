import { useEffect, useId, useState, type ReactNode } from "react";
import {
  CircleHelp,
  Heart,
  LoaderCircle,
  X,
  ArrowUpRight,
  Clock3,
  CloudDownload,
  ChevronRight,
  Check,
} from "lucide-react";
import { DartSettings } from "./DartSettings";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "@/components/ui/dialog";
import {
  color,
  dateFmt,
  decimal,
  fmt,
  jobLabels,
  phaseNames,
  pct,
  pctProgress,
  remaining,
  timeText,
  won,
  type DataSet,
  type IndexData,
  type JobName,
  type Point,
  type Progress,
  type Stock,
} from "./lib/domain";

export async function api<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/" + path, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
export function Tip({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {children || (
          <button type="button" className="tip" aria-label={text}>
            <CircleHelp size={14} />
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-64 leading-5">{text}</TooltipContent>
    </Tooltip>
  );
}
export function Logo({ s }: { s: Stock }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="company-logo" aria-hidden="true">
      {failed ? (
        s.name.slice(0, 1)
      ) : (
        <img
          src={`https://ssl.pstatic.net/imgstock/fn/real/logo/png/stock/Stock${s.primary}.png`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
export function Company({ s }: { s: Stock }) {
  return (
    <span className="company">
      <Logo s={s} />
      <span className="name-group">
        <span className="name-text">
          {s.name}
          {s.halted && <span className="halt">거래정지</span>}
        </span>
        <span className="stock-meta">
          {s.code} <span className="meta-sep">·</span> {s.market}
        </span>
      </span>
    </span>
  );
}
export function Follow({ s, on, fav }: { s: Stock; on: (code: string) => void; fav: boolean }) {
  return (
    <button
      className={`follow ${fav ? "saved" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        on(s.code);
      }}
      aria-pressed={fav}
      title={fav ? "관심 해제" : "관심 등록"}
      aria-label={s.name + (fav ? " 관심 해제" : " 관심 등록")}
    >
      <Heart size={19} strokeWidth={1.8} fill={fav ? "currentColor" : "none"} />
    </button>
  );
}
export function Line({
  data,
  mode = "index",
  onPoint,
}: {
  data: Point[];
  mode?: "index" | "mini" | "full";
  onPoint?: (point?: Point) => void;
}) {
  const id = useId(),
    [at, setAt] = useState<number>();
  if (data.length < 2) return <span className="subtle">–</span>;
  const vals = data.map((p) => p[1]);
  const max = Math.max(...vals),
    min = Math.min(...vals);
  const w = mode === "full" ? 500 : mode === "mini" ? 96 : 166,
    h = mode === "full" ? 178 : mode === "mini" ? 35 : 82;
  const y = (n: number) =>
    min === max ? h / 2 : 5 + ((max - n) / (max - min)) * (h - (mode === "index" ? 17 : 10));
  const x = (i: number) => (i * (w - 4)) / (vals.length - 1) + 2;
  const path = vals.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(n).toFixed(2)}`).join(" ");
  const current = at == null ? vals.length - 1 : Math.min(at, vals.length - 1);
  return (
    <svg
      aria-hidden="true"
      className={"line line-" + mode}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      onPointerMove={
        mode === "full"
          ? (e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const idx = Math.max(
                0,
                Math.min(
                  vals.length - 1,
                  Math.round(((e.clientX - rect.left) / rect.width) * (vals.length - 1)),
                ),
              );
              setAt(idx);
              onPoint?.(data[idx]);
            }
          : undefined
      }
      onPointerLeave={() => {
        setAt(undefined);
        onPoint?.();
      }}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".29" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {mode === "full" &&
        [0.25, 0.5, 0.75].map((v) => (
          <path key={v} d={`M0 ${h * v} H${w}`} stroke="var(--edge)" strokeDasharray="4 4" />
        ))}
      {mode !== "mini" && <path d={path + ` L${w - 2} ${h} H2 Z`} fill={`url(#${id})`} />}
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={mode === "mini" ? 1.65 : 2.2}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {mode === "full" && at != null && (
        <path d={`M${x(current)} 0 V${h}`} stroke="currentColor" strokeDasharray="3 3" opacity={0.5} />
      )}
      {mode !== "mini" && (
        <>
          <circle cx={x(current)} cy={y(vals[current])} r="7" fill="currentColor" opacity=".14" />
          <circle cx={x(current)} cy={y(vals[current])} r="3.4" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

const chartMemo = new Map<string, { data: Promise<Point[]>; at: number }>();
function pointsFor(code: string) {
  const cached = chartMemo.get(code);
  if (cached && Date.now() - cached.at < 600000) return cached.data;
  const data = api<Point[]>("stocks/" + code + "/chart").catch(() => {
    chartMemo.delete(code);
    return [] as Point[];
  });
  if (chartMemo.size >= 300) chartMemo.delete(chartMemo.keys().next().value!);
  chartMemo.set(code, { data, at: Date.now() });
  return data;
}
export function usePoints(code: string, active = true) {
  const [result, set] = useState<{ code: string; points: Point[] }>();
  useEffect(() => {
    let cancelled = false;
    if (!active) return;
    const load = () => {
      if (!document.hidden)
        void pointsFor(code).then((points) => {
          if (!cancelled) set({ code, points });
        });
    };
    load();
    const timer = setInterval(load, 600000);
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [code, active]);
  return code === result?.code ? result.points : undefined;
}
export function MiniChart({ code }: { code: string }) {
  const [el, node] = useState<HTMLSpanElement | null>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    if (!el) return;
    let timer: number | undefined;
    const obs = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer);
      if (entry.isIntersecting) timer = window.setTimeout(() => show(true), 120);
      else show(false);
    });
    obs.observe(el);
    return () => {
      obs.disconnect();
      window.clearTimeout(timer);
    };
  }, [el]);
  const points = usePoints(code, visible);
  return (
    <span
      ref={node}
      className={`mini ${points?.length ? color(points[points.length - 1][1] - points[0][1]) : ""}`}
    >
      {points ? <Line data={points} mode="mini" /> : <span className="spark-loading" />}
    </span>
  );
}
export function InteractiveChart({ data, stock = false }: { data: Point[]; stock?: boolean }) {
  const [cursor, set] = useState<Point[]>();
  if (data.length < 2) return <p className="empty-small">차트 데이터가 부족해요.</p>;
  const point = cursor?.[0] ?? data[data.length - 1];
  const diff = point[1] - data[0][1];
  const trend = data[data.length - 1][1] - data[0][1];
  return (
    <div className="interactive-chart">
      <div className="chart-date">
        <span>{dateFmt(point[0])}</span>
        <strong>{stock ? won(point[1]) : decimal(point[1])}</strong>
        <span className={color(diff)}>{pct((diff / data[0][1]) * 100, true)}</span>
      </div>
      <div className={color(trend)}>
        <Line data={data} mode="full" onPoint={(p) => set(p ? [p] : undefined)} />
      </div>
      <div className="axis">
        <span>{dateFmt(data[0][0])}</span>
        <span>최근 {data.length}거래일</span>
        <span>{dateFmt(data[data.length - 1][0])}</span>
      </div>
    </div>
  );
}

export function Summary({
  data,
  calendar,
  progress,
  showStatus,
}: {
  data: DataSet;
  calendar: () => void;
  progress?: Progress;
  showStatus: () => void;
}) {
  const [index, setIndex] = useState<IndexData>();
  const month = data.today.slice(0, 7);
  const count = data.stocks.filter((s) => s.events.some((e) => e.date?.startsWith(month))).length;
  const job = progress?.jobs.filings;
  return (
    <>
      <section className="summary" aria-label="국내 시장 현황">
        {data.indices.map((item) => (
          <button
            key={item.code}
            className={"market-card " + color(item.change)}
            onClick={() => setIndex(item)}
          >
            <div>
              <span className="summary-label">{item.code === "KOSPI" ? "코스피" : "코스닥"}</span>
              <strong>{decimal(item.price)}</strong>
              <span className="index-diff">
                {item.diff > 0 ? "+" : ""}
                {decimal(item.diff)} <span>({pct(item.change, true)})</span>
              </span>
            </div>
            <Line data={item.history} />
          </button>
        ))}
        <button className="market-card cal-card" onClick={calendar}>
          <div>
            <span className="summary-label">{+month.slice(5)}월 배당기준일</span>
            <strong>
              {fmt(count)}
              <span>개 종목</span>
            </strong>
            <span className="see-calendar">
              배당 캘린더 보기 <ChevronRight size={14} />
            </span>
          </div>
          <img src="/dividend.webp" alt="" width="132" height="121" />
        </button>
      </section>
      {job && job.phase !== "ready" && (
        <button className="progress-row" onClick={showStatus}>
          <span className={"status-light " + job.phase} aria-hidden="true" />
          <b>통합 공시 {phaseNames[job.phase]}</b>
          <span className="progress-track">
            <span style={{ width: pctProgress(job) + "%" }} />
          </span>
          <span className="progress-figures">
            <strong>{pctProgress(job).toFixed(1)}%</strong>{" "}
            <span>
              {fmt(job.done)} / {fmt(job.total)}건
            </span>
          </span>
          <span className="time-left">
            <Clock3 size={14} />
            {job.retryAt ? timeText(job.retryAt).slice(-5) + " 재시도 · " : ""}
            {job.eta == null ? "남은 시간 계산 중" : "약 " + remaining(job.eta) + " 남음"}
          </span>
          <ChevronRight size={15} />
        </button>
      )}
      <Dialog
        open={!!index}
        onOpenChange={(v) => {
          if (!v) setIndex(undefined);
        }}
      >
        {index && (
          <DialogContent className="app-dialog">
            <DialogTitle>{index.code === "KOSPI" ? "코스피" : "코스닥"} 지수</DialogTitle>
            <DialogDescription>첫 거래일 대비 등락률이에요.</DialogDescription>
            <InteractiveChart data={index.history} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
export function StatusDialog({
  open,
  onOpenChange,
  status,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  status?: Progress;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="app-dialog status-dialog" showCloseButton={false}>
        <header>
          <DialogTitle>데이터 수집 현황</DialogTitle>
          <DialogClose className="icon-button" aria-label="닫기">
            <X size={21} />
          </DialogClose>
        </header>
        <DialogDescription>
          수집이 끝난 자료부터 자동으로 반영돼요. 시간은 한국 기준이에요.
        </DialogDescription>
        <div className="scroll">
          <DartSettings />
          {status?.opendart && (
            <p className="help" role="status">
              {status.opendart.message}
            </p>
          )}
          {!status ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            (Object.keys(jobLabels) as JobName[]).map((key) => {
              const job = status.jobs[key];
              const running = job.phase !== "ready";
              const unit =
                key === "filings"
                  ? "건"
                  : key === "financials"
                    ? "개 파일"
                    : key === "months"
                      ? "개월"
                      : "페이지";
              return (
                <div className="job" key={key}>
                  <div>
                    <span>
                      {running ? <CloudDownload size={17} /> : <Check size={17} />}
                      <b>{jobLabels[key]}</b>
                    </span>
                    <span className={job.phase}>{phaseNames[job.phase]}</span>
                  </div>
                  <div className="progress-track">
                    <span style={{ width: pctProgress(job) + "%" }} />
                  </div>
                  <div>
                    <span>
                      {job.total > 1 ? fmt(job.done) + " / " + fmt(job.total) + unit + " · " : ""}
                      {pctProgress(job).toFixed(1)}%
                    </span>
                    <span>
                      {!running
                        ? timeText(job.updated) + " 갱신"
                        : job.eta != null
                          ? "약 " + remaining(job.eta) + " 남음"
                          : "남은 시간 계산 중"}
                    </span>
                  </div>
                  {key === "filings" && job.opendart != null && (
                    <div className="filing-sources">
                      <span>
                        OpenDART {fmt(job.opendart)}건 · KIND {fmt(job.kind ?? 0)}건
                      </span>
                      {!!job.fallback && <span>보완 대기 {fmt(job.fallback)}건</span>}
                    </div>
                  )}
                  {job.retryAt && <p>{timeText(job.retryAt)}부터 순차 재시도</p>}
                  {!!job.failed && <p>미처리 {fmt(job.failed)}건은 다시 확인할 예정이에요.</p>}
                </div>
              );
            })
          )}
          <p className="help">
            같은 공시는 한 번만 집계해요. 예상 시간은 최근 처리 속도와 현재 대기 시간을 반영해요. 요청
            제한이 반복되면 더 걸릴 수 있어요. 원천이 응답하지 않으면 직전 자료를 유지해요.
          </p>
          <h3>데이터 출처와 표시 기준</h3>
          <div className="sources">
            <a href="https://stock.naver.com/" target="_blank" rel="noreferrer">
              네이버페이 증권 <ArrowUpRight />
            </a>
            <p>
              종목·시세·지수·로고. 장중 시세는 10분마다, 지수는 2분마다 확인해요. 일부 시세는 지연될 수
              있어요.
            </p>
            <a
              href="https://kind.krx.co.kr/disclosure/details.do?method=searchDetailsMain"
              target="_blank"
              rel="noreferrer"
            >
              한국거래소 KIND <ArrowUpRight />
            </a>
            <p>
              배당 원문은 OpenDART에서 먼저 읽고 누락된 자료는 KIND에서 확인해요. 주당배당금은 해당
              기준일의 세전 금액이에요. 기준일만 발표하면 ‘미정’, 자료가 없으면 ‘–’로 표시해요. 무배당을
              의미하지 않아요.
            </p>
            <p>
              공시 원문 확인 전에는{" "}
              <a href="https://stock.moneydog.co.kr/calendar" target="_blank" rel="noreferrer">
                배당수첩
              </a>
              과{" "}
              <a
                href="https://worldmoneyroadmap.com/ko/korea-dividends/"
                target="_blank"
                rel="noreferrer"
              >
                World Money Roadmap
              </a>
              의 DART 기반 달력을 보조로 사용해요.
            </p>
            <a
              href="https://opendart.fss.or.kr/disclosureinfo/fnltt/dwld/main.do"
              target="_blank"
              rel="noreferrer"
            >
              금융감독원 OpenDART <ArrowUpRight />
            </a>
            <p>
              6시간마다 새 공시 자료를 확인해요. 연결 재무제표를 우선하며 없으면 별도를 사용해요. 4분기는
              연간에서 3분기 누적을 차감해요.
            </p>
            <p>
              배당수익률은 지난 365일의 확인된 주당 현금배당 합계를 표시 주가로 나눈 값이에요. 주식분할
              등은 보정하지 않으며 수집 중에는 일부 금액이 빠질 수 있어요.
            </p>
            <p>
              PER은 기업 전체 시가총액을 최근 4분기 순이익으로, PBR은 최근 자본총계로 나눈 값이에요.
              ROE는 최근 4분기 순이익을 전년 동기와 최근 분기 자본총계의 평균으로 나눈 값이에요.
            </p>
            <p>
              순이익 증감률은 최근 분기를 전년 동기와 비교해요. 전년 연간 대비 누적 순이익은 해당
              회계연도 1분기부터 최근 분기까지의 순이익 합계를 직전 연간 순이익으로 나눠요.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
