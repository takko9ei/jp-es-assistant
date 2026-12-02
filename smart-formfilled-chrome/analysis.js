const analyzeBtn = document.getElementById("analyzeBtn");
const analysisStatus = document.getElementById("analysisStatus");
const fieldList = document.getElementById("fieldList");
const answersSection = document.getElementById("answersSection");
const answerList = document.getElementById("answerList");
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

function createAnswerCard(field, answer) {
  const card = document.createElement("article");
  card.className = "sub-block answer";
  card.dataset.fieldIndex = field.index;
  const title = document.createElement("h3");
  title.className = "sub-title";
  title.textContent = `${field.index}. ${fieldQuestion(field)}`;
  const limit = document.createElement("p");
  limit.className = "field-meta";
  limit.textContent = `文字数条件 ${formatLength(field)}`;

  const count = document.createElement("p");
  const actual = [...answer.text].length;
  const { min, max } = field.length;
  const over = (max !== null && actual > max) || (field.maxLength !== null && answer.text.length > field.maxLength);
  const under = min !== null && actual < min;
  count.className = "answer-count";
  if (over) count.classList.add("over-limit");
  else if (under) count.classList.add("under-limit");
  const warning = [over ? "上限超過" : "", under ? "下限未満" : ""].filter(Boolean).join("・");
  count.textContent = `${actual} 字${warning ? `（${warning}）` : ""}`;

  const body = document.createElement("p");
  body.className = "answer-text";
  body.textContent = answer.text || "回答なし";
  card.append(title, limit, count, body);
  if (answer.materialRefs.length) {
    const refs = document.createElement("p");
    refs.className = "field-meta";
    refs.textContent = `引用素材 ${answer.materialRefs.join("、")}`;
    card.append(refs);
  }
  if (answer.note) {
    const note = document.createElement("p");
    note.className = "field-meta";
    note.textContent = answer.note;
    card.append(note);
  }

  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.disabled = !answer.text;
  copy.textContent = "回答をコピー";
  copy.addEventListener("click", () => copyText(answer.text, status));
  const regenerate = document.createElement("button");
  regenerate.type = "button";
  regenerate.className = "secondary regenerate";
  regenerate.disabled = busy || !nativeReady;
  regenerate.textContent = "再生成";
  regenerate.addEventListener("click", () => regenerateAnswer(field, card, status));
  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(copy, regenerate);
  card.append(actions, status);
  return card;
}

function renderAnswers() {
  answerList.replaceChildren();
  for (const field of fields) {
    const answer = answers.get(field.index);
    if (answer) answerList.append(createAnswerCard(field, answer));
  }
  answersSection.classList.toggle("hidden", !answers.size);
}

function updateAnalysisButtons() {
  analyzeBtn.disabled = busy || !nativeReady;
  retryNativeBtn.disabled = busy;
  answerList.querySelectorAll(".regenerate").forEach(button => {
    button.disabled = busy || !nativeReady;
  });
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

async function generateAnswers(targetFields, materialBlocks, status = analysisStatus) {
  status.textContent = "Codex の起動を待機中…";
  const reply = await callNative({ fields: targetFields, materials: materialBlocks }, {
    timeout: 610_000,
    onStatus: ({ elapsedSeconds = 0, batch = 1, totalBatches = 1 }) => {
      const progress = totalBatches > 1 ? `、${batch} / ${totalBatches} バッチ` : "";
      status.textContent = `Codex で回答を生成中…（${elapsedSeconds} 秒経過${progress}）`;
    },
  });
  if (!Array.isArray(reply?.answers)) throw new Error("Codex から有効な回答が届きませんでした。");
  return reply;
}

async function refreshNativeAfterError(error) {
  if (error.code === "HOST_DISCONNECTED" || error.code === "CODEX_UNAVAILABLE") await checkNative();
}

async function regenerateAnswer(field, card, status) {
  if (busy || !nativeReady) return;
  const source = getMaterialBlocks();
  if (!source.length) {
    status.textContent = EMPTY_MATERIALS;
    return;
  }
  busy = true;
  updateAnalysisButtons();
  try {
    const { answers: [answer] } = await generateAnswers([field], source, status);
    answers.set(field.index, answer);
    const replacement = createAnswerCard(field, answer);
    replacement.querySelector(".status").textContent = "再生成が完了しました。";
    card.replaceWith(replacement);
  } catch (error) {
    status.textContent = `再生成に失敗しました（${error.message}）。`;
    await refreshNativeAfterError(error);
  } finally {
    busy = false;
    updateAnalysisButtons();
  }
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
    renderAnswers();
    if (!fields.length) {
      analysisStatus.textContent = "入力欄が見つかりませんでした。";
      return;
    }
    const { answers: generated, failures = [] } = await generateAnswers(fields, source);
    answers = new Map(generated.map(answer => [answer.fieldIndex, answer]));
    let failedCount = 0;
    for (const { fieldIndices, error } of failures) {
      for (const fieldIndex of fieldIndices) {
        answers.set(fieldIndex, {
          fieldIndex, text: "", charCount: 0, materialRefs: [],
          note: `回答の生成に失敗しました（${error.message}）`,
        });
        failedCount++;
      }
    }
    renderAnswers();
    analysisStatus.textContent = `${generated.length} 件の回答生成が完了しました。` +
      (failedCount ? ` ${failedCount} 件の生成に失敗しました。` : "");
  } catch (error) {
    analysisStatus.textContent = `分析に失敗しました（${error.message}）。`;
    await refreshNativeAfterError(error);
  } finally {
    busy = false;
    updateAnalysisButtons();
  }
});

retryNativeBtn.addEventListener("click", checkNative);
checkNative();
