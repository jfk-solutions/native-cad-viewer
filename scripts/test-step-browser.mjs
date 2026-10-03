import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { zipSync } from "fflate";
import { createServer } from "vite";
import { checkStepClippingPixels, checkStepSectionCaps, checkRenderedStepCaps } from "./step-clipping-probe.mjs";
import { checkStepViewSelection, checkNonDefaultSectionCaps } from "./step-view-selection-probe.mjs";
import { checkStepLighting } from "./step-lighting-probe.mjs";

const fixturePath = process.env.STEP_VIEW_FIXTURE ?? "../step-file-format/test/fixtures/saved-presentation-views.step";
const source = await readFile(fixturePath);
const inputs = [
  { name: "saved-views.step", mimeType: "application/octet-stream", buffer: source },
  { name: "saved-views.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync({ "models/saved-views.step": source })) },
];
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  for (const input of inputs) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error" && /WebGLProgram|Shader Error|VALIDATE_STATUS/.test(message.text())) errors.push(message.text());
    });
    await page.route("**/*", route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 180000 });
    await checkStepClippingPixels(page);
    if (input.name.endsWith(".step")) await checkStepLighting(page);
    await checkStepSectionCaps(page, input);
    if (input.name.endsWith(".step")) {
      await checkRenderedStepCaps(page, source);
      await checkStepViewSelection(page, source);
      await checkNonDefaultSectionCaps(page, source);
    }
    await page.locator('.drop-zone input[type="file"]').first().setInputFiles(input);
    await page.locator(".viewport-status").filter({ hasText: "Local session" }).waitFor({ timeout: 60000 });
    assert.equal(await page.locator(".loading-card.error").count(), 0);
    assert.deepEqual(errors, []);
    const screenshot = join(tmpdir(), `step-viewer-${input.name.endsWith("zip") ? "zip" : "direct"}.png`);
    await page.screenshot({ path: screenshot });
    const picker = page.getByRole("combobox", { name: "STEP saved view" });
    const defaultValue = await picker.inputValue();
    await picker.selectOption({ label: "TOP" });
    await page.getByRole("button", { name: "Linear", exact: true }).evaluate(button => {
      if (!button.classList.contains("active")) throw new Error("TOP must activate parallel projection");
    });
    await picker.selectOption("-1");
    await picker.selectOption(defaultValue);
    await page.getByRole("button", { name: "Perspective", exact: true }).evaluate(button => {
      if (!button.classList.contains("active")) throw new Error("Default isometric view must restore central projection");
    });
    const viewport = await page.getByLabel("3D model viewport", { exact: true }).boundingBox();
    await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewport.x + viewport.width / 2 + 260, viewport.y + viewport.height / 2 + 80, { steps: 20 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: screenshot.replace(".png", "-section.png") });
    assert.deepEqual(errors, [], "view switching must not produce shader or browser errors");
    console.log(`STEP UI load passed: ${input.name}; screenshot ${screenshot}`);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
