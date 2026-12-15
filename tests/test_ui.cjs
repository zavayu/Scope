const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const server = require("node:child_process").spawn(
    "dist/scope.exe",
    ["--server", "--test"],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  process.on("exit", () => server.kill());
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(Error("Server exited")));
  });
  let browser;
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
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
    await page.goto("http://127.0.0.1:8771");
    await state("idle");
    const alpha = await page.locator(".brand img").evaluate(async (img) => {
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, 32, 32);
      return [[16, 16], [16, 0], [16, 11], [16, 20], [16, 31]].map(
        ([x, y]) => ctx.getImageData(x, y, 1, 1).data[3],
      );
    });
    assert.deepEqual(alpha, [255, 0, 0, 0, 0]);
    const favicon = await page.request.get("http://127.0.0.1:8771/favicon.ico");
    assert.equal(favicon.headers()["content-type"], "image/x-icon");
    assert.deepEqual(await favicon.body(), require("node:fs").readFileSync("assets/favicon.ico"));
    const tab = (name) => page.click('[data-page="' + name + '"]');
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
    await page.setViewportSize({ width: 1080, height: 720 });
    assert.ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth &&
      document.querySelector("#model").clientWidth >= 90
    ));
    await page.setViewportSize({ width: 1440, height: 900 });
    const heat = () => page.getAttribute(".heat span", "title");
    const first = await heat();
    await click("pinLayer");
    await page.waitForSelector("#watchList [data-jump]");
    await page.click("#watchList [data-watch]");
    await page.keyboard.press("Control+Shift+P");
    await page.waitForSelector("#commands[open]");
    await page.keyboard.type("workspace lens");
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-page="Lens"][aria-current="page"]');
    await page.keyboard.press("Alt+1");
    await page.waitForSelector('[data-page="Trace"][aria-current="page"]');
    await click("palette");
    await page.keyboard.press("Escape");
    await page.locator("footer summary").click();
    assert.equal(await page.isVisible("#timeline"), false);
    await page.locator("footer summary").click();
    assert.equal(await page.isVisible("#timeline"), true);
    await click("layer");
    await page.waitForSelector('.selected[data-id="3"]');
    assert.notEqual(await heat(), first);
    await click("token");
    await page.waitForSelector(".cand");
    assert.equal(await page.textContent("#output"), " Paris");
    await click("run");
    await state("completed");
    await page.click('[data-fold="1"]');
    assert.equal(await page.locator('.row[data-id="2"]').count(), 0);
    assert.equal(await page.getAttribute("#follow", "aria-pressed"), "false");
    await click("follow");
    await page.waitForSelector('.row[data-id="2"]');
    assert.equal(await page.getAttribute("#follow", "aria-pressed"), "true");
    await page.click('[data-id="2"].row');
    assert.equal(await heat(), first);
    await page.click('[data-id="8"].row');
    await page.screenshot({ path: "runtime/scope.png" });
    await page.click("#generated .chip");
    await page.locator("aside").evaluate((el) => (el.scrollTop = 0));
    await page.screenshot({ path: "runtime/token.png" });
    await tab("Lens");
    await page.waitForSelector(".curve");
    assert.equal(await page.locator("#workspace tbody tr").count(), 24);
    await page.click('.plot button:text-is("Rank")');
    await page.waitForSelector(".plot button.on:text-is('Rank')");
    await page.screenshot({ path: "runtime/lens.png" });
    await page.click(".curve g rect");
    assert.equal(await heat(), first);
    await tab("Model");
    await page.fill("#workspace input[type=search]", "blk.0.");
    assert.equal(await page.locator("#workspace tbody tr").count(), 12);
    await tab("Performance");
    await page.waitForSelector(".columns");
    await tab("History");
    await click("record");
    await page.waitForSelector(".record");
    await tab("Tokens");
    await page.waitForSelector(".sequence .chosen:text('Paris')");
    await page.fill("#workspace input[type=number]", "1");
    await page.waitForFunction(() => {
      const value = parseFloat(
        document.querySelector("#workspace td.violet")?.textContent,
      );
      return value > 0 && value < 100;
    });
    await page.screenshot({ path: "runtime/tokens.png" });
    await tab("Trace");
    const done = page.waitForEvent("download");
    await click("save");
    const file = await (await done).path();
    await page.setInputFiles("#other", file);
    await page.waitForSelector("#comparison[open]");
    assert.match(await page.textContent("#diff"), /All recorded outputs match/);
    assert.match(await page.textContent("#diff"), /mean 1.00000/);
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
    await tab("History");
    await page.getByText("Replay IDs", { exact: true }).first().click();
    await page.waitForSelector(".row.token:has-text('Forced')");
    await state("completed");
    assert.equal(await page.locator(".row.token").count(), 16);
    await tab("Tokens");
    await page.locator(".sequence button").first().click();
    await page.locator("#workspace tbody button").nth(1).click();
    await page.getByText("Run branch", { exact: true }).click();
    await page.waitForSelector(
      '.row.token:has-text("Forced"):not(:has-text("Paris"))',
    );
    await state("completed");
    assert.notEqual((await page.textContent("#output")).slice(0, 6), " Paris");
    await page.check("#first");
    await page.locator("#breaks summary").click();
    await page.fill("#opLayer", "1");
    await click("run");
    await state("paused");
    await click("operation");
    await page.waitForSelector(".operation.selected");
    await click("stop");
    await state("cancelled");
    await click("profile");
    await page.fill("#limit", "4");
    await tab("Bench");
    await click("benchmark");
    await page.waitForSelector('#workspace small:text-is("Complete")');
    assert.equal(await page.locator("#workspace tbody tr").count(), 3);
    await click("model");
    await click("unload");
    await state("idle");
    await page.screenshot({ path: "runtime/empty.png" });

    await tab("Trace");
    await click("debug");
    for (const [file, tier] of [["mamba", "Universal"], ["gemma3", "Standard"], ["gpt2", "Deep"]]) {
      const path = require("path").resolve("models/" + file + ".gguf");
      if (!require("fs").existsSync(path)) continue;
      await click("model");
      await page.fill("#path", path);
      await click("load");
      await state("ready");
      await page.waitForSelector('#tier:has-text("' + tier + '")');
      assert.equal(await page.isEnabled("#capture"), tier === "Deep");
      assert.equal(await page.isEnabled("#bpLayer"), tier !== "Universal");
      await tab("Model");
      await page.waitForSelector(".capabilities");
      assert.ok((await page.innerText(".capabilities")).includes(tier));
      await tab("Trace");
      await page.check("#first");
      await page.fill("#limit", "3");
      if (tier === "Deep") {
        if (!(await page.locator("#breaks").evaluate(el => el.open)))
          await page.locator("#breaks summary").click();
        await page.fill("#opLayer", "1");
        await page.fill("#head", "1");
        await page.fill("#scale", "0");
      }
      await click("run");
      await state("paused");
      assert.equal(await page.isEnabled("#layer"), tier !== "Universal");
      await click("run");
      await state("completed");
      if (tier === "Deep") {
        await page.locator('.row:has-text("head 1")').first().click();
        await page.waitForSelector(".attention meter");
        assert.ok(await page.isVisible(".editNote"));
        await page.screenshot({ path: "runtime/attention.png" });
        const downloaded = page.waitForEvent("download");
        await click("save");
        await page.setInputFiles("#file", await (await downloaded).path());
        await page.waitForSelector("#state.offline");
        await page.locator('.row:has-text("head 1")').first().click();
        await page.waitForSelector(".attention meter");
        assert.ok(await page.isVisible(".editNote"));
      } else {
        await tab("Lens");
        await page.waitForSelector('h3:has-text("Logit lens unavailable")');
        await tab("Trace");
      }
    }
    assert.deepEqual(errors, []);
    console.log("Edge UI passed");
  } finally {
    server.kill();
    await browser?.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
