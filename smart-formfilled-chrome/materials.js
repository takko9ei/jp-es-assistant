const MATERIAL_PREFIX = "es.material:";
const EMPTY_MATERIALS = "先に Markdown 素材を取り込んでください。";
const materialFiles = document.getElementById("materialFiles");
const materialList = document.getElementById("materialList");
const materialStatus = document.getElementById("materialStatus");
const materials = new Map();

function parseMarkdownMaterials(markdown) {
  const blocks = [];
  let headingPath = [];
  let lines = [];
  let fence = null;

  function finishBlock() {
    const body = lines.join("\n").trim();
    if (body) blocks.push({ headingPath: headingPath.filter(Boolean), body });
    lines = [];
  }

  for (const line of markdown.replace(/^\uFEFF/, "").split(/\r\n?|\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      lines.push(line);
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = null;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      lines.push(line);
      continue;
    }
    const heading = line.match(/^ {0,3}(#{1,3})(?:[ \t]+(.*)|$)/);
    if (heading) {
      finishBlock();
      const level = heading[1].length;
      headingPath = headingPath.slice(0, level - 1);
      headingPath[level - 1] = (heading[2] || "").replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
    } else {
      lines.push(line);
    }
  }
  finishBlock();
  const warnings = fence ? ["閉じられていないコードフェンスがあります。残り全体が1ブロックとして取り込まれました"] : [];
  return { blocks, warnings };
}

function getMaterialBlocks() {
  // Use the same file order after a reload, regardless of the import order.
  const blocks = [...materials.keys()].sort().flatMap(key => {
    const { name, blocks } = materials.get(key);
    return blocks.map(({ headingPath, body }) => ({ title: [name, ...headingPath].join(" › "), body }));
  });
  const reserved = new Set(blocks.map(({ title }) => title));
  const nextSuffix = new Map();
  for (const block of blocks) {
    const { title } = block;
    if (!nextSuffix.has(title)) {
      nextSuffix.set(title, 2);
      continue;
    }
    let suffix = nextSuffix.get(title);
    do {
      block.title = `${title}（${suffix++}）`;
    } while (reserved.has(block.title));
    reserved.add(block.title);
    nextSuffix.set(title, suffix);
  }
  return blocks;
}

function renderMaterials() {
  materialList.replaceChildren();
  if (!materials.size) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = EMPTY_MATERIALS;
    materialList.append(empty);
    return;
  }

  for (const key of [...materials.keys()].sort()) {
    const { name, markdown, blocks } = materials.get(key);
    const details = document.createElement("details");
    details.className = "sub-block";
    const summary = document.createElement("summary");
    summary.textContent = `${name}（${blocks.length} ブロック）`;
    const preview = document.createElement("pre");
    preview.className = "material-preview";
    preview.textContent = markdown;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "素材をコピー";
    copy.addEventListener("click", () => copyText(markdown, materialStatus));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "削除";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await chrome.storage.local.remove(key);
        materialStatus.textContent = `${name} を削除しました。`;
      } catch (error) {
        materialStatus.textContent = `削除できませんでした（${error.message}）。`;
        remove.disabled = false;
      }
    });
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(copy, remove);
    details.append(summary, preview, actions);
    materialList.append(details);
  }
}

materialFiles.addEventListener("change", async () => {
  const files = [...materialFiles.files];
  if (!files.length) return;
  materialFiles.disabled = true;
  const imported = [];
  const errors = [];
  const warnings = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (const file of files) {
      try {
        if (!/\.md$/i.test(file.name)) throw new Error(".md ファイルを選択してください");
        const bytes = await file.arrayBuffer();
        let markdown;
        try {
          markdown = decoder.decode(bytes);
        } catch {
          errors.push(`${file.name} は UTF-8 として読み込めませんでした`);
          continue;
        }
        const { blocks, warnings: fileWarnings } = parseMarkdownMaterials(markdown);
        if (!blocks.length) throw new Error("本文がありません");
        await chrome.storage.local.set({
          [MATERIAL_PREFIX + file.name]: { name: file.name, markdown, blocks },
        });
        imported.push(file.name);
        warnings.push(...fileWarnings.map(warning => `${file.name}：${warning}`));
      } catch (error) {
        errors.push(`${file.name}（${error.message}）`);
      }
    }
    materialStatus.textContent = [
      imported.length && `取り込みました（${imported.join("、")}）。`,
      errors.length && `取り込めませんでした（${errors.join("、")}）。`,
      ...warnings,
    ].filter(Boolean).join(" ");
  } finally {
    materialFiles.value = "";
    materialFiles.disabled = false;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  let updated = false;
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (!key.startsWith(MATERIAL_PREFIX)) continue;
    if (newValue) materials.set(key, newValue);
    else materials.delete(key);
    updated = true;
  }
  if (updated) {
    renderMaterials();
    window.dispatchEvent(new Event("materialschange"));
  }
});

async function loadMaterials() {
  try {
    const stored = await chrome.storage.local.get(null);
    for (const [key, value] of Object.entries(stored)) {
      if (key.startsWith(MATERIAL_PREFIX)) materials.set(key, value);
    }
  } catch (error) {
    materialStatus.textContent = `素材を読み込めませんでした（${error.message}）。`;
  } finally {
    renderMaterials();
    window.dispatchEvent(new Event("materialschange"));
    materialFiles.disabled = false;
  }
}

const materialsReady = loadMaterials();
