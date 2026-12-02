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
    assert.equal(noCodex.error.code, "CODEX_UNAVAILABLE");
    assert.deepEqual(await exchange(mockCLI, { type: "ping" }), [{ codexAvailable: true }]);
    const [badRequest] = await exchange(mockCLI, { fields: [], materials: [] });
    assert.equal(badRequest.error.code, "INVALID_REQUEST");
    const request = body => ({ fields: [field], materials: [{ title: "経験", body }] });
    for (const body of ["invalid model JSON", "unknown reference"]) {
      const [status, invalid] = await exchange(mockCLI, request(body));
      assert.deepEqual(status, { status: "generating", elapsedSeconds: 0, batch: 1, totalBatches: 1 });
      assert.equal(invalid.error.code, "INVALID_OUTPUT");
    }
    const [status, generated] = await exchange(mockCLI, request("活動の素材"));
    assert.deepEqual(status, { status: "generating", elapsedSeconds: 0, batch: 1, totalBatches: 1 });
    assert.equal(generated.answers[0].fieldIndex, field.index);
    assert.deepEqual(generated.answers[0].materialRefs, ["経験"]);

    // Speed up only the production timers under test, without adding host configuration.
    const timers = join(temp, "timers.cjs");
    await writeFile(timers, `
const { setTimeout, setInterval } = globalThis;
globalThis.setTimeout = (fn, delay, ...args) => setTimeout(fn, { 5000: 200, 600000: 1500 }[delay] ?? delay, ...args);
globalThis.setInterval = (fn, delay, ...args) => setInterval(fn, delay === 30000 ? 250 : delay, ...args);
`);
    await writeFile(executable, `#!/bin/sh
printf '%s\\n' '{"type":"turn.started"}' '{"type":"item.completed","item":{"text":"PRIVATE_ANSWER"}}'
printf '%s\\n' 'Reading prompt from stdin...' '${"x".repeat(4_200)}' >&2
printf '%s\\n' 'ERROR: failed to connect PRIVATE_MATERIAL' 'WARN: PRIVATE_QUESTION' >&2
printf '%s\\n' 'ERROR: stream disconnected before completion token=PRIVATE_TOKEN' >&2
sleep 60
`);
    const [slow] = await exchange(mockCLI, { type: "ping" }, ["--require", timers]);
    assert.equal(slow.codexAvailable, false);
    assert.equal(slow.error.code, "CODEX_TIMEOUT");
    const timedOut = await exchange(mockCLI, {
      fields: [{ ...field, question: "PRIVATE_QUESTION" }],
      materials: [{ title: "PRIVATE_TITLE", body: "PRIVATE_MATERIAL" }],
    }, ["--require", timers]);
    const failure = timedOut.pop().error;
    assert.equal(failure.code, "CODEX_TIMEOUT");
    assert.match(failure.message, /600 秒.*stderr: .*stream disconnected before completion/);
    assert.doesNotMatch(failure.message, /PRIVATE_/);
    assert.ok(timedOut.every(message => message.status === "generating"));
    assert.equal(timedOut[0].elapsedSeconds, 0);
    assert.ok(timedOut.some(({ elapsedSeconds }) => elapsedSeconds > 0));

    const logText = await readFile(log, "utf8");
    assert.doesNotMatch(logText, /PRIVATE_|活動について|活動の素材/);
    const entry = logText.trimEnd().split("\n").map(JSON.parse).at(-1);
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
    console.log("Native framing, structural projection, ping, schema rejection, timeout, heartbeats and redacted logs OK");
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
