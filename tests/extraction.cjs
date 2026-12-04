// CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/node_modules node tests/extraction.cjs
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const counters = [
  ["rich-counter-context", "印象に残った授業を教えてください。", null],
  ["class", "印象に残った授業を教えてください。", 100],
  ["practice", "練習方法を説明してください。", 400],
  ["book", "最近読んだ本を紹介してください。", 400],
  ["interest", "最初に興味を持った点を教えてください。", 500],
  ["optional", "任意記入欄", 80],
  ["club", "所属していたクラブを教えてください。", 50],
  ["activity", "希望する活動を記入してください。", 60],
  ["contact", "連絡先を入力してください。", 70],
  ["notes", "補足事項を記入してください。", 90],
  ["message", "担当者への伝言を記入してください。", 120],
  ["fraction", "4/10字の見出しをどう改善しますか。", null],
  ["unitless-fraction", "4/10", null],
  ["no-question", "", 150],
];

const sliceA = [
  ["remaining-empty", "志望動機", null, 100],
  ["remaining-filled", "経験を入力してください", null, null],
  ["remaining-zero", "返答", null, 0],
  ["bare-counter", "希望職種", null, 100],
  ["bare-nested", "希望の条件", null, 130],
  ["counter-descendant", "希望の部署", null, 140],
  ["bare-non-heading", "", null, 100],
  ["fraction-title", "4/10", null, null],
  ["fraction-styled", "4/10", null, null],
  ["counter-note", "自由記入欄", null, 100],
  ["available", "回答", null, 120],
  ["english", "Message", null, 1000],
  ["format", "家族構成を記入してください", null, null],
  ["part-one", "回答の前半と後半", null, null],
  ["part-two", "回答の前半と後半", null, null],
  ["example-one", "二つの例", null, null],
  ["example-two", "二つの例", null, null],
  ["after", "勤務開始日を入力してください", null, null],
  ["placeholder", "研究内容", 50, 200],
  ["placeholder-limit", "感想（200字以内）", 30, 200],
  ["priority", "学んだこと（200字以内）", 40, 200],
  ["aria-over-counter", "参加した活動（50字以上）", 50, 180],
  ["aria-counter", "見出しだけの設問", null, 220],
  ["counter-over-near", "参加した行事", 50, 100],
  ["duplicate-first", "一つ目の地域", null, 10],
  ["duplicate-second", "二つ目の地域", null, 20],
  ["duplicate-foreign", "所在地", null, null],
  ["duplicate-ambiguous", "現住所", null, null],
  ["morning", "希望する時間帯", null, null],
  ["phone", "希望する連絡方法", null, null],
  ["no-name-check", "公開に同意", null, null],
  ["no-name-radio", "未定", null, null],
  ["workplace", "勤務地", null, null],
  ["rich-role", "補足事項", null, null],
  ["rich-plain", "自由記述", null, null],
  ["private-reference", "連絡先", null, null],
  ["summary-field", "詳細の選択", null, null],
  ["evening", "別のフォーム", null, null],
  ["shadow-direct", "シャドー内の設問", null, null],
  ["local-frame", "同一オリジン", null, null],
];

async function extract(page, source) {
  await page.evaluate(() => {
    globalThis.mutations = 0;
    globalThis.lengthReads = [];
    const observer = new MutationObserver(records => { globalThis.mutations += records.length; });
    const options = { subtree: true, childList: true, attributes: true, characterData: true };
    observer.observe(document.documentElement, options);
    for (const element of document.querySelectorAll("*")) {
      if (element.shadowRoot) observer.observe(element.shadowRoot, options);
      if (element.contentDocument) observer.observe(element.contentDocument, options);
    }
    for (const { prototype } of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, HTMLOptionElement]) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
      Object.defineProperty(prototype, "value", {
        ...descriptor,
        get() {
          if (!this.id.startsWith("remaining-")) throw new Error("Unexpected field value read");
          return {
            get length() {
              const id = this.field.id;
              globalThis.lengthReads.push(id);
              return descriptor.get.call(this.field).length;
            },
            field: this,
            toString() { throw new Error("Unexpected field value coercion"); },
          };
        },
      });
    }
    for (const [element, property] of [
      [HTMLInputElement, "checked"],
      [HTMLSelectElement, "selectedIndex"],
      [HTMLOptionElement, "selected"],
    ]) {
      Object.defineProperty(element.prototype, property, {
        get() { throw new Error("Unexpected selection state read"); },
      });
    }
  });
  const result = await page.evaluate(source);
  assert.equal(await page.evaluate(() => globalThis.mutations), 0);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|"(?:value|checked|selected)"/);
  return result;
}

