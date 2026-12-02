const analyzeBtn = document.getElementById("analyzeBtn");
const analysisStatus = document.getElementById("analysisStatus");
const fieldList = document.getElementById("fieldList");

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

analyzeBtn.addEventListener("click", async () => {
  analyzeBtn.disabled = true;
  try {
    await materialsReady;
    if (!getMaterialBlocks().length) {
      analysisStatus.textContent = EMPTY_MATERIALS;
      return;
    }
    analysisStatus.textContent = "入力欄を抽出中…";
    const fields = await extractActiveFields();
    renderFields(fields);
    analysisStatus.textContent = fields.length ? `${fields.length} 件の入力欄を抽出しました。` : "入力欄が見つかりませんでした。";
  } catch (error) {
    analysisStatus.textContent = `入力欄を抽出できませんでした（${error.message}）。`;
  } finally {
    analyzeBtn.disabled = false;
  }
});
