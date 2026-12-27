export type Maybe = number | null;
export type Point = [string, number];
export type MarketName = "KOSPI" | "KOSDAQ";
export interface Dividend {
  id: string;
  date: string | null;
  amount: Maybe;
  rate?: Maybe;
  payment?: string | null;
  method?: string;
  source?: string;
  category: string;
}
export interface Stock {
  code: string;
  primary: string;
  name: string;
  market: MarketName;
  price: Maybe;
  cap: Maybe;
  diff: Maybe;
  change: Maybe;
  shares: Maybe;
  volume: Maybe;
  asOf: string;
  halted: boolean;
  corp: string;
  industry: string;
  products: string;
  events: Dividend[];
  annual: Maybe;
  yield: Maybe;
  per: Maybe;
  pbr: Maybe;
  roe: Maybe;
  op: Maybe;
  net: Maybe;
  yoy: Maybe;
  annualRatio: Maybe;
  report: string | null;
}
export interface Period {
  date: string;
  quarter: number;
  scope: string;
  sales?: number;
  op?: number;
  net?: number;
  equity?: Maybe;
}
export interface Detail extends Stock {
  quarters: Period[];
  years: Period[];
  region: string;
  listed: string;
  ceo: string;
  endMonth: string;
}
export interface IndexData {
  code: MarketName;
  date: string;
  price: number;
  status: string;
  diff: number;
  change: number;
  history: Point[];
}
export interface DataSet {
  date: string;
  today: string;
  indices: IndexData[];
  stocks: Stock[];
}
export const jobLabels = {
  prices: "종목 시세",
  indices: "시장 지수",
  listings: "기업 정보",
  financials: "분기·연간 재무",
  disclosures: "배당 공시 목록",
  months: "월별 배당 내역",
  upcoming: "예정 기준일",
  filings: "거래소 공시 원문 · 통합",
};
export type JobName = keyof typeof jobLabels;
export type Phase = "ready" | "running" | "failed" | "delayed" | "backoff" | "pending" | "discover";
export interface Job {
  phase: Phase;
  done: number;
  total: number;
  eta: Maybe;
  updated: Maybe;
  failed?: number;
  opendart?: number;
  kind?: number;
  fallback?: number;
  retryAt?: Maybe;
}
export interface Progress {
  opendart?: { message: string };
  time: number;
  revision?: string;
  heartbeat?: number | null;
  jobs: Record<JobName, Job>;
}
export const phaseNames = {
  ready: "완료",
  running: "수집 중",
  pending: "대기 중",
  backoff: "재시도 대기",
  failed: "재시도 예정",
  delayed: "응답 지연",
  discover: "목록 확인 중",
};
export const markets = { KOSPI: "코스피", KOSDAQ: "코스닥" };
export const dash = "–";
const two = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const comma = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 3 });
export function fmt(n?: Maybe) {
  return n == null ? dash : comma.format(n);
}
export function decimal(n?: Maybe) {
  return n == null ? dash : two.format(n);
}
export function won(n?: Maybe) {
  return n == null ? dash : fmt(n) + "원";
}
export function pct(n?: Maybe, signed = false) {
  return n == null ? dash : (n > 0 && signed ? "+" : "") + decimal(n) + "%";
}
export function color(n?: Maybe) {
  return n == null || !n ? "" : n > 0 ? "up" : "down";
}
export function dateFmt(iso?: string | null) {
  return iso?.replaceAll("-", ".") || dash;
}
export function monthDay(iso: string) {
  const [, m, d] = iso.split("-");
  return `${+m}월 ${+d}일`;
}
export function amountKR(n?: Maybe) {
  if (n == null) return dash;
  const billion = Math.round(Math.abs(n) / 1e8);
  const large = Math.floor(billion / 10000);
  return (
    (n < 0 ? "-" : "") +
    (large ? fmt(large) + "조" : "") +
    (billion % 10000 || !large ? (large ? " " : "") + fmt(billion % 10000) + "억" : "")
  );
}
export function timeText(time?: Maybe) {
  if (!time) return "대기 중";
  return new Date(time * 1000 + 9 * 3600e3)
    .toISOString()
    .slice(5, 16)
    .replace("-", ".")
    .replace("T", " ");
}
export function remaining(sec?: Maybe) {
  if (sec == null) return "시간 계산 중";
  if (sec < 60) return "1분 이내";
  let min = Math.ceil(sec / 60),
    hr = Math.floor(min / 60);
  return ((hr ? hr + "시간 " : "") + (min % 60 ? (min % 60) + "분" : "")).trim();
}
export type Note = { opinion?: string; memo?: string; flag?: string; saved?: string };
export type Notes = Record<string, Note>;
export const ranges = {
  price: ["현재가", "원"],
  cap: ["시가총액", "억원"],
  change: ["등락률", "%"],
  yield: ["배당수익률", "%"],
  dps: ["주당배당금", "원"],
  per: ["PER", "배"],
  pbr: ["PBR", "배"],
  roe: ["ROE", "%"],
  op: ["영업이익", "억원"],
  net: ["당기순이익", "억원"],
  yoy: ["순이익 증감률", "%"],
  annualRatio: ["전년 연간 대비 누적 순이익", "%"],
} as const;
export type RangeKey = keyof typeof ranges;
export const numericKeys = Object.keys(ranges) as RangeKey[];
export type Bound = [string, string];
export interface Filters {
  market: "" | MarketName;
  industry: string;
  dateFrom: string;
  dateTo: string;
  type: string;
  dividends: string;
  trading: string;
  opinion: string;
  ranges: Partial<Record<RangeKey, Bound>>;
}
export const blank: Filters = {
  market: "",
  industry: "",
  dateFrom: "",
  dateTo: "",
  type: "",
  dividends: "",
  trading: "",
  opinion: "",
  ranges: {},
};
export type SortKey = RangeKey | "date" | "name" | "annual" | "volume" | "report";
export type Sort = { key: SortKey; asc: boolean };
export const defaultSort: Sort = { key: "cap", asc: false };
export const initialChars = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
function initials(text: string) {
  return [...text]
    .map((c) => {
      const p = c.charCodeAt(0) - 44032;
      return p < 0 || p > 11171 ? c : initialChars[Math.floor(p / 588)];
    })
    .join("");
}
const normalize = (s: string) => s.toLowerCase().replace(/[\s·,+.()-]/g, "");
export type SearchStock = Stock & { search: string };
export function searchable(stock: Stock, note?: Note): SearchStock {
  const names = normalize([stock.name, stock.corp].join("|"));
  return {
    ...stock,
    search: [
      names,
      initials(names),
      normalize(
        [
          stock.code,
          stock.market,
          markets[stock.market],
          stock.industry,
          stock.products,
          stock.halted ? "거래정지" : "거래중",
          note?.flag,
          note?.memo,
          note?.opinion,
        ].join("|"),
      ),
    ].join("|"),
  };
}
export function latest(s: Stock, filters: Filters, today?: string) {
  const matchesEvent = (d: Dividend) => {
    if (
      (filters.dateFrom || filters.dateTo) &&
      (!d.date || d.date < filters.dateFrom || (!!filters.dateTo && d.date > filters.dateTo))
    )
      return false;
    if (filters.dividends === "금액 공시" && d.amount == null) return false;
    if (filters.dividends === "금액 미정" && d.amount != null) return false;
    if (filters.dividends === "현금배당" && !["현금배당", "금전배당"].includes(d.method || ""))
      return false;
    if (
      ["분기배당", "중간배당", "결산배당"].includes(filters.dividends) &&
      d.category !== filters.dividends
    )
      return false;
    return true;
  };
  // Server events are newest first. In a future interval show the next milestone.
  return today && filters.dateFrom >= today
    ? s.events.findLast(matchesEvent)
    : s.events.find(matchesEvent);
}
export function rangeLabel([min, max]: Bound, suffix: string) {
  return min && max
    ? fmt(+min) + "~" + fmt(+max) + suffix
    : min
      ? fmt(+min) + suffix + " 이상"
      : max
        ? fmt(+max) + suffix + " 이하"
        : "";
}
export function changeBounds(f: Filters, key: RangeKey, pair: Bound) {
  const ranges = { ...f.ranges };
  if (pair[0] || pair[1]) ranges[key] = pair;
  else delete ranges[key];
  return { ...f, ranges };
}
export const chips = {
  type: ["보통주", "우선주"],
  dividends: ["금액 공시", "금액 미정", "현금배당", "분기배당", "중간배당", "결산배당"],
  trading: ["거래 중", "거래정지"],
  opinion: ["상", "중", "하", "미설정"],
} as const;
export function applied(f: Filters) {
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
export function isActive(f: Filters) {
  return !!(
    f.industry ||
    f.dateFrom ||
    f.dateTo ||
    f.dividends ||
    f.trading ||
    f.type ||
    f.opinion ||
    Object.values(f.ranges).some((r) => r?.some(Boolean))
  );
}
export function invalidRange(f: Filters) {
  return (
    (f.dateFrom && f.dateTo && f.dateFrom > f.dateTo) ||
    Object.values(f.ranges).some(([a, b]) => a && b && +a > +b)
  );
}
export type Row = { s: SearchStock; dividend?: Dividend; date: string | null; dps: Maybe };
function metric(row: Row, k: SortKey) {
  if (k === "date" || k === "dps") return row[k];
  return row.s[k];
}
export function matches(
  stocks: SearchStock[],
  term: string,
  filters: Filters,
  notes: Notes,
  today?: string,
) {
  const tokens = term.split(/\s+/).map(normalize).filter(Boolean);
  const entries = Object.entries(filters.ranges) as [RangeKey, Bound][];
  const rows: Row[] = [];
  for (const s of stocks) {
    if (
      (filters.market && filters.market !== s.market) ||
      (filters.industry && filters.industry !== s.industry)
    )
      continue;
    if (filters.type && (filters.type === "보통주") !== (s.code === s.primary)) continue;
    if (filters.trading && (filters.trading === "거래정지") !== s.halted) continue;
    if (filters.opinion && filters.opinion !== (notes[s.code]?.opinion || "미설정")) continue;
    if (tokens.some((x) => !s.search.includes(x))) continue;
    const dividend = latest(s, filters, today);
    if ((filters.dividends || filters.dateFrom || filters.dateTo) && !dividend) continue;
    const row = { s, dividend, dps: dividend?.amount ?? null, date: dividend?.date ?? null };
    if (
      !entries.every(([k, [lo, hi]]) => {
        if (!lo && !hi) return true;
        const value = metric(row, k);
        const unit = ranges[k][1] === "억원" ? 1e8 : 1;
        return typeof value === "number" && (!lo || value >= +lo * unit) && (!hi || value <= +hi * unit);
      })
    )
      continue;
    rows.push(row);
  }
  return rows;
}
const collator = new Intl.Collator("ko", { numeric: true });
export function sorted(rows: Row[], order: Sort) {
  return [...rows].sort((a, b) => {
    const x = metric(a, order.key),
      y = metric(b, order.key);
    if (x == null || y == null) return (x == null ? 1 : 0) - (y == null ? 1 : 0);
    return (
      (order.asc ? 1 : -1) *
      (typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y)))
    );
  });
}
export function pctProgress(j: Job) {
  return j.total
    ? Math.min(100, Math.floor((j.done * 1000) / j.total) / 10)
    : j.phase === "ready"
      ? 100
      : 0;
}
export function addDays(day: string, n: number) {
  return new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
}
export function countdown(day: string, today: string) {
  const days = Math.round((Date.parse(day) - Date.parse(today)) / 86400000);
  return days === 0 ? "오늘" : days > 0 ? "D-" + days : "";
}
export function monthOf(day: string, n = 0) {
  const d = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}