async function main() {
  const source = await readFile(join(__dirname, "../smart-formfilled-chrome/content.js"), "utf8");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(__dirname, "fixtures/counters.html")).href);
    const previous = await extract(page, source);
    assert.deepEqual(previous.fields.map(({ id, question, length }) => [id, question, length.max]), counters);
    assert.deepEqual(previous.fields.find(field => field.id === "practice").length.requirements,
      ["450文字以内", "入力文字数 0 / 400"]);
    assert.ok(previous.fields.every(({ length }) => length.min === null));
    assert.deepEqual(previous.diagnostics, { crossOriginFrames: 0, skippedHidden: 0 });

    const url = "http://extraction.test/form.html";
    await page.route(url, route => route.fulfill({ path: join(__dirname, "fixtures/extraction-slice-a.html") }));
    await page.route("http://other.extraction.test/form.html", route => route.fulfill({
      contentType: "text/html",
      body: '<label>別オリジン <textarea id="other-frame">PRIVATE_FRAME</textarea></label>',
    }));
    await page.goto(url);
    const { fields, diagnostics } = await extract(page, source);
    assert.deepEqual(fields.map(({ id, question, length }) => [id, question, length.min, length.max]), sliceA);
    assert.deepEqual(fields.map(({ index }) => index), sliceA.map((_, i) => i + 1));
    assert.deepEqual(diagnostics, { crossOriginFrames: 1, skippedHidden: 5 });
    assert.deepEqual(await page.evaluate(() => globalThis.lengthReads),
      ["remaining-empty", "remaining-filled", "remaining-zero"]);
    const byId = Object.fromEntries(fields.map(field => [field.id, field]));
    assert.deepEqual(byId["remaining-filled"].length.requirements, ["あと70字入力できます"]);
    assert.deepEqual(byId["fraction-title"].length.requirements, []);
    assert.equal(byId["counter-note"].description, "全角文字のみ入力してください。");
    assert.equal(byId.format.description, "全角で入力してください。 改行せずに入力してください。");
    assert.equal(byId.priority.description, "40字以上 句読点を含めてください。 30字以内");
    assert.equal(byId.priority.maxLength, 250);
    assert.equal(byId["aria-over-counter"].description, "70字以上、180字以内");
    assert.equal(byId["duplicate-foreign"].description, "");
    assert.equal(byId.placeholder.questionSource, "placeholder");
    assert.equal(byId.placeholder.placeholder, "研究内容（５０字以上、２００字以内）");
    assert.equal(byId.after.questionSource, undefined);
    assert.equal(byId["part-one"].name, "first");
    assert.equal(byId["part-two"].name, "second");
    for (const [id, type, options] of [
      ["morning", "radio-group", ["午前", "午後"]],
      ["evening", "radio-group", ["夜"]],
      ["phone", "checkbox-group", ["電話", "メール"]],
      ["no-name-check", "checkbox", undefined],
      ["no-name-radio", "radio", undefined],
      ["workplace", "select", ["その他", "東日本", "西日本"]],
      ["rich-role", "richtext", undefined],
      ["rich-plain", "richtext", undefined],
    ]) assert.deepEqual([byId[id].type, byId[id].options], [type, options], id);

    await page.goto(pathToFileURL(join(__dirname, "fixtures/extraction-choice-fallback.html")).href);
    const fallback = await extract(page, source);
    assert.deepEqual(fallback.fields.map(({ index, id, type, question, options = [] }) =>
      [index, id, type, question, ...options]), [
      [1, "monday", "checkbox-group", "参加できる曜日", "月曜", "水曜", "金曜"],
      [4, "before-writing", "radio", "追加連絡"],
      [5, "writing", "textarea", "追加連絡"],
      [6, "after-writing", "radio", "追加連絡"],
      [7, "mixed-radio", "radio", "希望する連絡方法"],
      [8, "mixed-check", "checkbox", "希望する連絡方法"],
      [9, "different-first", "checkbox", "担当する企画A"],
      [10, "different-second", "checkbox", "担当する企画Ａ"],
      [11, "empty-first", "radio", ""],
      [12, "empty-second", "radio", ""],
      [13, "form-first", "checkbox", "公開範囲"],
      [14, "form-second", "checkbox", "公開範囲"],
      [15, "no-form", "checkbox", "公開範囲"],
      [16, "unnamed-morning", "radio-group", "希望する時間帯", "午前", "午後"],
      [18, "aria-paper", "checkbox-group", "通知方法", "書面", "メール"],
      [20, "before-named-group", "checkbox", "希望する会場"],
      [21, "named-group", "checkbox-group", "希望する会場", "会場一", "会場二"],
      [22, "after-named-group", "checkbox", "希望する会場"],
    ]);
    const count = previous.fields.length + fields.length + fallback.fields.length;
    console.log(`Extraction: ${count} fields, expected questions, limits, models and diagnostics, no DOM mutations`);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
