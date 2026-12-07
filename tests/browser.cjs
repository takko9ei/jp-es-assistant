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

function recordClipboard(page) {
  return page.evaluate(() => {
    const clipboard = navigator.clipboard;
    const original = clipboard.writeText.bind(clipboard);
    clipboard.writeText = async value => {
      await original(value);
      globalThis.copiedAnswerForTest = value;
    };
  });
}

async function checkProfile(panel, worker) {
  await worker.evaluate(() => chrome.storage.local.set({
    profile: {
      contact: { phone: "080-2222-3333" },
      language: { toeflScore: "82" },
      basic: { lastName: "試験", firstName: "旧名", fullName: "試験 旧名" },
      address: { prefecture: "架空県", city: "見本市", full: "架空県見本市" },
    },
  }));
  await panel.addInitScript(() => {
    if (sessionStorage.getItem("profileReadTest")) return;
    sessionStorage.setItem("profileReadTest", "attempted");
    const storage = chrome.storage.local;
    const originalGet = storage.get;
    storage.get = function (key) {
      if (key !== "profile") return originalGet.call(this, key);
      storage.get = originalGet;
      return Promise.reject(new Error("synthetic profile read failure"));
    };
  });
  await panel.goto(new URL("sidepanel.html", worker.url()).href);
  const save = panel.locator("#saveBtn");
  const status = panel.locator("#profileStatus");
  const edit = () => panel.getByRole("button", { name: "資料編集", exact: true }).click();
  const field = path => panel.locator(`#editView [data-path="${path}"]`);
  const stored = () => panel.evaluate(async () => (await chrome.storage.local.get("profile")).profile);
  const saveProfile = async () => {
    await save.click();
    await status.getByText("プロフィールを保存しました。", { exact: true }).waitFor();
    return stored();
  };
  const phoneFields = ["full", "part1", "part2", "part3", "hyphen", "international"];

  await status.getByText(/プロフィールの読み込みに失敗しました.*synthetic profile read failure/).waitFor();
  assert.equal(await save.isDisabled(), true);
  const retry = panel.locator("#retryProfileBtn");
  await retry.click();
  await edit();
  await field("phone.full").waitFor();
  assert.equal(await retry.isVisible(), false);
  assert.equal(await status.textContent(), "");
  assert.equal(await field("phone.full").inputValue(), "08022223333");
  assert.equal(await field("language.toefl").inputValue(), "82");
  const migrated = await stored();
  assert.equal(migrated.contact, undefined);
  assert.deepEqual(migrated.language, { toefl: "82" });
  assert.equal(migrated.meta.legacyMigrationComplete, true);

  await field("phone.part2").fill("9876");
  await field("phone.full").fill("09011111111");
  await field("basic.firstName").fill("新名");
  await field("address.prefecture").clear();
  await field("address.city").clear();
  assert.equal(await field("basic.fullName").inputValue(), "試験 新名");
  assert.equal(await field("address.full").inputValue(), "");
  const updated = await saveProfile();
  assert.deepEqual(phoneFields.map(key => updated.phone[key]), [
    "09011111111", "090", "1111", "1111", "090-1111-1111", "+81-90-1111-1111",
  ]);
  assert.equal(updated.basic.fullName, "試験 新名");
  assert.equal(updated.address.full, "");

  await field("phone.full").fill("08044445555");
  await field("phone.part3").clear();
  await field("basic.fullName").fill("手動氏名");
  await field("basic.fullNameRoman").fill("Manual Name");
  await field("basic.fullNameRoman").clear();
  await field("address.full").fill("手動住所");
  await panel.evaluate(() => {
    const storage = chrome.storage.local;
    const originalSet = storage.set;
    storage.set = function (values) {
      if (!Object.hasOwn(values, "profile")) return originalSet.call(this, values);
      storage.set = originalSet;
      return Promise.reject(new Error("synthetic profile write failure"));
    };
  });
  await save.click();
  await status.getByText(/プロフィールの保存に失敗しました.*synthetic profile write failure/).waitFor();
  assert.equal(await save.textContent(), "保存");
  assert.deepEqual(await stored(), updated);
  assert.equal(await field("phone.part3").inputValue(), "");
  assert.equal(await field("basic.fullName").inputValue(), "手動氏名");
  const cleared = await saveProfile();
  assert.deepEqual(phoneFields.map(key => cleared.phone[key]), phoneFields.map(() => ""));

  await panel.reload();
  await edit();
  await field("phone.full").waitFor();
  for (const key of phoneFields) {
    assert.equal(await field(`phone.${key}`).inputValue(), "");
  }
  assert.equal(await panel.locator("#insertView").getByText("携帯電話番号（全部）", { exact: true }).count(), 0);
  await field("basic.firstName").fill("別名");
  await field("basic.firstNameRoman").fill("New");
  await field("address.city").fill("別の市");
  const manual = await saveProfile();
  assert.equal(manual.basic.fullName, "手動氏名");
  assert.equal(manual.basic.fullNameRoman, "");
  assert.equal(manual.address.full, "手動住所");
  console.log("Profile migration, phone edit priority, manual overrides, and storage failure retries OK");
}

