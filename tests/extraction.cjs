// CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/node_modules node tests/extraction.cjs
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const expected = [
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

async function main() {
  const source = await readFile(join(__dirname, "../smart-formfilled-chrome/content.js"), "utf8");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(__dirname, "fixtures/counters.html")).href);
    await page.evaluate(() => {
      globalThis.mutations = 0;
      new MutationObserver(records => { globalThis.mutations += records.length; })
        .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const fields = await page.evaluate(source);
    assert.deepEqual(fields.map(({ id, question, length }) => [id, question, length.max]), expected);
    assert.deepEqual(fields[1].length.requirements, ["450文字以内", "入力文字数 0 / 400"]);
    assert.ok(fields.every(({ length }) => length.min === null));
    assert.equal(await page.evaluate(() => globalThis.mutations), 0);
    console.log(`Counter extraction: ${fields.length} fields, expected questions and limits, no DOM mutations`);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
