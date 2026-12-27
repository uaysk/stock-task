import assert from "node:assert/strict";
import test from "node:test";
import {
  matches,
  csvCell,
  mergeMarket,
  searchable,
  sorted,
  blank,
  invalidRange,
  remaining,
  pctProgress,
  reportLink,
  monthOf,
  addDays,
} from "../src/lib/domain.ts";

test("CSV treats operator-prefixed text as text and keeps numeric values numeric", () => {
  for (const prefix of ["=", "  +", "\n", "\t", "＠", " -"]) {
    assert.equal(csvCell(prefix + "분류"), "\"'" + prefix + '분류"');
  }
  assert.equal(csvCell('기업, "가"'), '"기업, ""가"""');
  assert.equal(csvCell(-1.5), '"-1.5"');
  assert.equal(csvCell(null), "");
});

const note = { "001230": { opinion: "중", memo: "신규 검토" } };
const company = {
  code: "001230",
  primary: "001230",
  name: "예시전자",
  corp: "예시전자",
  market: "KOSPI",
  price: 23000,
  cap: 8000000000,
  change: -3.1,
  halted: false,
  net: 0,
  industry: "반도체",
  products: "메모리 부품",
  events: [
    { date: "2026-09-30", amount: null, id: "12", category: "기준일 공시" },
    { date: "2026-03-31", amount: 120, id: "13", method: "현금배당", category: "분기배당" },
  ],
};
const other = {
  ...company,
  name: "다른기업",
  corp: "다른기업",
  code: "0000A0",
  primary: "0000A0",
  market: "KOSDAQ",
  cap: null,
  change: 1,
  industry: "의약",
  products: "신약",
  events: [],
};
const stocks = [searchable(company, note["001230"]), searchable(other)];
test("future periods show the nearest event, historical periods show the latest", () => {
  const f = { ...blank, dateFrom: "2026-03-01", dateTo: "2026-12-31" };
  const find = (today) => matches(stocks, "001230", f, note, today)[0];
  assert.equal(find("2026-03-01").date, "2026-03-31");
  assert.equal(find("2027-01-01").date, "2026-09-30");
});
const match = (condition = {}, term = "") => matches(stocks, term, { ...blank, ...condition }, note);
test("names, initial consonants, alphanumeric codes, note and multiple terms", () => {
  for (const term of ["ㅇㅅㅈㅈ", "예시 전자", "코스피 001", "신규 검토", "반도체 메모리"])
    assert.equal(match({}, term)[0].s.code, company.code);
  assert.equal(match({}, "0000a")[0].s.code, other.code);
  assert.equal(match({}, "의약 신규").length, 0);
});
test("market, sector, opinion and ranges use consistent units and inclusive bounds", () => {
  assert.equal(
    match({
      market: "KOSPI",
      industry: "반도체",
      opinion: "중",
      ranges: { cap: ["80", "80"], change: ["-4", "-3.1"], net: ["0", "0"] },
    }).length,
    1,
  );
  assert.equal(match({ ranges: { cap: ["81", ""] } }).length, 0);
  assert.equal(match({ opinion: "미설정" })[0].s.code, other.code);
  assert.equal(invalidRange({ ...blank, ranges: { per: ["8", "3"] } }), true);
  assert.equal(invalidRange({ ...blank, dateFrom: "2027-01-01", dateTo: "2026-01-01" }), true);
});
test("date, type and amount refer to the same announcement, missing is never zero", () => {
  assert.equal(match()[0].dps, null);
  assert.equal(match({ dividends: "금액 공시" })[0].dps, 120);
  assert.equal(match({ dividends: "금액 미정" }).length, 1);
  assert.equal(match({ dateFrom: "2026-09-30", ranges: { dps: ["0", ""] } }).length, 0);
  assert.equal(match({ dateTo: "2026-03-31", ranges: { dps: ["120", "120"] } })[0].date, "2026-03-31");
  assert.equal(match({ dividends: "분기배당", dateFrom: "2026-04-01" }).length, 0);
});
test("all sort directions put missing values last, zero is preserved", () => {
  for (const asc of [true, false])
    assert.equal(sorted(match(), { key: "cap", asc }).at(-1).s.code, other.code);
  assert.equal(sorted(match(), { key: "change", asc: false })[0].s.code, other.code);
});
test("date boundaries, sources and partial progress", () => {
  assert.equal(monthOf("2026-12-31", 1), "2027-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.match(reportLink("dart-20260101000001"), /dart.fss.or.kr/);
  assert.match(reportLink("month-2026-01"), /moneydog/);
  assert.match(reportLink("20260101000001"), /kind.krx.co.kr/);
  assert.equal(pctProgress({ done: 9999, total: 10000 }), 99.9);
  assert.equal(remaining(null), "시간 계산 중");
  assert.equal(remaining(3600), "1시간");
});
test("a partial market update keeps ranking, unchanged names and independent index updates", () => {
  const original = { date: "2026-05-01", stocks, indices: [] };
  const next = mergeMarket(original, { partial: true, stocks: [{ ...company, price: 24500 }] });
  assert.equal(next.stocks[0].price, 24500);
  assert.equal(next.stocks[1], stocks[1]);
  assert.equal(stocks[0].price, 23000);
  const indexed = mergeMarket(next, { partial: true, stocks: [], indices: [{ code: "KOSDAQ" }] });
  assert.equal(indexed.stocks, next.stocks);
  assert.equal(mergeMarket(indexed, { partial: true, stocks: [] }), indexed);
  assert.equal(mergeMarket(indexed, original), original);
  assert.throws(() => mergeMarket(undefined, { partial: true, stocks: [] }));
});
