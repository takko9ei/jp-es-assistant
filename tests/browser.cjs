// CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/node_modules node tests/browser.cjs
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { chromium } = require("playwright-core");

const origin = "http://fixture.jp-es.test";
const fixtures = [
  {
    file: "labeled",
    fields: [
      ["氏名", "text", "name", "applicant", 40, "姓 名", null, null, []],
      ["あなたの強みを、具体的な経験に基づいて教えてください。（４００字以内）", "textarea", "self-pr", "strength", 400, "", null, 400, ["400字以内"]],
      ["研究概要を教えてください。", "textarea", "research", "", null, "", 200, 300, ["200〜300字"]],
      ["希望勤務地", "select", "location", "", null, "", null, null, []],
    ],
  },
  {
    file: "unlabeled",
    fields: [
      ["チームで工夫したことを教えてください。", "textarea", "", "team", null, "工夫した点", 200, 400, ["200~400文字"]],
      ["資格の取得時期を教えてください。", "textarea", "credentials", "", null, "", null, 79, ["80文字未満"]],
      ["参加した活動（50字以上、100字以下）", "text", "", "activity", 90, "", 50, 100, ["50字以上", "100字以下"]],
    ],
  },
];

async function main() {
  const profile = await mkdtemp(join(tmpdir(), "jp-es-fixtures-"));
  const extension = resolve(__dirname, "../smart-formfilled-chrome");
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROME_PATH,
      channel: process.env.CHROME_PATH ? undefined : "chromium",
      args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    await panel.getByRole("button", { name: "素材", exact: true }).click();
    await panel.locator("#materialFiles").setInputFiles({
      name: "test.md", mimeType: "text/markdown", buffer: Buffer.from("# 経験\nテスト用の素材。"),
    });
    await panel.locator("#materialList summary").waitFor();

    const page = await context.newPage();
    for (const { file, fields: expected } of fixtures) {
      const url = `${origin}/${file}.html`;
      await page.route(url, route => route.fulfill({ path: join(__dirname, "fixtures", file + ".html") }));
      await page.goto(url);
      await page.bringToFront();
      const before = await page.evaluate(() => {
        globalThis.fieldTest = { mutations: 0, events: 0 };
        new MutationObserver(records => { fieldTest.mutations += records.length; })
          .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        document.addEventListener("input", () => fieldTest.events++);
        document.addEventListener("change", () => fieldTest.events++);
        return [...document.querySelectorAll("input,textarea,select")].map(el => el.value);
      });

      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.waitForFunction(count => document.querySelectorAll("#fieldList li").length === count, expected.length);
      const fields = await panel.evaluate(() => extractActiveFields());
      assert.deepEqual(fields.map(({ index }) => index), expected.map((_, i) => i + 1));
      assert.deepEqual(fields.map(({ question, type, id, name, maxLength, placeholder, length }) =>
        [question, type, id, name, maxLength, placeholder, length.min, length.max, length.requirements]), expected);
      assert.doesNotMatch(JSON.stringify(fields), /PRIVATE_|"value"/);
      const after = await page.evaluate(() => ({
        ...fieldTest,
        values: [...document.querySelectorAll("input,textarea,select")].map(el => el.value),
      }));
      assert.deepEqual(after, { mutations: 0, events: 0, values: before });
      console.log(`${file}.html: ${fields.length} fields; no values, DOM mutations or input/change events`);
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
