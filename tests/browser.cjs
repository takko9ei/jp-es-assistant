// CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/node_modules node tests/browser.cjs
const assert = require("node:assert/strict");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { delimiter, join, resolve } = require("node:path");
const { chromium } = require("playwright-core");

const origin = "http://fixture.jp-es.test";
const real = process.argv.includes("--codex");
const fallback = "未检测到本机 Codex，已切换为剪贴板模式";
const hostName = "com.jp_es_assistant.codex";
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

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

async function registerHost(profile, hostOrigin) {
  const directory = join(profile, "NativeMessagingHosts");
  await mkdir(directory, { recursive: true });
  const path = join(directory, "launch.sh");
  const hostScript = resolve(__dirname, "../native-host/host.cjs");
  await writeFile(path, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(hostScript)}\n`, { mode: 0o700 });
  await writeFile(join(directory, hostName + ".json"), JSON.stringify({
    name: hostName, description: "Isolated test host", path, type: "stdio", allowed_origins: [hostOrigin],
  }));
}

async function main() {
  const profile = await mkdtemp(join(tmpdir(), "jp-es-fixtures-"));
  const extension = resolve(__dirname, "../smart-formfilled-chrome");
  let context;
  try {
    const bin = join(profile, "bin");
    await mkdir(bin);
    const env = { ...process.env };
    if (!real) {
      const mock = join(bin, "codex");
      await writeFile(mock, await readFile(join(__dirname, "mock-codex.cjs")), { mode: 0o700 });
      env.PATH = [bin, env.PATH].join(delimiter);
    }
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROME_PATH,
      channel: process.env.CHROME_PATH ? undefined : "chromium",
      env,
      args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const panel = await context.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    await panel.getByRole("button", { name: "素材", exact: true }).click();
    await panel.locator("#nativeStatus").getByText(fallback).waitFor();
    assert.equal(await panel.locator("#analyzeBtn").isDisabled(), true);
    await registerHost(profile, new URL(worker.url()).href.replace(/background\.js$/, ""));
    await panel.locator("#retryNativeBtn").click();
    await panel.waitForFunction(() => !document.querySelector("#analyzeBtn").disabled);
    await panel.locator("#analyzeBtn").click();
    assert.equal(await panel.locator("#analysisStatus").textContent(), "先に Markdown 素材を取り込んでください。");
    await panel.locator("#materialFiles").setInputFiles(join(__dirname, "fixtures", "materials.md"));
    await panel.locator("#materialList summary").waitFor();

    const page = await context.newPage();
    for (const { file, fields: expected } of (real ? fixtures.slice(0, 1) : fixtures)) {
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
      await panel.waitForFunction(() => !document.querySelector("#analyzeBtn").disabled, undefined, {
        timeout: real ? 195_000 : 15_000,
      });
      assert.match(await panel.locator("#analysisStatus").textContent(), /回答生成が完了しました/);
      if (real) {
        const generated = await panel.evaluate(() => [...answers.values()]);
        assert.equal(generated.length, expected.length);
        assert.ok(generated.some(answer => answer.text));
        assert.ok(generated.some(answer => !answer.text && answer.note));
        const summary = generated.map(({ fieldIndex, text, charCount, materialRefs, note }) => ({
          fieldIndex, actual: [...text].length, charCount, excerpt: [...text].slice(0, 55).join(""), materialRefs, note,
        }));
        console.log(JSON.stringify(summary, null, 2));
      }
      console.log(`${file}.html: ${fields.length} fields; no values, DOM mutations or input/change events`);
    }
    if (!real) {
      await panel.locator("#materialFiles").setInputFiles({
        name: "failure.md", mimeType: "text/markdown", buffer: Buffer.from("invalid model JSON"),
      });
      await panel.getByText("failure.md（1 ブロック）").waitFor();
      await page.bringToFront();
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText(/有効な回答を返しませんでした/).waitFor();
      assert.equal(await panel.locator("#fieldList li").count(), fixtures.at(-1).fields.length);
      console.log("Host unavailable fallback, native ping, generation, and invalid JSON recovery OK");
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
