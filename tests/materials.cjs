const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "../smart-formfilled-chrome/materials.js"), "utf8");
const setup = new Function("document", "chrome", "window", `${source}
  return { parseMarkdownMaterials, getMaterialBlocks, materialsReady, materials };
`);
const element = { addEventListener() {}, replaceChildren() {}, append() {} };
const document = { getElementById: () => element, createElement: () => ({}) };
const chrome = { storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } } };

async function main() {
  const { parseMarkdownMaterials, getMaterialBlocks, materialsReady, materials } =
    setup(document, chrome, new EventTarget());
  await materialsReady;

  const openFence = parseMarkdownMaterials("## A\nbody\n````md\n```\n~~~\n## B\ninside");
  assert.deepEqual(openFence.blocks, [{ headingPath: ["A"], body: "body\n````md\n```\n~~~\n## B\ninside" }]);
  assert.deepEqual(openFence.warnings, ["閉じられていないコードフェンスがあります。残り全体が1ブロックとして取り込まれました"]);
  const closedFence = parseMarkdownMaterials("## A\n~~~md\n## literal\n~~~~\n## B\nafter");
  assert.deepEqual(closedFence, {
    blocks: [{ headingPath: ["A"], body: "~~~md\n## literal\n~~~~" }, { headingPath: ["B"], body: "after" }],
    warnings: [],
  });
  assert.deepEqual(parseMarkdownMaterials("# title\n### empty"), { blocks: [], warnings: [] });

  function add(name, markdown) {
    materials.set(`es.material:${name}`, { name, markdown, blocks: parseMarkdownMaterials(markdown).blocks });
  }

  add("same.md", "## 経験\none\n## 経験\ntwo\n## 経験\nthree");
  assert.deepEqual(getMaterialBlocks(), [
    { title: "same.md › 経験", body: "one" },
    { title: "same.md › 経験（2）", body: "two" },
    { title: "same.md › 経験（3）", body: "three" },
  ]);
  materials.clear();
  add("a.md › b.md", "cross-file");
  add("a.md", "## b.md\nfirst\n## b.md\nsecond\n## b.md（2）\nexplicit");
  assert.deepEqual(getMaterialBlocks(), [
    { title: "a.md › b.md", body: "first" },
    { title: "a.md › b.md（3）", body: "second" },
    { title: "a.md › b.md（2）", body: "explicit" },
    { title: "a.md › b.md（4）", body: "cross-file" },
  ]);
  console.log("Markdown fences, duplicate titles, and cross-file title collisions OK");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