async function checkMaterials(panel, page) {
  const input = panel.locator("#materialFiles");
  const status = panel.locator("#materialStatus");
  const analysis = panel.locator("#analysisStatus");
  const analyze = panel.locator("#analyzeBtn");
  const first = panel.locator('#answerList [data-field-index="1"]');
  const second = panel.locator('#answerList [data-field-index="2"]');
  const stale = "素材が変更されています";
  const file = (name, contents) => ({ name, mimeType: "text/markdown", buffer: Buffer.from(contents) });
  const duplicate = secondBody => file("duplicate.md", `## 経験 <img src=x>\n第一\n## 経験 <img src=x>\n${secondBody}`);
  const getSaved = () => panel.evaluate(async () => (await chrome.storage.session.get(DRAFT_KEY))[DRAFT_KEY]);
  await panel.evaluate(async () => chrome.storage.local.remove((await chrome.storage.local.getKeys())
    .filter(key => key.startsWith(MATERIAL_PREFIX))));

  await input.setInputFiles(duplicate("第二"));
  const duplicateSummary = panel.getByText("duplicate.md（2 ブロック）", { exact: true });
  await duplicateSummary.waitFor();
  const beforeInvalid = await panel.evaluate(() => chrome.storage.local.get("es.material:duplicate.md"));
  await input.setInputFiles([
    file("duplicate.md", [0x23, 0x0a, 0xc3, 0x28]),
    file("invalid.md", [0xff]),
    file("warning.md", "\uFEFF## 最初\r\n正当な置換文字 �\r\n~~~md\r\n## フェンス内\r\n残り"),
  ]);
  await status.getByText(/warning\.md：閉じられていないコードフェンスがあります/).waitFor();
  assert.match(await status.textContent(), /duplicate\.md は UTF-8 として読み込めませんでした/);
  assert.match(await status.textContent(), /invalid\.md は UTF-8 として読み込めませんでした/);
  assert.match(await status.textContent(), /取り込みました（warning\.md）/);
  assert.equal(await input.isEnabled(), true);
  const stored = await panel.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(stored["es.material:duplicate.md"], beforeInvalid["es.material:duplicate.md"]);
  assert.equal(stored["es.material:invalid.md"], undefined);
  assert.deepEqual(stored["es.material:warning.md"], {
    name: "warning.md", markdown: "## 最初\r\n正当な置換文字 �\r\n~~~md\r\n## フェンス内\r\n残り",
    blocks: [{ headingPath: ["最初"], body: "正当な置換文字 �\n~~~md\n## フェンス内\n残り" }],
  });

  const url = `${origin}/materials-integrity.html`;
  await page.route(url, route => route.fulfill({ contentType: "text/html; charset=utf-8",
    body: "<label>最初の設問<textarea></textarea></label><label>次の設問<textarea></textarea></label>" }));
  await page.goto(url);
  await page.bringToFront();
  await analyze.evaluate(button => button.click());
  await analysis.getByText("2 件の回答生成が完了しました。", { exact: true }).waitFor();
  const titles = ["duplicate.md › 経験 <img src=x>", "duplicate.md › 経験 <img src=x>（2）"];
  assert.deepEqual(await panel.locator(".material-refs").allTextContents(), titles.map(title => `引用素材 ${title}`));
  assert.equal(await panel.locator(".material-refs img").count(), 0);
  const original = await getSaved();
  const hashes = original.answersSoFar.map(({ materialHashes }, index) => materialHashes[titles[index]]);
  hashes.forEach(hash => assert.match(hash, /^[\da-f]+$/));
  assert.notEqual(hashes[0], hashes[1]);

  await input.setInputFiles(duplicate("第二・訂正"));
  await second.locator(".material-refs").getByText(stale, { exact: true }).waitFor();
  assert.equal(await first.getByText(stale, { exact: true }).count(), 0);
  assert.equal(await second.locator(".answer-text").textContent(), "第二");
  await panel.reload();
  await panel.getByRole("button", { name: "素材", exact: true }).click();
  await page.bringToFront();
  await second.locator(".material-refs").getByText(stale, { exact: true }).waitFor();
  await panel.waitForFunction(() => !document.querySelector('[data-field-index="2"] .regenerate').disabled);
  await second.locator(".regenerate").evaluate(button => button.click());
  await second.getByText("再生成が完了しました。", { exact: true }).waitFor();
  assert.equal(await second.locator(".answer-text").textContent(), "第二・訂正");
  assert.equal(await second.getByText(stale, { exact: true }).count(), 0);
  const duplicateDetails = panel.locator("#materialList details").filter({ has: duplicateSummary });
  await duplicateSummary.click();
  await duplicateDetails.getByRole("button", { name: "削除", exact: true }).click();
  await first.locator(".material-refs").getByText(stale, { exact: true }).waitFor();
  await second.locator(".material-refs").getByText(stale, { exact: true }).waitFor();
  await input.setInputFiles(duplicate("第二・訂正"));
  await panel.waitForFunction(() => !document.querySelector(".material-changed"));

  await panel.locator("#codexModel").selectOption("gpt-6.2-sol");
  await panel.locator("#codexEffort").selectOption("high");
  await page.bringToFront();
  const baseRequest = await panel.evaluate(async () => ({
    fields: (await extractActiveFields()).fields, materials: getMaterialBlocks(),
    model: generationSettings.model.value, effort: generationSettings.effort.value,
  }));
  const blocks = [
    { title: "budget.md › 大", body: "文".repeat(650_000) },
    { title: "budget.md › 小", body: "小".repeat(100_000) },
    { title: "budget.md › 中", body: '"'.repeat(450_000) },
  ];
  const byteSize = value => Buffer.byteLength(JSON.stringify(value), "utf8");
  const baseBytes = byteSize({ ...baseRequest, materials: [...baseRequest.materials, ...blocks] });
  async function importBudget(total) {
    const padding = "x".repeat(total - baseBytes);
    const markdown = blocks.map(({ title, body }, index) =>
      `## ${title.split(" › ")[1]}\n${body}${index === 0 ? padding : ""}`).join("\n");
    await input.setInputFiles(file("budget.md", markdown));
    await panel.waitForFunction(length => getMaterialBlocks().find(({ title }) => title === "budget.md › 大")?.body.length === length,
      blocks[0].body.length + padding.length);
    return [{ ...blocks[0], body: blocks[0].body + padding }, ...blocks.slice(1)];
  }
  const budgetBlocks = await importBudget(4_010_000);
  await panel.evaluate(() => {
    globalThis.budgetRequests = [];
    callNative = async request => {
      budgetRequests.push(new TextEncoder().encode(JSON.stringify(request)).length);
      throw nativeError("REQUEST_TOO_LARGE", "送信する素材とフォーム情報が 4 MB を超えています。");
    };
  });
  const beforeBudget = await getSaved();
  await analyze.evaluate(button => button.click());
  await analysis.getByText(/4\.01 MB.*素材を減らしてください/).waitFor();
  const expectedSizes = [budgetBlocks[0], budgetBlocks[2], budgetBlocks[1]]
    .map(block => `${block.title}（${byteSize(block).toLocaleString("ja-JP")} バイト）`).join("、");
  assert.ok((await analysis.textContent()).endsWith(expectedSizes));
  await first.locator(".regenerate").evaluate(button => button.click());
  await first.locator(".status").getByText(/上限の 4 MB を超えている/).waitFor();
  assert.deepEqual(await panel.evaluate(() => budgetRequests), []);
  assert.deepEqual(await getSaved(), beforeBudget);

  await importBudget(4_000_000);
  await analyze.evaluate(button => button.click());
  await analysis.getByText(/素材の合計サイズが大きすぎる可能性があります/).waitFor();
  assert.deepEqual(await panel.evaluate(() => budgetRequests), [4_000_000]);
  console.log("Material import warnings, strict UTF-8, citation integrity, and UTF-8 request budget OK");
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
    if (real) await panel.goto(new URL("sidepanel.html", worker.url()).href);
    else await checkProfile(panel, worker);
    // Exercise the panel as a tab without taking the form tab out of the foreground.
    const panelSession = await context.newCDPSession(panel);
    await panelSession.send("Emulation.setFocusEmulationEnabled", { enabled: true });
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
      const { fields } = await panel.evaluate(() => extractActiveFields());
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
      const choices = expected.filter(([, type]) => type === "select").length;
      assert.equal(await panel.locator("#fieldSummary").textContent(),
        `生成対象 ${expected.length - choices}件／選択項目 ${choices}件／対象外 0件`);
      if (real) {
        const generated = await panel.evaluate(() => [...answers.values()]);
        assert.equal(generated.length, expected.length - choices);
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
        const reference = panel.locator('[data-field-index="4"]');
        assert.equal(await reference.getByText("選択項目（生成対象外）").count(), 1);
        assert.deepEqual(await reference.locator("li").allTextContents(), ["東京"]);
        assert.equal(await reference.getByRole("button").count(), 0);
        assert.equal(await first.locator(".answer-text").textContent(), "試験用");
        await recordClipboard(panel);
        await first.getByRole("button", { name: "回答をコピー" }).evaluate(button => button.click());
        await first.getByText("コピーしました。", { exact: true }).waitFor();
        assert.equal(await panel.evaluate(() => globalThis.copiedAnswerForTest), "試験用");
        await second.getByRole("button", { name: "再生成" }).evaluate(button => button.click());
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
      await second.getByRole("button", { name: "再生成" }).evaluate(button => button.click());
      await second.getByText(/再生成に失敗しました/).waitFor();
      assert.equal(await second.locator(".answer-text").textContent(), "作".repeat(401));
      await page.bringToFront();
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText(/有効な回答を返しませんでした/).waitFor();
      assert.match(await panel.locator("#analysisStatus").textContent(), /^生成に失敗しました。 失敗 3件/);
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
      await recordClipboard(panel);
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
      await first.getByRole("button", { name: "回答をコピー" }).evaluate(button => button.click());
      await first.getByText("コピーしました。", { exact: true }).waitFor();
      assert.equal(await panel.locator("#analyzeBtn").isDisabled(), true);
      await panel.waitForFunction(async url => {
        const { jpesDraftsV1: draft } = await chrome.storage.session.get("jpesDraftsV1");
        return draft?.sourceUrl === url && draft.fields.length === 70 && draft.answersSoFar.length === 8;
      }, batchUrl);
      const otherPage = await context.newPage();
      const otherUrl = `${origin}/other.html`;
      await otherPage.route(otherUrl, route => route.fulfill({ contentType: "text/html", body: "<p>別のページ</p>" }));
      await otherPage.goto(otherUrl);
      await otherPage.bringToFront();
      await panel.locator("#toggleDraftBtn").getByText("別ページの下書きを表示").waitFor();
      assert.equal(await first.locator(".copy-answer").isDisabled(), true);
      assert.equal(await panel.locator("#draftSource").isVisible(), true);
      assert.match(await panel.locator("#draftSource").innerText(), /batch\.html/);
      await writeFile(join(batchGate, "release-2"), "");

      await panel.locator("#analysisStatus").getByText(/秒経過、3 \/ 9 バッチ/).waitFor();
      assert.deepEqual(await cardOrder(), expectedOrder);
      assert.equal(await panel.locator('#answerList [data-state="failed"]').count(), 8);
      assert.equal(await panel.locator('#answerList [data-state="pending"]').count(), 54);
      assert.equal(await first.getByText("コピーしました。", { exact: true }).count(), 1);
      assert.equal(await panel.locator("#answerList").getByText(/回答の生成に失敗しました.*stderr: ERROR: network error/).count(), 8);
      assert.equal(await panel.locator("#draftSource").isVisible(), true);
      await panel.waitForFunction(async () => {
        const { jpesDraftsV1: draft } = await chrome.storage.session.get("jpesDraftsV1");
        return draft?.answersSoFar.length === 8 && draft.failures.length === 8;
      });
      await page.bringToFront();
      await writeFile(join(batchGate, "release-3"), "");

      await panel.locator("#analysisStatus").getByText("62 件の回答生成が完了しました。 失敗 8件").waitFor();
      assert.deepEqual(await cardOrder(), expectedOrder);
      assert.equal(await panel.locator('#answerList [data-state="pending"]').count(), 0);
      assert.equal(await panel.locator('#answerList [data-state="ready"]').count(), 62);
      assert.equal(await panel.locator('[data-field-index="8"] .answer-text').textContent(), "回答 8");
      assert.equal(await panel.locator('[data-field-index="70"] .answer-text').textContent(), "回答 70");
      const failed = panel.locator('[data-field-index="9"]');
      await failed.getByRole("button", { name: "再生成" }).evaluate(button => button.click());
      await failed.getByText("再生成が完了しました。").waitFor();
      assert.equal(await failed.locator(".answer-text").textContent(), "回答 9");
      console.log("70 fields in 9 batches, persisted options, early copy, waiting and partial failure states, and per-field retry OK");

      await model.selectOption("gpt-6.2-astra");
      await effort.selectOption("");
      await panel.locator("#materialFiles").setInputFiles({
        name: "unavailable.md", mimeType: "text/markdown", buffer: Buffer.from("model unavailable"),
      });
      await panel.getByText("unavailable.md（1 ブロック）").waitFor();
      await first.getByRole("button", { name: "再生成" }).evaluate(button => button.click());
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
      await panel.locator("#analysisStatus").getByText("2 件の回答生成が完了しました。 失敗 1件").waitFor();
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

      await summaryFile("slice c fixture");
      await panel.waitForFunction(() => getMaterialBlocks().some(({ body }) => body === "slice c fixture"));
      const mixedUrl = `${origin}/mixed.html`;
      await page.route(mixedUrl, route => route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<label>一文字で回答<textarea maxlength="1"></textarea></label>
          <label>空欄になる設問（10字以上）<input></label>
          <label>矛盾する設問（10字以上、8字以内）<textarea maxlength="5"></textarea></label>
          <fieldset><legend>希望コース</legend>
            <label><input type="radio" name="course">技術</label>
            <label><input type="radio" name="course">営業</label>
          </fieldset>
          <fieldset><legend>興味のある分野</legend>
            <label><input type="checkbox" name="interest">研究</label>
            <label><input type="checkbox" name="interest">開発</label>
          </fieldset>
          <label>希望地域<select><option>東京</option><option>&lt;img src=x&gt;</option></select></label>
          <label>検索<input type="search"></label>
          <label>年齢<input type="number"></label>
          <div contenteditable="true" aria-label="補足"></div>
          <div hidden><input></div>
          <iframe sandbox srcdoc="<input>"></iframe>`,
      }));
      await page.goto(mixedUrl);
      await page.bringToFront();
      const sourceTabId = await panel.evaluate(async () => (await getActiveTab()).id);
      await panel.evaluate(() => {
        const original = callNative;
        callNative = (request, callbacks) => {
          globalThis.hostFieldIndicesForTest = request.fields.map(({ index }) => index);
          callNative = original;
          return original(request, callbacks);
        };
      });
      await panel.locator("#analyzeBtn").evaluate(button => button.click());
      await panel.locator("#analysisStatus").getByText("2 件の回答生成が完了しました。 素材不足 1件／失敗 1件",
        { exact: true }).waitFor();
      assert.deepEqual(await panel.evaluate(() => globalThis.hostFieldIndicesForTest), [1, 2, 9]);
      assert.equal(await panel.locator("#fieldSummary").textContent(), "生成対象 4件／選択項目 3件／対象外 2件");
      assert.equal(await panel.locator("#extractionDiagnostics").textContent(),
        "読み取れなかったフレーム 1件／非表示のため除外した項目 1件があります（ページの構造により一部を取得できません）");
      assert.deepEqual(await cardOrder(), [1, 2, 3, 4, 5, 6, 9]);
      const empty = cards.filter({ hasText: "空欄になる設問" });
      assert.equal(await empty.locator(".answer-text").textContent(), "回答なし");
      assert.equal(await empty.getByText("素材不足", { exact: true }).count(), 1);
      assert.equal(await empty.locator(".under-limit, .over-limit, .material-refs").count(), 0);
      assert.equal(await empty.getByText("回答本文がありません。素材と設問の条件を確認してください。", { exact: true }).count(), 1);
      assert.equal(await empty.locator(".copy-answer").isDisabled(), true);
      const conflict = cards.filter({ hasText: "矛盾する設問" });
      assert.equal(await conflict.getAttribute("data-state"), "failed");
      assert.equal(await conflict.locator(".status").textContent(),
        "制約が矛盾しています（最低10字／上限5字）。ページ側の指定を確認してください");
      assert.equal(await conflict.getByRole("button").count(), 0);
      const references = cards.filter({ hasText: "選択項目（生成対象外）" });
      assert.deepEqual(await references.locator("h3").allTextContents(), ["4. 希望コース", "5. 興味のある分野", "6. 希望地域"]);
      assert.deepEqual(await references.locator("li").allTextContents(), ["技術", "営業", "研究", "開発", "東京", "<img src=x>"]);
      assert.equal(await references.locator("img, button").count(), 0);

      assert.equal(await first.locator(".over-limit").textContent(), "1 字（UTF-16では2字）（上限超過）");
      const copy = first.locator(".copy-answer");
      const copyAnswer = () => copy.evaluate(button => button.click());
      const confirmLabel = "上限超過のままコピーしますか？";
      await panel.evaluate(() => { globalThis.copiedAnswerForTest = undefined; });
      await copyAnswer();
      assert.equal(await copy.textContent(), confirmLabel);
      assert.equal(await panel.evaluate(() => globalThis.copiedAnswerForTest), undefined);
      await empty.locator("h3").evaluate(title => title.click());
      assert.equal(await copy.textContent(), "回答をコピー");
      await copyAnswer();
      await first.getByRole("button", { name: "回答をコピー", exact: true }).waitFor({ timeout: 5_000 });
      assert.equal(await panel.evaluate(() => globalThis.copiedAnswerForTest), undefined);
      await copyAnswer();
      await copyAnswer();
      await first.getByText("コピーしました。", { exact: true }).waitFor();
      assert.equal(await panel.evaluate(() => globalThis.copiedAnswerForTest), "🌱");

      const { saved, localDraft } = await panel.evaluate(async () => {
        const key = "jpesDraftsV1";
        const [session, local] = await Promise.all([chrome.storage.session.get(key), chrome.storage.local.get(key)]);
        return { saved: session[key], localDraft: local[key] };
      });
      assert.equal(localDraft, undefined);
      assert.equal(saved.sourceUrl, mixedUrl);
      assert.equal(saved.sourceTabId, sourceTabId);
      assert.ok(saved.savedAt > 0);
      assert.equal(saved.fields.length, 9);
      assert.deepEqual(saved.answersSoFar.map(({ fieldIndex, text }) => [fieldIndex, text]), [[1, "🌱"], [2, ""], [9, "本文"]]);
      assert.deepEqual(saved.failures.map(({ fieldIndex }) => fieldIndex), [3]);

      await panel.close();
      const reopened = await context.newPage();
      await reopened.goto(new URL("sidepanel.html", worker.url()).href);
      await reopened.getByRole("button", { name: "素材", exact: true }).click();
      await otherPage.bringToFront();
      const sourceBar = reopened.locator("#draftSource");
      await sourceBar.getByText(`前回の下書き：${mixedUrl}`, { exact: false }).waitFor();
      assert.match(await sourceBar.locator("p").textContent(), /（.+）$/);
      const restoredFirst = reopened.locator('#answerList [data-field-index="1"]');
      const restoredCopy = restoredFirst.locator(".copy-answer");
      const restoredRetry = restoredFirst.locator(".regenerate");
      const toggleDraft = sourceBar.getByRole("button", { name: "別ページの下書きを表示" });
      await toggleDraft.waitFor();
      assert.equal(await restoredFirst.isVisible(), false);
      assert.equal(await restoredCopy.isDisabled(), true);
      assert.equal(await restoredRetry.isDisabled(), true);
      await toggleDraft.evaluate(button => button.click());
      await restoredFirst.waitFor();
      assert.equal(await restoredFirst.locator(".answer-text").textContent(), "🌱");
      assert.equal(await restoredCopy.isEnabled(), true);
      assert.equal(await restoredRetry.isDisabled(), true);

      await page.bringToFront();
      await reopened.waitForFunction(() => !document.querySelector('#answerList [data-field-index="1"] .regenerate').disabled);
      assert.equal(await restoredCopy.isEnabled(), true);
      await otherPage.goto("chrome://version");
      await otherPage.bringToFront();
      await toggleDraft.waitFor();
      assert.equal(await restoredCopy.isDisabled(), true);
      await reopened.locator("#analyzeBtn").evaluate(button => button.click());
      await reopened.locator("#analysisStatus").getByText("抽出に失敗しました。前回の下書きを表示しています", { exact: true }).waitFor();
      assert.deepEqual(await reopened.evaluate(async () => (await chrome.storage.session.get("jpesDraftsV1")).jpesDraftsV1), saved);
      await toggleDraft.evaluate(button => button.click());
      assert.equal(await restoredCopy.isEnabled(), true);
      assert.equal(await restoredRetry.isDisabled(), true);

      const choicesUrl = `${origin}/choices.html`;
      await otherPage.route(choicesUrl, route => route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<label>希望地域<select><option>東京</option></select></label><div hidden><input></div>",
      }));
      await otherPage.goto(choicesUrl);
      await reopened.evaluate(() => {
        const original = callNative;
        callNative = (...args) => {
          globalThis.sentToHostForTest = true;
          return original(...args);
        };
      });
      await reopened.locator("#analyzeBtn").evaluate(button => button.click());
      await reopened.locator("#analysisStatus").getByText("生成対象の項目がありませんでした。", { exact: true }).waitFor();
      assert.equal(await reopened.evaluate(() => globalThis.sentToHostForTest), undefined);
      assert.equal(await reopened.locator("#fieldSummary").textContent(), "生成対象 0件／選択項目 1件／対象外 0件");
      assert.equal(await reopened.locator("#extractionDiagnostics").textContent(),
        "非表示のため除外した項目 1件があります（ページの構造により一部を取得できません）");
      assert.equal(await toggleDraft.count(), 0);
      assert.equal(await reopened.locator('#answerList [data-state="reference"]').isVisible(), true);
      const refreshed = await reopened.evaluate(async () => (await chrome.storage.session.get("jpesDraftsV1")).jpesDraftsV1);
      assert.equal(refreshed.sourceUrl, choicesUrl);
      assert.deepEqual(refreshed.answersSoFar, []);
      assert.deepEqual(refreshed.failures, []);
      console.log("Writing-only generation, conflicts, diagnostics, empty answer counts, copy confirmation, and session draft restoration OK");
      await checkMaterials(reopened, page);
    }
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
