const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { endianness, tmpdir } = require("node:os");
const { delimiter, join, resolve } = require("node:path");

const host = resolve(__dirname, "../native-host/host.cjs");
const order = endianness();
const field = {
  index: 2, type: "textarea", question: "活動について教えてください", name: "activity", id: "",
  placeholder: "", maxLength: 80, length: { min: 50, max: null, requirements: ["50字以上"] },
  value: "PRIVATE_DO_NOT_FORWARD",
};

async function exchange(env, request, nodeArgs = []) {
  const child = spawn(process.execPath, [...nodeArgs, host], {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const input = Buffer.from(JSON.stringify(request));
  const header = Buffer.alloc(4);
  header[`writeUInt32${order}`](input.length);
  // Deliver the header and payload separately to exercise fragmented framing.
  child.stdin.write(header.subarray(0, 2));
  child.stdin.end(Buffer.concat([header.subarray(2), input]));
  const timeout = setTimeout(() => child.kill(), 15_000);
  try {
    const chunks = [];
    for await (const chunk of child.stdout) chunks.push(chunk);
    assert.equal(await exited, 0);
    const output = Buffer.concat(chunks);
    const messages = [];
    for (let offset = 0; offset < output.length;) {
      const length = output[`readUInt32${order}`](offset);
      const next = offset + 4 + length;
      assert.ok(next <= output.length);
      messages.push(JSON.parse(output.toString("utf8", offset + 4, next)));
      offset = next;
    }
    return messages;
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const temp = await mkdtemp(join(tmpdir(), "jp-es-native-tests-"));
  try {
    const missing = join(temp, "missing");
    const bin = join(temp, "bin");
    await mkdir(missing);
    await mkdir(bin);
    const executable = join(bin, "codex");
    await writeFile(executable, await readFile(join(__dirname, "mock-codex.cjs")), { mode: 0o700 });
    const env = { ...process.env, HOME: temp, XDG_STATE_HOME: temp };
    const missingCLI = { ...env, PATH: missing };
    const mockCLI = { ...env, PATH: [bin, process.env.PATH].join(delimiter) };
    const log = process.platform === "darwin"
      ? join(temp, "Library", "Logs", "JP-ES-Assistant", "host.log")
      : join(temp, "jp-es-assistant", "host.log");

    const [noCodex] = await exchange(missingCLI, { type: "ping" });
    assert.equal(noCodex.codexAvailable, false);
    assert.equal(noCodex.loggedIn, null);
    assert.equal(noCodex.error.code, "CODEX_UNAVAILABLE");
    for (const [login, loggedIn] of [["chatgpt", true], ["api-key", true], ["logged-out", false], ["unknown", null]]) {
      const reply = await exchange({ ...mockCLI, JP_ES_MOCK_LOGIN: login }, { type: "ping" });
      assert.deepEqual(reply, [{ codexAvailable: true, loggedIn }]);
    }
    const [badRequest] = await exchange(mockCLI, { fields: [], materials: [] });
    assert.equal(badRequest.error.code, "INVALID_REQUEST");
    const request = body => ({ fields: [field], materials: [{ title: "経験", body }] });
    for (const body of ["invalid model JSON", "unknown reference"]) {
      const [status, batch, invalid] = await exchange(mockCLI, request(body));
      assert.deepEqual(status, { status: "generating", elapsedSeconds: 0, batch: 1, totalBatches: 1 });
      assert.equal(invalid.error.code, "INVALID_OUTPUT");
      assert.deepEqual(batch, {
        status: "batch", batch: 1, totalBatches: 1, failure: { fieldIndices: [field.index], error: invalid.error },
      });
    }
    const blankFields = Array.from({ length: 5 }, (_, i) => ({ ...field, index: i + 1 }));
    const [, mixedBlank, blankDone] = await exchange(mockCLI, {
      ...request("blank slot fixture"), fields: blankFields,
    });
    assert.deepEqual(mixedBlank.answers, [
      { fieldIndex: 1, text: "試験", charCount: 2, materialRefs: ["経験"], note: "" },
      { fieldIndex: 2, text: "", charCount: 0, materialRefs: [], note: "回答本文がありません。素材と設問の条件を確認してください。" },
      { fieldIndex: 3, text: "", charCount: 0, materialRefs: [], note: "関連する素材がありません。" },
    ]);
    assert.deepEqual(mixedBlank.failure.fieldIndices, [4, 5]);
    assert.equal(mixedBlank.failure.error.code, "INVALID_OUTPUT");
    assert.deepEqual(blankDone, { status: "done", answered: 3, nonblank: 1, failures: [mixedBlank.failure] });
    const [, allBlank, allBlankDone] = await exchange(mockCLI, request("all blank fixture"));
    assert.equal(allBlank.answers[0].note, "素材が不足しています。");
    assert.deepEqual(allBlankDone, { status: "done", answered: 1, nonblank: 0, failures: [] });

    const [status, result, generated] = await exchange(mockCLI, request("活動の素材"));
    assert.deepEqual(status, { status: "generating", elapsedSeconds: 0, batch: 1, totalBatches: 1 });
    assert.deepEqual(result, {
      status: "batch", batch: 1, totalBatches: 1,
      answers: [{ fieldIndex: field.index, text: "再生成した回答", charCount: 7, materialRefs: ["経験"], note: "" }],
    });
    assert.deepEqual(generated, { status: "done", answered: 1, nonblank: 1, failures: [] });
    const unicode = await exchange(mockCLI, request("unicode count"));
    assert.equal(unicode[1].answers[0].text.length, 4);
    assert.equal(unicode[1].answers[0].charCount, 3);
    assert.deepEqual(unicode.at(-1), { status: "done", answered: 1, nonblank: 1, failures: [] });
    const custom = await exchange(mockCLI, { ...request("custom options"), model: "gpt-6.2-sol", effort: "low" });
    assert.equal(custom[1].answers.length, 1);
    assert.deepEqual(custom.at(-1), { status: "done", answered: 1, nonblank: 1, failures: [] });
    const unavailable = await exchange(mockCLI, { ...request("model unavailable"), model: "gpt-6.2-astra" });
    assert.match(unavailable.at(-1).error.message, /^The 'gpt-6\.2-astra' model is not supported when using Codex with a ChatGPT account\./);
    for (const options of [{ model: "gpt-6.2-sol & echo ignored" }, { effort: "unknown" }]) {
      assert.equal((await exchange(mockCLI, { ...request("活動の素材"), ...options }))[0].error.code, "INVALID_REQUEST");
    }

    const batchFields = Array.from({ length: 70 }, (_, i) => ({ ...field, index: i + 1 }));
    const described = await exchange(mockCLI, {
      ...request("description fixture"),
      fields: [{
        ...batchFields[0], description: "チームでの役割を含めてください。", options: ["A", "B"], questionSource: "placeholder",
      }, batchFields[1]],
    });
    assert.deepEqual(described.at(-1), { status: "done", answered: 2, nonblank: 2, failures: [] });
    for (const fieldData of [{ description: 1 }, { options: "A" }, { options: ["A", 1] }, { questionSource: null }]) {
      const invalid = await exchange(mockCLI, { ...request("活動の素材"), fields: [{ ...field, ...fieldData }] });
      assert.equal(invalid[0].error.code, "INVALID_REQUEST");
    }
    const duplicate = await exchange(mockCLI, { ...request("活動の素材"), fields: [field, field] });
    assert.equal(duplicate[0].error.code, "INVALID_REQUEST");

    const validAnswer = index => ({
      fieldIndex: index, text: `回答 ${index}🌱`, charCount: 5, materialRefs: ["経験"], note: "",
    });
    for (const defect of ["text", "note", "refs shape", "refs title", "unknown index", "duplicate index", "missing"]) {
      const [progress, batch, done] = await exchange(mockCLI, {
        ...request(`partial answer: ${defect}`), fields: batchFields.slice(0, 3),
      });
      assert.deepEqual(progress, { status: "generating", elapsedSeconds: 0, batch: 1, totalBatches: 1 }, defect);
      assert.equal(batch.failure.error.code, "INVALID_OUTPUT", defect);
      assert.deepEqual(batch, {
        status: "batch", batch: 1, totalBatches: 1, answers: [validAnswer(1), validAnswer(3)],
        failure: { fieldIndices: [2], error: batch.failure.error },
      }, defect);
      assert.deepEqual(done, { status: "done", answered: 2, nonblank: 2, failures: [batch.failure] }, defect);
    }
    const noneValid = await exchange(mockCLI, {
      ...request("invalid model JSON"), fields: batchFields.slice(0, 9),
    });
    const twoFailures = noneValid.filter(({ status }) => status === "batch").map(({ failure }) => failure);
    assert.deepEqual(twoFailures.map(({ fieldIndices }) => fieldIndices.length), [8, 1]);
    assert.deepEqual(noneValid.at(-1), { status: "done", answered: 0, nonblank: 0, failures: twoFailures });
    const [, extraIndex, extraIndexDone] = await exchange(mockCLI, {
      ...request("partial answer: extra index"), fields: batchFields.slice(0, 3),
    });
    assert.deepEqual(extraIndex, { status: "batch", batch: 1, totalBatches: 1, answers: [1, 2, 3].map(validAnswer) });
    assert.deepEqual(extraIndexDone, { status: "done", answered: 3, nonblank: 3, failures: [] });

    const large = await exchange(mockCLI, { ...request("large answers"), fields: batchFields.slice(0, 24) });
    assert.deepEqual(large.map(({ status }) => status), ["generating", "batch", "generating", "batch", "generating", "batch", "done"]);
    const largeBatches = large.filter(({ status }) => status === "batch");
    assert.deepEqual(largeBatches.map(({ batch, totalBatches, answers }) => [batch, totalBatches, answers.length]),
      [[1, 3, 8], [2, 3, 8], [3, 3, 8]]);
    const largeAnswers = largeBatches.flatMap(({ answers }) => answers);
    assert.deepEqual(largeAnswers.map(({ fieldIndex }) => fieldIndex), batchFields.slice(0, 24).map(({ index }) => index));
    assert.ok(largeAnswers.every(({ text, charCount }) => text === "文".repeat(18_000) && charCount === 18_000));
    assert.ok(Buffer.byteLength(JSON.stringify({ answers: largeAnswers })) > 1024 * 1024);
    assert.deepEqual(large.at(-1), { status: "done", answered: 24, nonblank: 24, failures: [] });
    assert.ok(Buffer.byteLength(JSON.stringify(large.at(-1))) < 100);

    const messages = await exchange(mockCLI, {
      fields: batchFields, materials: Array.from({ length: 32 }, (_, i) => ({ title: `素材 ${i + 1}`, body: "batch fixture" })),
    });
    assert.deepEqual(messages.slice(0, -1).map(({ status, batch, totalBatches }) => [status, batch, totalBatches]),
      Array.from({ length: 9 }, (_, i) => [["generating", i + 1, 9], ["batch", i + 1, 9]]).flat());
    const streamed = messages.filter(({ status }) => status === "batch");
    assert.deepEqual(streamed[1].failure.fieldIndices, batchFields.slice(8, 16).map(({ index }) => index));
    assert.match(streamed[1].failure.error.message, /ERROR: network error/);
    assert.deepEqual(streamed.flatMap(({ answers = [] }) => answers),
      batchFields.filter(({ index }) => index < 9 || index > 16).map(({ index }) => ({
        fieldIndex: index, text: `回答 ${index}`, charCount: [...`回答 ${index}`].length,
        materialRefs: [`素材 ${Math.ceil(index / 8)}`], note: "",
      })));
    assert.deepEqual(messages.at(-1), { status: "done", answered: 62, nonblank: 62, failures: [streamed[1].failure] });

    // Speed up only the production timers under test, without adding host configuration.
    const timers = join(temp, "timers.cjs");
    await writeFile(timers, `
const { setTimeout, setInterval } = globalThis;
globalThis.setTimeout = (fn, delay, ...args) => setTimeout(fn, { 5000: 200, 600000: 1500 }[delay] ?? delay, ...args);
globalThis.setInterval = (fn, delay, ...args) => setInterval(fn, delay === 30000 ? 250 : delay, ...args);
`);
    const hangingOutput = `printf '%s\\n' '{"type":"turn.started"}' '{"type":"item.completed","item":{"text":"PRIVATE_ANSWER"}}'
printf '%s\\n' 'Reading prompt from stdin...' '${"x".repeat(4_200)}' >&2
printf '%s\\n' 'ERROR: failed to connect PRIVATE_MATERIAL' 'WARN: PRIVATE_QUESTION' >&2
printf '%s\\n' 'ERROR: stream disconnected before completion token=PRIVATE_TOKEN' >&2
sleep 60
`;
    await writeFile(executable, "#!/bin/sh\n" + hangingOutput);
    const [slow] = await exchange(mockCLI, { type: "ping" }, ["--require", timers]);
    assert.equal(slow.codexAvailable, false);
    assert.equal(slow.loggedIn, null);
    assert.equal(slow.error.code, "CODEX_TIMEOUT");
    await writeFile(executable, `#!/bin/sh
if [ "$1" = "--version" ]; then
  printf '%s\\n' 'codex-cli 0.0.0'
  exit 0
fi
${hangingOutput}`);
    const slowLogin = await exchange(mockCLI, { type: "ping" }, ["--require", timers]);
    assert.deepEqual(slowLogin, [{ codexAvailable: true, loggedIn: null }]);
    const timedOut = await exchange(mockCLI, {
      fields: [{ ...field, question: "PRIVATE_QUESTION" }],
      materials: [{ title: "PRIVATE_TITLE", body: "PRIVATE_MATERIAL" }],
    }, ["--require", timers]);
    const failure = timedOut.pop().error;
    assert.equal(failure.code, "CODEX_TIMEOUT");
    assert.match(failure.message, /600 秒.*stderr: .*stream disconnected before completion/);
    assert.doesNotMatch(failure.message, /PRIVATE_/);
    assert.equal(timedOut.pop().failure.error.code, "CODEX_TIMEOUT");
    assert.ok(timedOut.every(message => message.status === "generating"));
    assert.equal(timedOut[0].elapsedSeconds, 0);
    assert.ok(timedOut.some(({ elapsedSeconds }) => elapsedSeconds > 0));

    const logText = await readFile(log, "utf8");
    assert.doesNotMatch(logText, /PRIVATE_|活動について|活動の素材/);
    const entries = logText.trimEnd().split("\n").map(JSON.parse);
    const probes = entries.filter(({ args }) => args[0] === "login");
    assert.equal(probes.length, 5);
    assert.ok(probes.every(({ stdoutTail, stderrTail, timeoutMs }) => stdoutTail === "" && stderrTail === "" && timeoutMs === 5_000));
    assert.equal(probes.at(-1).errorCode, "CODEX_TIMEOUT");
    const entry = entries.at(-1);
    assert.ok(Number.isFinite(Date.parse(entry.timestamp)));
    assert.equal(entry.args[0], "exec");
    assert.equal(entry.timeoutMs, 600_000);
    assert.ok(entry.durationMs >= 1_500);
    assert.equal(entry.errorCode, "CODEX_TIMEOUT");
    assert.equal(entry.exitCode, null);
    assert.equal(entry.signal, "SIGKILL");
    assert.equal(entry.fieldCount, 1);
    assert.equal(entry.materialCount, 1);
    assert.ok(entry.stderrBytes > 4_096);
    assert.ok(Buffer.byteLength(entry.stderrTail) <= 4_096);
    assert.doesNotMatch(entry.stderrTail, /Reading prompt from stdin/);
    assert.match(entry.stderrTail, /ERROR: failed to connect/);
    assert.match(entry.stderrTail, /stream disconnected before completion/);
    assert.equal(entry.stdoutTail, "turn.started");
    console.log("Native framing, prompts, overrides, 70-field batch messages, ping, validation, timeout, heartbeats and redacted logs OK");
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
