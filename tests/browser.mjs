import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const url = process.env.TEST_URL || "http://127.0.0.1:8381/";
const screenshots = process.env.ARTIFACTS;
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 950 },
  locale: "ko-KR",
  timezoneId: "Asia/Seoul",
  reducedMotion: "reduce",
});
page.setDefaultTimeout(12000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (res) => {
  if (res.status() >= 400 && res.url().includes("/api/") && !res.url().endsWith("/chart"))
    errors.push(res.url() + " " + res.status());
});
const btn = (name, scope = page) => scope.getByRole("button", { name, exact: true });
const tab = (name) => page.getByRole("tab", { name, exact: true });
const search = page.getByLabel("종목 검색", { exact: true });
const rows = page.locator(".stock-row");
async function shot(name) {
  if (screenshots) {
    await fs.mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: screenshots + "/" + name + ".png" });
  }
}
async function verifyViewport() {
  const bad = await page.evaluate(() => {
    const headers = [...document.querySelectorAll(".stock-table th")].filter(
      (x) => x.clientWidth && x.scrollWidth > x.clientWidth + 2,
    );
    return [document.body.scrollWidth - innerWidth, ...headers.map((h) => h.textContent)];
  });
  assert.deepEqual(bad, [0], "overflow at " + page.viewportSize().width + ": " + bad.join(","));
}
try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await rows.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await rows.count(), 30);
  await page.locator(".line-mini").first().waitFor({ timeout: 25000 });
  await shot("desktop");
  console.log("API and chart displayed", url);
  await btn("데이터 수집 현황").click();
  await page.locator(".status-dialog .job").last().waitFor();
  assert.match(await page.locator(".status-dialog").innerText(), /거래소 공시 원문/);
  await shot("jobs");
  await btn("닫기").click();
  await page.locator(".market-card").first().click();
  await page.locator(".app-dialog .line-full").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  assert.equal(await search.evaluate((e) => e === document.activeElement), true);
  await search.fill("ㅅㅅㅈㅈ 005930");
  await btn("삼성전자 상세 보기").waitFor();
  assert.equal(await rows.count(), 1);
  await btn("삼성전자 관심 등록").click();
  await btn("삼성전자 상세 보기").click();
  await page.locator(".div-row").first().waitFor();
  assert.match(await page.locator(".div-row").first().innerText(), /20\d\d\.\d\d\.\d\d/);
  assert.match(await page.locator(".div-row").first().getAttribute("href"), /^https:\/\//);
  await shot("dividends");
  await tab("재무").click();
  await page.locator(".financial-table tbody tr").first().waitFor();
  assert.ok((await page.locator(".financial-table tbody tr").count()) >= 8);
  await shot("finance");
  await btn("연간").click();
  assert.ok((await page.locator(".financial-table tbody tr").count()) >= 4);
  await tab("기업 정보").click();
  await page.locator(".detail-panel .line-full").waitFor();
  await tab("내 메모").click();
  await btn("상").click();
  await page.getByLabel("투자 메모").fill("브라우저에서만 저장되는 검증메모928");
  await btn("저장").click();
  await btn("저장했어요").waitFor();
  await btn("상세 닫기").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await btn("관심 종목").click();
  await btn("삼성전자 상세 보기").waitFor();
  assert.equal(await rows.count(), 1);
  await search.fill("검증메모928");
  assert.equal(await rows.count(), 1);
  console.log("Company, 5-year financials, notes and favorites passed");
  await btn("종목 탐색").click();
  await btn("코스닥").click();
  assert.ok((await rows.first().innerText()).includes("KOSDAQ"));
  await btn("필터 초기화").click();
  await btn("업종").click();
  await page.getByLabel("업종 검색").fill("반도체");
  await page.locator(".sectors button").first().click();
  await rows.first().waitFor();
  await btn("필터 초기화").click();
  await page.locator(".quick-controls button").nth(1).click();
  await btn("3% 이상").click();
  await btn("적용하기").click();
  await rows.first().waitFor();
  assert.ok(parseFloat(await rows.first().locator(".yield-col").innerText()) >= 3);
  await btn("필터 초기화").click();
  await page.locator(".quick-controls button").last().click();
  await btn("최근 1년").click();
  await btn("적용하기").click();
  await btn("상세 필터").click();
  const modal = page.locator(".advanced-panel");
  await btn("보통주", modal).click();
  await btn("금액 공시", modal).click();
  await modal.getByLabel("주당배당금 최소").fill("1000");
  await modal.getByLabel("주당배당금 최대").fill("50");
  assert.equal(await btn("조건 적용", modal).isDisabled(), true);
  await modal.getByLabel("주당배당금 최대").fill("");
  await modal.getByLabel("시가총액 최소").fill("1000");
  await shot("filters");
  await modal.getByRole("button", { name: /개 종목 보기/ }).click();
  await rows.first().waitFor();
  assert.ok((await page.locator(".applied button").count()) >= 4);
  await page.locator("th.amount-col button").first().click();
  const dps = await rows
    .locator("td.amount-col")
    .evaluateAll((cells) => cells.map((e) => parseFloat(e.innerText.replaceAll(",", ""))));
  assert.ok(dps.every((n, i) => n >= 1000 && (!i || n <= dps[i - 1])));
  const saved = page.waitForEvent("download");
  await btn("검색 결과 다운로드").click();
  const csv = await fs.readFile(await (await saved).path(), "utf8");
  assert.match(csv, /배당기준일/);
  assert.doesNotMatch(csv, /검증메모/);
  assert.equal(
    csv.split("\r\n").length - 1,
    Number((await page.locator(".count").innerText()).replaceAll(",", "")),
  );
  await btn("필터 초기화").click();
  await tab("재무 정보").click();
  await page.locator("th.size-col").first().waitFor();
  await tab("배당 정보").click();
  await btn("배당 캘린더").click();
  await page.locator(".grid-days button").first().waitFor();
  await shot("calendar");
  if (await page.locator(".cal-event").count()) {
    await page
      .locator(".grid-days button")
      .filter({ has: page.locator("span") })
      .first()
      .click();
    await page.locator(".cal-event").first().click();
    await btn("상세 닫기").click();
  }
  await btn("지급 예정일").click();
  await btn("다음 달").click();
  await btn("이번 달").click();
  await btn("종목 탐색").click();
  console.log("Search, filters, sort, export and calendar passed");
  for (const width of [
    1540, 1440, 1280, 1181, 1130, 1024, 960, 920, 800, 761, 760, 590, 541, 540, 440, 390, 375, 360, 320,
  ]) {
    await page.setViewportSize({ width, height: 850 });
    await verifyViewport();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("mobile");
  await btn("상세 필터").click();
  await page.locator(".advanced-panel").waitFor();
  await shot("mobile-filters");
  await btn("필터 닫기").click();
  await rows.first().click();
  await page.locator(".detail-panel").waitFor();
  await shot("mobile-detail");
  await btn("상세 닫기").click();
  assert.deepEqual(errors, []);
  console.log("Responsive layout, mobile dialogs and runtime checks passed");
} catch (error) {
  await shot("failed");
  console.error(errors);
  throw error;
} finally {
  await browser.close();
}
