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

async function exchange(path, request) {
  const child = spawn(process.execPath, [host], {
    env: { ...process.env, PATH: path },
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
    const mockedPath = [bin, process.env.PATH].join(delimiter);

    const [noCodex] = await exchange(missing, { type: "ping" });
    assert.equal(noCodex.codexAvailable, false);
    assert.equal(noCodex.error.code, "CODEX_UNAVAILABLE");
    assert.deepEqual(await exchange(mockedPath, { type: "ping" }), [{ codexAvailable: true }]);
    const [badRequest] = await exchange(mockedPath, { fields: [], materials: [] });
    assert.equal(badRequest.error.code, "INVALID_REQUEST");
    const request = body => ({ fields: [field], materials: [{ title: "経験", body }] });
    for (const body of ["invalid model JSON", "unknown reference"]) {
      const [status, invalid] = await exchange(mockedPath, request(body));
      assert.deepEqual(status, { status: "generating" });
      assert.equal(invalid.error.code, "INVALID_OUTPUT");
    }
    const [status, generated] = await exchange(mockedPath, request("活動の素材"));
    assert.deepEqual(status, { status: "generating" });
    assert.equal(generated.answers[0].fieldIndex, field.index);
    assert.deepEqual(generated.answers[0].materialRefs, ["経験"]);

    await writeFile(executable, "#!/usr/bin/env node\nsetTimeout(() => {}, 60_000);\n");
    const [slow] = await exchange(mockedPath, { type: "ping" });
    assert.equal(slow.codexAvailable, false);
    assert.equal(slow.error.code, "CODEX_TIMEOUT");
    console.log("Native framing, structural projection, ping, missing CLI, timeout and schema rejection OK");
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
