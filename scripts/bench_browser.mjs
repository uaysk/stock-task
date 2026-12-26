// Measure the local build. Browser cache is deliberately cold for each page.
import { chromium } from "playwright";
const server = process.env.TEST_URL || "http://127.0.0.1:8381/";
const browser = await chromium.launch();
const runs = [];
try {
  for (let i = 0; i < 4; i++) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 950 },
      locale: "ko-KR",
      timezoneId: "Asia/Seoul",
    });
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector(".stock-row")) {
          window.stocksAt = Math.round(performance.now());
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto(server, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".stock-row");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const data = await page.evaluate(() => {
      const entries = performance
        .getEntriesByType("resource")
        .filter((r) => new URL(r.name).origin === location.origin);
      const groups = {};
      for (const item of entries) {
        const key = item.name.split("/").pop().split("?")[0].split(".").pop();
        if (key === "chart") continue;
        const group = (groups[key] ??= { bytes: 0, requests: 0 });
        group.bytes += item.encodedBodySize;
        group.requests++;
      }
      return {
        firstRows: window.stocksAt,
        fontsReady: Math.round(performance.now()),
        assets: groups,
        bytes: Object.values(groups).reduce((a, g) => a + g.bytes, 0),
      };
    });
    const ui = await page.evaluate(async () => {
      const input = document.querySelector('input[aria-label="종목 검색"]');
      const times = [];
      for (const term of ["00", "005930", "ㅅㅅㅈㅈ", "반도체", "코스닥", "", "005930"]) {
        const start = performance.now();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, term);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        times.push(Math.round(performance.now() - start));
      }
      return times;
    });
    runs.push({ ...data, searchFrames: ui });
    await page.close();
  }
  console.log(JSON.stringify(runs, null, 2));
} finally {
  await browser.close();
}
