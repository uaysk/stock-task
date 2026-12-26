import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";

const child = spawn(process.env.PYTHON || ".venv/bin/python", ["tests/live_server.py"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const out = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const browser = await chromium.launch();
try {
  const { url, day, code, amount } = JSON.parse((await out.next()).value);
  const page = await browser.newPage({
    viewport: { width: 390, height: 845 },
    reducedMotion: "reduce",
  });
  const changes = [];
  await page.route("https://**/*", (r) => r.abort());
  await page.route("**/api/stocks/*/chart", (r) => r.abort());
  page.on("response", (r) => {
    if (r.url().includes("/api/market")) changes.push(r);
  });
  await page.goto(url);
  const search = page.getByLabel("종목 검색");
  await search.fill(code);
  const row = page.locator("tr.stock-row");
  await row.first().waitFor();
  assert.equal(await row.count(), 1);
  const expected = day.replaceAll("-", ".");
  const before = await row.locator(".mobile-date").innerText();
  assert.notEqual(before, expected);
  await row.locator("button.follow").click();
  await row.locator(".company-col button").click();
  await page.locator(".detail-panel").waitFor();
  const start = Date.now();
  child.stdin.write("restore\n");
  assert.equal((await out.next()).value, "restored");
  await page.waitForFunction(
    (day) => document.querySelector(".div-row span")?.innerText.includes(day),
    expected,
    { timeout: 18000 },
  );
  const after = await row.locator(".mobile-date").innerText();
  assert.equal(after, expected);
  assert.equal(await search.inputValue(), code);
  assert.equal(await row.locator("button.follow").getAttribute("aria-pressed"), "true");
  assert.equal(changes.length, 2);
  assert.match(changes.at(-1).url(), /since=/);
  const update = await changes.at(-1).json();
  assert.ok(update.partial);
  assert.ok(update.stocks.length < 8);
  assert.equal(update.stocks.find((s) => s.code === code).events[0].amount, amount);
  console.log("Automatic update preserved search, favorite and detail panel.", {
    code,
    before,
    after,
    ms: Date.now() - start,
    changed: update.stocks.length,
  });
} finally {
  child.stdin.end("\n");
  await browser.close();
  if (child.exitCode === null) await once(child, "exit");
}
