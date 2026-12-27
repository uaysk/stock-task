import { memo, useState, useEffect } from "react";
import { ArrowUp, ArrowDown, ChevronsUpDown, SearchX, Heart } from "lucide-react";
import { Table, TableRow, TableHead, TableCell, TableHeader, TableBody } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Company, Follow, MiniChart } from "./Common";
import {
  amountKR,
  color,
  countdown,
  dateFmt,
  decimal,
  fmt,
  pct,
  won,
  type Sort,
  type SortKey,
  type Row,
} from "./lib/domain";
export interface Actions {
  open: (code: string) => void;
  follow: (code: string) => void;
  fav: string[];
}
interface Props extends Actions {
  pageKey: string;
  rows: Row[];
  sort: Sort;
  setSort: (s: Sort) => void;
  view: string;
  reset: () => void;
  isEmptyWatch: boolean;
  today: string;
}
type RowProps = Row & Pick<Props, "open" | "follow" | "today"> & { saved: boolean; financial: boolean };
const StockRow = memo(function StockRow({
  s,
  date,
  dps,
  dividend,
  saved,
  follow,
  open,
  financial,
  today,
}: RowProps) {
  return (
    <TableRow className="stock-row" onClick={() => open(s.code)}>
      <TableCell className="heart-col">
        <Follow s={s} on={follow} fav={saved} />
      </TableCell>
      <TableCell className="company-col">
        <button
          onClick={(e) => {
            e.stopPropagation();
            open(s.code);
          }}
          aria-label={s.name + " 상세 보기"}
        >
          <Company s={s} />
        </button>
      </TableCell>
      <TableCell className="price-col">
        {won(s.price)}
        <span className={"mobile-change " + color(s.change)}>{pct(s.change, true)}</span>
      </TableCell>
      <TableCell className={"change-col " + color(s.change)}>{pct(s.change, true)}</TableCell>
      {financial ? (
        <>
          <TableCell className="size-col">{amountKR(s.op)}</TableCell>
          <TableCell className="size-col">{amountKR(s.net)}</TableCell>
          <TableCell>{decimal(s.per)}</TableCell>
          <TableCell>{decimal(s.pbr)}</TableCell>
          <TableCell>{pct(s.roe)}</TableCell>
        </>
      ) : (
        <>
          <TableCell className="spark-col">
            <MiniChart code={s.code} />
          </TableCell>
          <TableCell className="cap-col">{amountKR(s.cap)}</TableCell>
          <TableCell className={"date-col " + (date && date >= today ? "soon" : "")}>
            {dateFmt(date)}
            {date && date >= today && <span className="row-dday">{countdown(date, today)}</span>}
          </TableCell>
          <TableCell className="amount-col">
            {dividend && dps == null ? <span className="pending">미정</span> : won(dps)}
            <span className={"mobile-date " + (date && date >= today ? "soon" : "")}>
              {dateFmt(date)}
            </span>
          </TableCell>
          <TableCell className={s.yield ? "yield-col yield-text" : "yield-col"}>
            {pct(s.yield)}
          </TableCell>
        </>
      )}
    </TableRow>
  );
});
export const TableView = memo(function TableView({
  pageKey,
  rows,
  sort,
  setSort,
  view,
  open,
  follow,
  fav,
  reset,
  isEmptyWatch,
  today,
}: Props) {
  const [limit, setLimit] = useState(30);
  useEffect(() => setLimit(30), [pageKey]);
  function header(key: SortKey, title: string, cn = "") {
    const active = sort.key === key;
    const Icon = active ? (sort.asc ? ArrowUp : ArrowDown) : ChevronsUpDown;
    return (
      <TableHead className={cn} aria-sort={active ? (sort.asc ? "ascending" : "descending") : "none"}>
        <button
          className={active ? "sorted" : ""}
          onClick={() => setSort({ key, asc: active ? !sort.asc : key === "name" })}
        >
          {title}
          <Icon size={14} />
        </button>
        {key === "dps" && (
          <button
            className={"mobile-date mobile-header " + (sort.key === "date" ? "sorted" : "")}
            onClick={() => setSort({ key: "date", asc: sort.key === "date" ? !sort.asc : false })}
          >
            배당기준일
            {sort.key === "date" ? (
              sort.asc ? (
                <ArrowUp size={12} />
              ) : (
                <ArrowDown size={12} />
              )
            ) : (
              <ChevronsUpDown size={12} />
            )}
          </button>
        )}
      </TableHead>
    );
  }
  const financial = view === "financial";
  return (
    <section className="table-wrap">
      <Table className="stock-table" aria-label="종목 목록">
        <TableHeader>
          <TableRow>
            <TableHead className="heart-col">
              <span className="sr-only">관심</span>
            </TableHead>
            {header("name", "종목명", "company-col")}
            {header("price", "현재가", "price-col")}
            {header("change", "등락률", "change-col")}
            {financial ? (
              <>
                {header("op", "영업이익", "size-col")}
                {header("net", "당기순이익", "size-col")}
                {header("per", "PER")}
                {header("pbr", "PBR")}
                {header("roe", "ROE")}
              </>
            ) : (
              <>
                <TableHead className="spark-col">최근 30거래일</TableHead>
                {header("cap", "시가총액", "cap-col")}
                {header("date", "배당기준일", "date-col")}
                {header("dps", "주당배당금", "amount-col")}
                {header("yield", "배당수익률", "yield-col")}
              </>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, limit).map(({ s, date, dps, dividend }) => (
            <StockRow
              key={s.code}
              s={s}
              date={date}
              dps={dps}
              dividend={dividend}
              saved={fav.includes(s.code)}
              follow={follow}
              open={open}
              financial={financial}
              today={today}
            />
          ))}
        </TableBody>
      </Table>
      {!rows.length && (
        <div className="empty-state">
          {isEmptyWatch ? <Heart /> : <SearchX />}
          <strong>{isEmptyWatch ? "관심 종목을 추가해 보세요" : "조건에 맞는 종목이 없어요"}</strong>
          <p>{isEmptyWatch ? "종목 옆 하트를 누르면 여기에 모여요." : "검색어나 필터를 바꿔 보세요."}</p>
          <Button variant="secondary" onClick={reset}>
            {isEmptyWatch ? "종목 탐색하기" : "검색 조건 초기화"}
          </Button>
        </div>
      )}
      {rows.length > limit && (
        <Button className="more" variant="secondary" onClick={() => setLimit((n) => n + 30)}>
          더 보기{" "}
          <span>
            {fmt(limit)} / {fmt(rows.length)}
          </span>
        </Button>
      )}
    </section>
  );
});
