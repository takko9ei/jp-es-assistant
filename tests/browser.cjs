// CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/node_modules node tests/browser.cjs
const assert = require("node:assert/strict");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { delimiter, join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const origin = "http://fixture.jp-es.test";
const real = process.argv.includes("--codex");
const fallback = "未检测到本机 Codex，已切换为剪贴板模式";
const hostName = "com.jp_es_assistant.codex";
const extensionId = "kbjamkkcihacdimbicccmbnjjcdlaihk";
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
  {
    file: "adjacent",
    fields: [
      ["自己紹介をしてください。（120字以内）", "textarea", "", "intro", null, "", null, 120, ["120字以内"]],
      ["学生時代の経験を教えてください。（250〜350字）", "textarea", "", "experience", null, "", 250, 350, ["250〜350字"]],
      ["補足事項を記入してください。", "textarea", "", "extra", null, "", null, 60, ["60文字以内"]],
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
    const env = { ...process.env, XDG_STATE_HOME: join(profile, "state") };
    const batchGate = join(profile, "batch-gate");
    const loginGate = join(profile, "codex-logged-out");
    if (!real) {
      const mock = join(bin, "codex");
      await writeFile(mock, await readFile(join(__dirname, "mock-codex.cjs")), { mode: 0o700 });
      env.PATH = [bin, env.PATH].join(delimiter);
      env.JP_ES_MOCK_BATCH_GATE = batchGate;
      env.JP_ES_MOCK_LOGGED_OUT_FILE = loginGate;
      await mkdir(batchGate);
    }
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROME_PATH,
      channel: process.env.CHROME_PATH ? undefined : "chromium",
      env,
      args: [
        "--disable-extensions-except=" + extension,
        "--load-extension=" + extension,
        "--disable-extensions-file-access-check",
      ],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extensionOrigin = `chrome-extension://${extensionId}/`;
    assert.equal(worker.url(), new URL("background.js", extensionOrigin).href);
    console.log(`扩展 ID：${extensionId}`);
    const panel = await context.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    await panel.getByRole("button", { name: "素材", exact: true }).click();
    const model = panel.getByLabel("モデル", { exact: true });
    const effort = panel.getByLabel("推論の強さ（effort）", { exact: true });
    assert.equal(await model.locator("option:checked").textContent(), "デフォルト");
    assert.equal(await effort.locator("option:checked").textContent(), "デフォルト");
    assert.equal(await effort.locator('option[value="low"]').textContent(), "low");
    await panel.locator("#nativeStatus").getByText(fallback).waitFor();
    assert.equal(await panel.locator("#analyzeBtn").isDisabled(), true);
    await registerHost(profile, extensionOrigin);
    if (!real) await writeFile(loginGate, "");
    await panel.locator("#retryNativeBtn").click();
    if (!real) {
      await panel.locator("#nativeStatus").getByText(
        "Codex CLI は未ログインです。ターミナルで `codex login` を実行してください。", { exact: true },
      ).waitFor();
      assert.equal(await panel.locator("#analyzeBtn").isDisabled(), true);
      await rm(loginGate);
      await panel.locator("#retryNativeBtn").click();
    }
    await panel.waitForFunction(() => !document.querySelector("#analyzeBtn").disabled);
    await panel.locator("#analyzeBtn").click();
    assert.equal(await panel.locator("#analysisStatus").textContent(), "先に Markdown 素材を取り込んでください。");
    await panel.locator("#materialFiles").setInputFiles(join(__dirname, "fixtures", "materials.md"));
    await panel.locator("#materialList summary").waitFor();

    const page = await context.newPage();
    const cases = real ? fixtures.slice(0, 1) : [...fixtures, { ...fixtures[0], local: true }];
    for (const { file, fields: expected, local } of cases) {
      const path = join(__dirname, "fixtures", file + ".html");
      const url = local ? pathToFileURL(path).href : `${origin}/${file}.html`;
      if (!local) await page.route(url, route => route.fulfill({ path }));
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
      await panel.waitForFunction(() => !document.querySelector("#analyzeBtn").disabled, undefined, {
        timeout: real ? 620_000 : 15_000,
      });
      assert.match(await panel.locator("#analysisStatus").textContent(), /回答生成が完了しました/);
      assert.equal(await panel.locator("#fieldList li").count(), expected.length);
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
      assert.equal(await panel.locator("#answerList .answer").count(), expected.length);
      if (real) {
        const generated = await panel.evaluate(() => [...answers.values()]);
        assert.equal(generated.length, expected.length);
        assert.ok(generated.some(answer => answer.text));
        assert.ok(generated.some(answer => !answer.text && answer.note));
        const summary = generated.map(({ fieldIndex, text, charCount, materialRefs, note }) => ({
          fieldIndex, actual: [...text].length, charCount, excerpt: [...text].slice(0, 55).join(""), materialRefs, note,
        }));
        console.log(JSON.stringify(summary, null, 2));
      } else if (file === "labeled" && !local) {
        const first = panel.locator('[data-field-index="1"]');
        const second = panel.locator('[data-field-index="2"]');
        const third = panel.locator('[data-field-index="3"]');
        assert.equal(await second.locator(".over-limit").textContent(), "401 字（上限超過）");
        assert.equal(await third.locator(".under-limit").textContent(), "199 字（下限未満）");
        assert.equal(await panel.locator('[data-field-index="4"]').getByRole("button", { name: "回答をコピー" }).isDisabled(), true);
        assert.equal(await first.locator(".answer-text").textContent(), "試験用");
        await panel.bringToFront();
        await panel.evaluate(() => {
          const clipboard = navigator.clipboard;
          const original = clipboard.writeText.bind(clipboard);
          clipboard.writeText = async value => {
            await original(value);
            globalThis.copiedAnswerForTest = value;
          };
        });
        await first.getByRole("button", { name: "回答をコピー" }).click();
        await first.getByText("コピーしました。", { exact: true }).waitFor();
        assert.equal(await panel.evaluate(() => globalThis.copiedAnswerForTest), "試験用");
        await second.getByRole("button", { name: "再生成" }).click();
        await second.getByText("再生成が完了しました。").waitFor();
        assert.equal(await second.locator(".answer-text").textContent(), "再生成した回答");
        assert.equal(await third.locator(".under-limit").textContent(), "199 字（下限未満）");
        assert.deepEqual(await page.evaluate(() => ({
          ...fieldTest,
          values: [...document.querySelectorAll("input,textarea,select")].map(el => el.value),
        })), { mutations: 0, events: 0, values: before });
        console.log("Answer cards, actual character counts, warnings, clipboard and single-field retry OK");
      }
      console.log(`${local ? "file://" : "http://"} ${file}.html: ${fields.length} fields; no values, DOM mutations or input/change events`);
    }
    if (!real) {
      await panel.locator("#materialFiles").setInputFiles({
        name: "failure.md", mimeType: "text/markdown", buffer: Buffer.from("invalid model JSON"),
      });
      await panel.getByText("failure.md（1 ブロック）").waitFor();
      const second = panel.locator('[data-field-index="2"]');
      await second.getByRole("button", { name: "再生成" }).click();
      await second.getByText(/再生成に失敗しました/).waitFor();
      assert.equal(await second.locator(".answer-text").textContent(), "作".repeat(401));
      await page.bringToFront();
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText(/有効な回答を返しませんでした/).waitFor();
      assert.equal(await panel.locator("#fieldList li").count(), cases.at(-1).fields.length);
      console.log("Host unavailable fallback, native ping, generation, and invalid JSON recovery OK");

      await model.selectOption("gpt-6.2-sol");
      await effort.selectOption("high");
      await panel.waitForFunction(async () => {
        const values = await chrome.storage.local.get(["es.codex.model", "es.codex.effort"]);
        return values["es.codex.model"] === "gpt-6.2-sol" && values["es.codex.effort"] === "high";
      });
      await panel.reload();
      await panel.getByRole("button", { name: "素材", exact: true }).click();
      await panel.waitForFunction(() => !document.querySelector("#analyzeBtn").disabled);
      assert.equal(await model.inputValue(), "gpt-6.2-sol");
      assert.equal(await effort.inputValue(), "high");

      const materialBlocks = Array.from({ length: 32 }, (_, i) => `## 素材 ${i + 1}\nbatch fixture`).join("\n\n");
      await panel.locator("#materialFiles").setInputFiles({
        name: "batch.md", mimeType: "text/markdown", buffer: Buffer.from(materialBlocks),
      });
      await panel.getByText("batch.md（32 ブロック）").waitFor();
      await panel.evaluate(() => chrome.storage.local.remove(["materials.md", "failure.md"].map(name => MATERIAL_PREFIX + name)));
      await panel.waitForFunction(() => getMaterialBlocks().length === 32);

      const batchUrl = `${origin}/batch.html`;
      await page.route(batchUrl, route => route.fulfill({ path: join(__dirname, "fixtures", "batch.html") }));
      await page.goto(batchUrl);
      await page.bringToFront();
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      const cards = panel.locator("#answerList .answer");
      const cardOrder = () => cards.evaluateAll(items => items.map(card => Number(card.dataset.fieldIndex)));
      const expectedOrder = Array.from({ length: 70 }, (_, i) => i + 1);
      const first = panel.locator('[data-field-index="1"]');
      await panel.locator("#analysisStatus").getByText(/秒経過、2 \/ 9 バッチ/).waitFor();
      assert.deepEqual(await cardOrder(), expectedOrder);
      assert.equal(await panel.locator('#answerList [data-state="ready"]').count(), 8);
      assert.equal(await panel.locator('#answerList [data-state="pending"]').getByText("回答を待機中…").count(), 62);
      await panel.bringToFront();
      await first.getByRole("button", { name: "回答をコピー" }).click();
      await first.getByText("コピーしました。", { exact: true }).waitFor();
      assert.equal(await panel.locator("#analyzeBtn").isDisabled(), true);
      await writeFile(join(batchGate, "release-2"), "");

      await panel.locator("#analysisStatus").getByText(/秒経過、3 \/ 9 バッチ/).waitFor();
      assert.deepEqual(await cardOrder(), expectedOrder);
      assert.equal(await panel.locator('#answerList [data-state="failed"]').count(), 8);
      assert.equal(await panel.locator('#answerList [data-state="pending"]').count(), 54);
      assert.equal(await first.getByText("コピーしました。", { exact: true }).count(), 1);
      assert.equal(await panel.locator("#answerList").getByText(/回答の生成に失敗しました.*stderr: ERROR: network error/).count(), 8);
      await writeFile(join(batchGate, "release-3"), "");

      await panel.locator("#analysisStatus").getByText("62 件の回答生成が完了しました。 8 件の生成に失敗しました。").waitFor();
      assert.deepEqual(await cardOrder(), expectedOrder);
      assert.equal(await panel.locator('#answerList [data-state="pending"]').count(), 0);
      assert.equal(await panel.locator('#answerList [data-state="ready"]').count(), 62);
      assert.equal(await panel.locator('[data-field-index="8"] .answer-text').textContent(), "回答 8");
      assert.equal(await panel.locator('[data-field-index="70"] .answer-text').textContent(), "回答 70");
      const failed = panel.locator('[data-field-index="9"]');
      await failed.getByRole("button", { name: "再生成" }).click();
      await failed.getByText("再生成が完了しました。").waitFor();
      assert.equal(await failed.locator(".answer-text").textContent(), "回答 9");
      console.log("70 fields in 9 batches, persisted options, early copy, waiting and partial failure states, and per-field retry OK");

      await model.selectOption("gpt-6.2-astra");
      await effort.selectOption("");
      await panel.locator("#materialFiles").setInputFiles({
        name: "unavailable.md", mimeType: "text/markdown", buffer: Buffer.from("model unavailable"),
      });
      await panel.getByText("unavailable.md（1 ブロック）").waitFor();
      await first.getByRole("button", { name: "再生成" }).click();
      await first.getByText("The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account.",
        { exact: false }).waitFor();
      console.log("Unsupported model diagnostic reached the panel verbatim");

      await panel.evaluate(() => chrome.storage.local.remove(["batch.md", "unavailable.md"].map(name => MATERIAL_PREFIX + name)));
      const summaryUrl = count => `${origin}/summary-${count}.html`;
      const openFields = async count => {
        const inputs = Array.from({ length: count }, (_, i) => `<label>設問 ${i + 1}<textarea></textarea></label>`).join("");
        await page.route(summaryUrl(count), route => route.fulfill({ contentType: "text/html", body: inputs }));
        await page.goto(summaryUrl(count));
        await page.bringToFront();
      };
      const summaryFile = body => panel.locator("#materialFiles").setInputFiles({
        name: "summary.md", mimeType: "text/markdown", buffer: Buffer.from(body),
      });
      await summaryFile("large answers");
      await panel.waitForFunction(() => getMaterialBlocks().some(({ body }) => body === "large answers"));
      await openFields(24);
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText("24 件の回答生成が完了しました。", { exact: true }).waitFor();
      assert.equal(await panel.locator('#answerList [data-state="ready"]').count(), 24);
      assert.equal(await panel.locator('[data-field-index="24"] .answer-text').textContent(), "文".repeat(18_000));

      await summaryFile("partial answer: refs title");
      await panel.waitForFunction(() => getMaterialBlocks().some(({ body }) => body === "partial answer: refs title"));
      await openFields(3);
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText("2 件の回答生成が完了しました。 1 件の生成に失敗しました。").waitFor();
      assert.equal(await panel.locator('#answerList [data-state="ready"]').count(), 2);
      assert.equal(await panel.locator('#answerList [data-state="failed"]').count(), 1);
      assert.equal(await panel.locator('[data-field-index="2"]').getAttribute("data-state"), "failed");

      await panel.evaluate(() => {
        const original = callNative;
        callNative = async ({ fields }) => {
          callNative = original;
          return {
            answers: fields.map(({ index }) => ({
              fieldIndex: index, text: "旧 Host の回答", charCount: 10, materialRefs: [], note: "",
            })),
          };
        };
      });
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText("3 件の回答生成が完了しました。", { exact: true }).waitFor();
      assert.deepEqual(await panel.locator("#answerList .answer-text").allTextContents(), Array(3).fill("旧 Host の回答"));
      console.log("Login retry, 24 large streamed answers, partial batch recovery and legacy final replies OK");
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
