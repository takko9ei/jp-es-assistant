#!/usr/bin/env node
const assert = require("node:assert/strict");
const { writeFileSync } = require("node:fs");

if (process.argv[2] === "--version") {
  console.log("codex-cli 0.0.0");
} else {
  assert.equal(process.argv[2], "exec");
  process.stdin.setEncoding("utf8");
  let prompt = "";
  process.stdin.on("data", data => { prompt += data; });
  process.stdin.on("end", () => {
    assert.doesNotMatch(prompt, /PRIVATE_|"value":/);
    const request = JSON.parse(prompt.split("参照データ（JSON）:\n").at(-1));
    assert.ok(request.fields.length <= 8);
    if (request.materials.some(({ body }) => body === "batch fixture")) {
      assert.equal(request.materials.length, 32);
      if (request.fields.length > 1 && request.fields[0].index === 9) {
        setTimeout(() => {
          console.error("ERROR: network error");
          process.exitCode = 17;
        }, 600);
        return;
      }
      const answers = request.fields.map(({ index }) => ({
        fieldIndex: index, text: `回答 ${index}`, charCount: 0, materialRefs: [request.materials.at(-1).title], note: "",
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
    const textByIndex = ["試験用", "作".repeat(401), "研".repeat(199), ""];
    const answers = request.fields.map(({ index }) => {
      const text = request.fields.length === 1 ? "再生成した回答" : textByIndex[index - 1];
      return {
        fieldIndex: index,
        text,
        charCount: 0, // Deliberately incorrect; the panel must count for itself.
        materialRefs: text ? [request.materials[0].title] : [],
        note: text ? "" : "素材がありません。",
      };
    });
    writeFileSync("answer.json", JSON.stringify({ answers }));
  });
}
