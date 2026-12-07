#!/usr/bin/env node
const assert = require("node:assert/strict");
const { existsSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const defaultArgs = [
  "exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
  "--disable", "shell_tool", "--disable", "apps", "-c", "web_search=disabled",
  "--json", "--output-schema", "schema.json", "--output-last-message", "answer.json", "-",
];

function verifyArgs(overrides = []) {
  const json = defaultArgs.indexOf("--json");
  assert.deepEqual(process.argv.slice(2), [...defaultArgs.slice(0, json), ...overrides, ...defaultArgs.slice(json)]);
}

async function waitForTest(batch) {
  const gate = process.env.JP_ES_MOCK_BATCH_GATE;
  if (!gate || ![2, 3].includes(batch)) return;
  const deadline = Date.now() + 10_000;
  while (!existsSync(join(gate, `release-${batch}`))) {
    if (Date.now() >= deadline) throw new Error("Browser test did not release the batch");
    await delay(25);
  }
}

if (process.argv[2] === "--version") {
  console.log("codex-cli 0.0.0");
} else if (process.argv[2] === "login") {
  assert.deepEqual(process.argv.slice(2), ["login", "status"]);
  const loggedOutFile = process.env.JP_ES_MOCK_LOGGED_OUT_FILE;
  const login = process.env.JP_ES_MOCK_LOGIN;
  if (login === "logged-out" || (loggedOutFile && existsSync(loggedOutFile))) {
    console.log("Not logged in");
    process.exitCode = 1;
  } else if (login === "unknown") {
    console.error("Error checking login status: PRIVATE_LOGIN_ERROR");
    console.log('{"type":"turn.started"}');
    process.exitCode = 1;
  } else if (login === "api-key") {
    console.error("API key configured - PRIVATE_KEY_FRAGMENT");
    console.error("Authentication is checked when you send a request.");
  } else {
    console.error("Logged in using ChatGPT");
  }
} else {
  assert.equal(process.argv[2], "exec");
  process.stdin.setEncoding("utf8");
  let prompt = "";
  process.stdin.on("data", data => { prompt += data; });
  process.stdin.on("end", async () => {
    assert.doesNotMatch(prompt, /PRIVATE_|"value":/);
    assert.match(prompt, /STAR（状況→課題→行動→結果）/);
    assert.match(prompt, /PREP（結論→理由→具体例→結論）/);
    assert.match(prompt, /推敲.*冗長.*主述.*一文.*繰り返し/);
    assert.match(prompt, /description は設問の補足説明であり、条件として扱うこと。/);
    const request = JSON.parse(prompt.split("参照データ（JSON）:\n").at(-1));
    assert.ok(request.fields.length <= 8);
    assert.ok(request.fields.every(({ description }) => typeof description === "string"));
    if (request.materials.some(({ body }) => body === "model unavailable")) {
      verifyArgs(["-m", "gpt-6.2-astra"]);
      console.log(JSON.stringify({
        type: "turn.failed",
        error: { message: "The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account." },
      }));
      process.exitCode = 1;
      return;
    }
    if (request.materials.some(({ body }) => body === "batch fixture")) {
      assert.equal(request.materials.length, 32);
      const batch = Math.ceil(request.fields[0].index / 8);
      const continuity = prompt.match(/前のバッチで使用した素材の title 一覧（JSON）: (.*)。同一エピソードを別欄で再利用しない。再利用が避けられない場合は角度を変える。/);
      if (batch > 1 && request.fields.length > 1) {
        const previous = request.materials.slice(0, batch - 1).filter((_, i) => i !== 1).map(({ title }) => title);
        assert.deepEqual(JSON.parse(continuity?.[1]), previous);
      } else assert.equal(continuity, null);
      verifyArgs(process.env.JP_ES_MOCK_BATCH_GATE ? ["-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=high"] : []);
      if (request.fields.length > 1) await waitForTest(batch);
      if (request.fields.length > 1 && batch === 2) {
        console.error("ERROR: network error");
        process.exitCode = 17;
        return;
      }
      const answers = request.fields.map(({ index }) => ({
        fieldIndex: index, text: `回答 ${index}`, charCount: 0, materialRefs: [request.materials[batch - 1].title], note: "",
      }));
      writeFileSync("answer.json", JSON.stringify({ answers: answers.reverse() }));
      return;
    }
    if (request.materials.some(({ body }) => body === "invalid model JSON")) {
      writeFileSync("answer.json", "invalid JSON");
      return;
    }
    if (request.materials.some(({ body }) => body === "unknown reference")) {
      writeFileSync("answer.json", JSON.stringify({ answers: request.fields.map(({ index }) => ({
        fieldIndex: index, text: "試験", charCount: 2, materialRefs: ["不明"], note: "",
      })) }));
      return;
    }
    if (request.materials.some(({ body }) => body === "description fixture")) {
      const [described, legacy] = request.fields;
      assert.equal(described.description, "チームでの役割を含めてください。");
      assert.equal(legacy.description, "");
    }
    const blankFixture = request.materials[0].body;
    if (blankFixture === "blank slot fixture" || blankFixture === "all blank fixture") {
      const title = request.materials[0].title;
      const items = blankFixture === "all blank fixture"
        ? [["", [], "素材が不足しています。"]]
        : [["試験", [title], ""], [" \n　", [title], " "], ["", [title], "関連する素材がありません。"], ["", ["未知の参照"], ""]];
      const answers = request.fields.flatMap(({ index }, i) => items[i]
        ? [{ fieldIndex: index, text: items[i][0], materialRefs: items[i][1], note: items[i][2], charCount: 999 }] : []);
      writeFileSync("answer.json", JSON.stringify({ answers }));
      return;
    }
    if (request.materials.some(({ body }) => body === "large answers")) {
      const answers = request.fields.map(({ index }) => ({
        fieldIndex: index, text: "文".repeat(18_000), charCount: 0, materialRefs: [], note: "",
      }));
      writeFileSync("answer.json", JSON.stringify({ answers }));
      return;
    }
    if (request.materials.some(({ body }) => body === "slice c fixture")) {
      assert.deepEqual(request.fields.map(({ index, type }) => [index, type]),
        [[1, "textarea"], [2, "text"], [9, "richtext"]]);
      const textByIndex = { 1: "🌱", 2: "", 9: "本文" };
      const answers = request.fields.map(({ index }) => ({
        fieldIndex: index, text: index === 2 ? " \n　" : textByIndex[index], charCount: 0,
        materialRefs: index === 2 ? [request.materials[0].title] : [], note: "",
      }));
      writeFileSync("answer.json", JSON.stringify({ answers }));
      return;
    }
    const duplicateMaterials = request.materials.filter(({ title }) => title.startsWith("duplicate.md › "));
    if (duplicateMaterials.length) {
      assert.deepEqual(duplicateMaterials.map(({ title }) => title), [
        "duplicate.md › 経験 <img src=x>", "duplicate.md › 経験 <img src=x>（2）",
      ]);
      const answers = request.fields.map(({ index }) => ({
        fieldIndex: index, text: duplicateMaterials[index - 1].body, charCount: 0,
        materialRefs: [duplicateMaterials[index - 1].title], note: "",
      }));
      writeFileSync("answer.json", JSON.stringify({ answers }));
      return;
    }
    const defect = request.materials.find(({ body }) => body.startsWith("partial answer: "))?.body.slice("partial answer: ".length);
    if (defect) {
      const [first, defective, last] = request.fields.map(({ index }) => ({
        fieldIndex: index, text: `回答 ${index}🌱`, charCount: 0, materialRefs: [request.materials[0].title], note: "",
      }));
      delete first.note;
      first.extra = "PRIVATE_EXTRA_ANSWER_KEY";
      first.charCount = "ignored";
      delete last.charCount;
      const answers = [last, defective, first];
      switch (defect) {
        case "text": defective.text = 42; break;
        case "note": defective.note = null; break;
        case "refs shape": defective.materialRefs = request.materials[0].title; break;
        case "refs title": defective.materialRefs.push("不明"); break;
        case "unknown index": defective.fieldIndex = 999; break;
        case "duplicate index": answers.push({ ...defective }); break;
        case "missing": answers.splice(1, 1); break;
        case "extra index": answers.push({ ...defective, fieldIndex: 999 }); break;
        default: assert.fail(`Unknown mock defect: ${defect}`);
      }
      writeFileSync("answer.json", JSON.stringify({ answers }));
      return;
    }
    verifyArgs(request.materials.some(({ body }) => body === "custom options")
      ? ["-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=low"] : []);
    const textByIndex = ["試験用", "作".repeat(401), "研".repeat(199), ""];
    const single = request.materials.some(({ body }) => body === "unicode count") ? "試験🌱" : "再生成した回答";
    const answers = request.fields.map(({ index }) => {
      const text = request.fields.length === 1 ? single : textByIndex[index - 1];
      return {
        fieldIndex: index,
        text,
        charCount: 0, // Deliberately incorrect; the host must count code points.
        materialRefs: text ? [request.materials[0].title] : [],
        note: text ? "" : "素材がありません。",
      };
    });
    writeFileSync("answer.json", JSON.stringify({ answers }));
  });
}
