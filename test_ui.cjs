const { chromium } = require("./runtime/node_modules/playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const server = require("node:child_process").spawn(
    "python",
    ["app.py", "--server", "--test"],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  process.on("exit", () => server.kill());
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(Error("Server exited")));
  });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (err) => {
      errors.push(err);
      console.error(err);
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.error(m.text());
    });
    const click = (id) => page.click("#" + id);
    const state = (s) => page.waitForSelector("#state." + s);
    await page.goto("http://127.0.0.1:8766");
    await page.waitForFunction(
      () => document.querySelector("#state").textContent !== "Connecting",
    );
    if (await page.isEnabled("#stop")) {
      await click("stop");
      await state("cancelled");
    }
    await click("model");
    await page.fill("#path", require("path").resolve("models/qwen.gguf"));
    await click("load");
    await state("ready");
    await click("debug");
    await page.check("#first");
    await page.fill("#limit", "16");
    await click("run");
    await state("paused");
    const heat = () => page.getAttribute(".heat span", "title");
    const first = await heat();
    await click("layer");
    await page.waitForSelector('.selected[data-id="3"]');
    assert.notEqual(await heat(), first);
    await click("token");
    await page.waitForSelector(".cand");
    assert.equal(await page.textContent("#output"), " Paris");
    await click("run");
    await state("completed");
    await page.click('[data-id="2"].row');
    assert.equal(await heat(), first);
    await page.click('[data-id="8"].row');
    await page.screenshot({ path: "runtime/scope.png" });
    await page.click("#generated .chip");
    await page.screenshot({ path: "runtime/token.png" });
    const done = page.waitForEvent("download");
    await click("save");
    const file = await (await done).path();
    await page.setInputFiles("#other", file);
    await page.waitForSelector("#comparison[open]");
    assert.match(await page.textContent("#diff"), /All recorded outputs match/);
    await click("dismiss");
    await page.fill("#prompt", "Unsaved draft");
    await page.setInputFiles("#file", {
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"version":1}'),
    });
    await page.waitForSelector("#error:visible");
    assert.equal(await page.inputValue("#prompt"), "Unsaved draft");
    await click("error");
    await page.setInputFiles("#file", file);
    await state("offline");
    assert.ok(await page.isDisabled("#run"));
    assert.equal(await page.inputValue("#prompt"), "The capital of France is");
    await click("open");
    await state("completed");
    assert.equal(await page.inputValue("#prompt"), "Unsaved draft");
    await page.route("**/state?*", (route) =>
      route.fulfill({ status: 503, body: "down" }),
    );
    await page.waitForSelector("#state:text-is('Disconnected')");
    assert.ok(await page.isDisabled("#run"));
    await page.unroute("**/state?*");
    await state("completed");
    assert.equal(await page.inputValue("#prompt"), "Unsaved draft");
    await click("restart");
    await state("paused");
    await click("stop");
    await state("cancelled");
    await click("profile");
    await page.fill("#limit", "128");
    await click("run");
    await state("running");
    await click("pause");
    await state("paused");
    assert.ok(await page.isDisabled("#layer"));
    await click("stop");
    await state("cancelled");
    await click("model");
    await page.fill("#path", "missing.gguf");
    await click("load");
    await state("failed");
    assert.ok(await page.isEnabled("#run"));
    await click("error");
    await page.fill("#limit", "1");
    await click("run");
    await state("completed");
    assert.equal(await page.textContent("#output"), " Paris");
    await click("model");
    await click("unload");
    await state("idle");
    await page.screenshot({ path: "runtime/empty.png" });
    assert.deepEqual(errors, []);
    console.log("Edge UI passed");
  } finally {
    server.kill();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
