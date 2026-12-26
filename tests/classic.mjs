import { chromium } from "playwright";
import assert from "node:assert/strict";
const local = !process.env.TEST_URL;
const browser = await chromium.launch({
  args: local ? ["--host-resolver-rules=MAP task-hj2.uaysk.com 127.0.0.1"] : [],
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 850 },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 160));
  });
  page.setDefaultTimeout(8000);
  await page.goto(process.env.TEST_URL || "http://task-hj2.uaysk.com:8381/");
  await page.waitForSelector(".card svg");
  console.log(await page.locator("#tabs").innerText());
  await page.fill("#searchInput", "005930");
  await page.waitForSelector('[data-click="toggleMode"][data-arg="005930"]');
  const data = await page.evaluate(async () => (await fetch("/api/stocks/005930")).json());
  const card = page.locator(".card").first();
  const text = await card.innerText();
  console.log(text.slice(0, 400));
  assert(text.includes(data.price.toLocaleString("ko-KR")));
  assert(text.includes(data.name));
  assert(text.includes(data.industry));
  assert(text.includes(data.events.find((e) => e.amount).amount.toLocaleString("ko-KR") + "원"));
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.ARTIFACTS) await page.screenshot({ path: process.env.ARTIFACTS + "/classic.png" });
  await card.locator(".prev").click();
  await page.waitForSelector("table.ft");
  assert(
    (await page.locator("table.ft").first().innerText()).includes(
      (Math.round(data.quarters.at(-1).net / 1e6) / 100).toLocaleString("ko-KR"),
    ),
  );
  await card.locator(".c-top").click();
  await page.click('[data-click=setOp][data-arg="상"]');
  await page.fill("#mInput", "개인 메모");
  await page.click("[data-click=addMemo]");
  await page.click("[data-click=saveEdit]");
  await page.reload();
  await page.locator('[data-click=setTab][data-arg="상"]').click();
  await page.waitForSelector(".card svg");
  assert((await card.innerText()).includes("개인 메모"));
  await page.click("[data-click=showDividendPopup]");
  await page.waitForSelector("#divOverlay.open");
  await page.click("[data-arg=divOverlay]");
  await page.click("[data-arg=settingsOverlay]");
  await page.waitForSelector("#progress:not(:empty)");
  assert.equal(await page.locator("#dartKey").count(), 1);
  assert((await page.innerText("#dartStatus")).includes("OpenDART"));
  await page.click("[data-arg=settingsOverlay][data-click=closeOv]");
  await page.setViewportSize({ width: 1400, height: 920 });
  await page.click('[data-click=setTab][data-arg="전체"]');
  await page.selectOption("#sortSelect", "div");
  await page.waitForSelector(".card svg");
  assert.equal(await page.locator(".card").count(), 100);
  assert.deepEqual(errors, []);
  console.log("classic passed");
} finally {
  await browser.close();
}