export function reportLink(id: string) {
  if (id.startsWith("month-")) return "https://stock.moneydog.co.kr/calendar/" + id.slice(6);
  if (id.startsWith("dart-")) return "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=" + id.slice(5);
  return "https://kind.krx.co.kr/common/disclsviewer.do?method=search&acptno=" + encodeURIComponent(id);
}
export type ChangeSet = { partial: true; stocks: Stock[]; indices?: IndexData[] };
export function csvCell(value: unknown): string {
  if (value == null) return "";
  const text = String(value).replaceAll('"', '""');
  // Spreadsheet apps may trim whitespace and normalize full-width operators.
  const asText =
    typeof value === "string" &&
    (/^[\t\r\n]/.test(text) || /^[=+@-]/.test(text.normalize("NFKC").trimStart()));
  return '"' + (asText ? "'" : "") + text + '"';
}

export function mergeMarket(before: DataSet | undefined, incoming: DataSet | ChangeSet): DataSet {
  if (!("partial" in incoming)) return incoming;
  if (!before) throw new Error("Cannot merge without initial stock list");
  if (!incoming.stocks.length && !incoming.indices) return before;
  const changes = new Map(incoming.stocks.map((s) => [s.code, s]));
  return {
    ...before,
    indices: incoming.indices ?? before.indices,
    stocks: changes.size ? before.stocks.map((s) => changes.get(s.code) ?? s) : before.stocks,
  };
}
