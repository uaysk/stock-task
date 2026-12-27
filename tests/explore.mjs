import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const base = process.env.TEST_URL || "http://127.0.0.1:8381/";
const classic = process.env.CLASSIC_URL || new URL("/classic", base).href;
const browser = await chromium.launch();
const page = await browser.newPage({
  locale: "ko-KR",
  timezoneId: "Asia/Seoul",
  viewport: { width: 1280, height: 900 },
  reducedMotion: "reduce",
});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(8000);
const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
const click = async (name) => button(name).click();
const ready = () => page.locator(".stock-row").first().waitFor();
async function shot(name) {
  if (!process.env.ARTIFACTS) return;
  await fs.mkdir(process.env.ARTIFACTS, { recursive: true });
  await page.waitForTimeout(380);
  await page.screenshot({ path: process.env.ARTIFACTS + "/" + name + ".png" });
}
async function fit() {
  for (const width of [1280, 1024, 840, 760, 540, 414, 375, 320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const spill = await page.evaluate(() =>
      [
        document.body,
        ...document.querySelectorAll(
          ".study-tools,.comparison-scroll,.compare-dialog,.screens-dialog,.payout,.cal-tools,.fast-filters",
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className + " " + el.scrollWidth),
    );
    assert.deepEqual(spill, [], "Overflow at " + width + " " + spill);
  }
}
try {
  await page.goto(base);
  await ready();
  const query = page.getByLabel("종목 검색", { exact: true });
  await click("코스피");
  await query.fill("ㅅㅅㅈㅈ 005930");
  await click("내 조건");
  await page.fill(".screen-form input", "전자 검색");
  await click("조건 저장");
  await button("전자 검색 불러오기").waitFor();
  await fit();
  await shot("saved");
  await page.reload();
  await ready();
  await click(/^내 조건/);
  await click("전자 검색 불러오기");
  assert.equal(await query.inputValue(), "ㅅㅅㅈㅈ 005930");
  assert.equal(await button("코스피").getAttribute("aria-pressed"), "true");
  await click("삼성전자 관심 등록");
  await click("삼성전자 상세 보기");
  await page.locator(".payout summary").click();
  await page.getByLabel("계산할 주식 수").fill("100");
  const annual = await page.evaluate(
    async () => (await (await fetch("/api/stocks/005930")).json()).annual,
  );
  assert(annual > 0);
  assert(
    (await page.locator(".payout output").innerText()).includes((annual * 100).toLocaleString("ko-KR")),
  );
  await fit();
  await shot("payout");
  await click("삼성전자 종목 비교");
  await page.fill("#compare-query", "000660");
  await click("SK하이닉스 비교 추가");
  await page.waitForSelector(".comparison");
  await shot("compare-two");
  await click("추가 선택");
  await page.fill("#compare-query", "005935");
  await click("삼성전자우 비교 추가");
  await page.waitForSelector(".comparison");
  assert.equal(await page.locator(".yield-bars td").count(), 3);
  await fit();
  await shot("compare-small");
  await page.setViewportSize({ width: 1200, height: 960 });
  await shot("compare");
  await click("비교 닫기");
  await page.reload();
  await ready();
  await click(/^종목 비교/);
  assert.equal(await page.locator(".comparison thead th").count(), 4);
  await click("SK하이닉스 비교 제외");
  await click("비교 닫기");
  await click("30일 내 기준일");
  assert.equal(await button("30일 내 기준일").getAttribute("aria-pressed"), "true");
  const days = await page.locator(".row-dday").allTextContents();
  assert(days.every((d) => d === "오늘" || (/^D-\d+$/.test(d) && +d.slice(2) < 30)));
  await click("배당 캘린더");
  await click("관심 종목만");
  await fit();
  await shot("watch-calendar");
  for (const name of await page.locator(".cal-event .name-text").allTextContents())
    assert.equal(name, "삼성전자");
  await click("관심 종목만");
  if (await page.locator(".next-cal").count()) {
    await page.locator(".next-cal").click();
    await page.waitForSelector('.grid-days button[aria-pressed="true"]');
    await page.waitForSelector(".cal-event");
  }
  await shot("next-calendar");
  await page.goto(classic);
  await page.waitForSelector(".card svg");
  await page.fill("#searchInput", "ㅅㅅㅈㅈ 코스피 005930");
  assert.equal(await page.locator(".card").count(), 1);
  await page.waitForSelector(".card svg");
  assert.match(await page.innerText("#matchCount"), /1개 기업/);
  await shot("classic-search");
  await click("초기화");
  await click("30일 내 기준일");
  await click("배당수익률 3% 이상");
  assert.equal(await page.locator("#sortSelect").inputValue(), "date");
  assert(
    await page.evaluate(() =>
      getList().l.every((c) => c.summary?.annDiv >= 3 && schedule(c).some((e) => e.diff < 30 && !e.est)),
    ),
  );
  await fit();
  await shot("classic-date");
  await click("초기화");
  assert.equal(await page.locator(".card").count(), 100);
  assert.deepEqual(errors, []);
  console.log("Saved screens, calculator, comparison, calendar and classic filters passed.");
} catch (e) {
  await shot("failed");
  console.error(errors);
  throw e;
} finally {
  await browser.close();
}
