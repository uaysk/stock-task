import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const server = spawn(".venv/bin/python", ["tests/rotation_server.py"], {
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.test 127.0.0.1"] });
try {
  const port = (await lines.next()).value;
  for (const [host, old, next] of [
    ["task-hj.test", "A", "B"],
    ["task-hj2.test", "B", "C"],
  ]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://" + host + ":" + port + "/");
    const classic = host.startsWith("task-hj2");
    const shortcut = page.getByRole("button", { name: "API 키", exact: true });
    const dialog = page.getByRole("dialog", { name: "OpenDART API 키 변경", exact: true });
    if (classic) {
      await page.click("[data-click=openOv][data-arg=settingsOverlay]");
      assert.equal(await page.locator("#legacyImport").isVisible(), false);
    } else await page.getByRole("button", { name: "데이터 수집 현황", exact: true }).click();
    await page.getByRole("button", { name: "OpenDART API 키 변경", exact: true }).click();
    await dialog.waitFor();
    await page.fill("#currentDartKey", old.repeat(40));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    if (classic) await page.click("[data-click=closeOv][data-arg=settingsOverlay]");
    else await page.getByRole("button", { name: "닫기", exact: true }).click();
    await shortcut.click();
    await dialog.waitFor();
    assert.equal(await page.inputValue("#currentDartKey"), "");
    assert.equal(await dialog.locator('input[type="password"]').count(), 2);
    await page.fill("#currentDartKey", old.repeat(40));
    await page.fill("#dartKey", "short");
    assert.equal(await dialog.locator("form").evaluate((form) => form.checkValidity()), false);
    await page.fill("#dartKey", old.repeat(40));
    await page.getByRole("button", { name: "확인 후 교체" }).click();
    await page.locator("#dartResult").filter({ hasText: "현재 키와 같아요" }).waitFor();
    await page.fill("#currentDartKey", old.repeat(40));
    await page.fill("#dartKey", next.repeat(40));
    await page.getByRole("button", { name: "확인 후 교체" }).click();
    await page.locator("#dartResult").filter({ hasText: "적용했어요" }).waitFor();
    const msg = await page.innerText("#dartResult");
    console.log(host, msg);
    assert(msg.includes("적용했어요"));
    assert.equal(await page.inputValue("#currentDartKey"), "");
    assert.equal(await page.inputValue("#dartKey"), "");
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.equal(
      await page.evaluate(() =>
        /([ABC])\1{39}/.test(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)),
      ),
      false,
    );
    assert.deepEqual(errors, []);
    if (process.env.ARTIFACTS)
      await page.screenshot({ path: process.env.ARTIFACTS + "/" + host + ".png" });
    await page.waitForTimeout(2100);
    await page.close();
  }
} finally {
  server.stdin.end("\n");
  await browser.close();
}
