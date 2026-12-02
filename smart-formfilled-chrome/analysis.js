const analyzeBtn = document.getElementById("analyzeBtn");
const analysisStatus = document.getElementById("analysisStatus");
const fieldList = document.getElementById("fieldList");
const retryNativeBtn = document.getElementById("retryNativeBtn");
const nativeStatus = document.getElementById("nativeStatus");
const FALLBACK = "未检测到本机 Codex，已切换为剪贴板模式";
let nativeReady = false;
let busy = false;
let fields = [];
let answers = new Map();

function fieldQuestion(field) {
  return field.question || field.placeholder || field.name || field.id || "設問文を取得できませんでした";
}

function formatLength({ length, maxLength }) {
  return [
    ...length.requirements,
    maxLength !== null ? `maxlength ${maxLength}` : "",
  ].filter(Boolean).join(" / ") || "指定なし";
}

function renderFields(fields) {
  fieldList.replaceChildren();
  for (const field of fields) {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = fieldQuestion(field);
    const meta = document.createElement("p");
    meta.className = "field-meta";
    meta.textContent = [
      field.type,
      field.name && `name=${field.name}`,
      field.id && `id=${field.id}`,
      field.placeholder && `placeholder=${field.placeholder}`,
    ].filter(Boolean).join(" · ");
    const limit = document.createElement("p");
    limit.className = "field-meta";
    limit.textContent = `文字数条件 ${formatLength(field)}`;
    row.append(title, meta, limit);
    fieldList.append(row);
  }
}

async function extractActiveFields() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error("現在のタブを取得できません。");
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["content.js"],
  });
  if (!Array.isArray(injection?.result)) throw new Error("ページから項目を取得できませんでした。");
  return injection.result;
}

function updateAnalysisButtons() {
  analyzeBtn.disabled = busy || !nativeReady;
  retryNativeBtn.disabled = busy;
}

async function checkNative() {
  nativeReady = false;
  retryNativeBtn.classList.add("hidden");
  nativeStatus.textContent = "本機 Codex を確認中…";
  updateAnalysisButtons();
  try {
    const reply = await callNative({ type: "ping" }, { timeout: 8_000 });
    nativeReady = reply?.codexAvailable === true;
  } catch {
    nativeReady = false;
  }
  nativeStatus.textContent = nativeReady ? "" : FALLBACK;
  retryNativeBtn.classList.toggle("hidden", nativeReady);
  updateAnalysisButtons();
}

async function generateAnswers(targetFields, materialBlocks) {
  analysisStatus.textContent = "Codex の起動を待機中…";
  const reply = await callNative({ fields: targetFields, materials: materialBlocks }, {
    timeout: 190_000,
    onStatus: () => { analysisStatus.textContent = "Codex で回答を生成中…"; },
  });
  if (!Array.isArray(reply?.answers)) throw new Error("Codex から有効な回答が届きませんでした。");
  return reply.answers;
}

analyzeBtn.addEventListener("click", async () => {
  if (busy || !nativeReady) return;
  busy = true;
  updateAnalysisButtons();
  try {
    await materialsReady;
    const source = getMaterialBlocks();
    if (!source.length) {
      analysisStatus.textContent = EMPTY_MATERIALS;
      return;
    }
    analysisStatus.textContent = "入力欄を抽出中…";
    fields = await extractActiveFields();
    answers = new Map();
    renderFields(fields);
    if (!fields.length) {
      analysisStatus.textContent = "入力欄が見つかりませんでした。";
      return;
    }
    const generated = await generateAnswers(fields, source);
    answers = new Map(generated.map(answer => [answer.fieldIndex, answer]));
    analysisStatus.textContent = `${answers.size} 件の回答生成が完了しました。`;
  } catch (error) {
    analysisStatus.textContent = `分析に失敗しました（${error.message}）。`;
  } finally {
    busy = false;
    updateAnalysisButtons();
  }
});

retryNativeBtn.addEventListener("click", checkNative);
checkNative();
