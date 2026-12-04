const analyzeBtn = document.getElementById("analyzeBtn");
const analysisStatus = document.getElementById("analysisStatus");
const fieldList = document.getElementById("fieldList");
const answersSection = document.getElementById("answersSection");
const answerList = document.getElementById("answerList");
const retryNativeBtn = document.getElementById("retryNativeBtn");
const nativeStatus = document.getElementById("nativeStatus");
const settingsStatus = document.getElementById("settingsStatus");
const generationSettings = {
  model: document.getElementById("codexModel"),
  effort: document.getElementById("codexEffort"),
};
const settingKey = name => `es.codex.${name}`;
const FALLBACK = "未检测到本机 Codex，已切换为剪贴板模式";
let nativeReady = false;
let busy = false;
let fieldsByIndex = new Map();
let answers = new Map();

const settingsReady = loadGenerationSettings();

async function loadGenerationSettings() {
  const settings = Object.entries(generationSettings);
  let stored = {};
  try {
    stored = await chrome.storage.local.get(settings.map(([name]) => settingKey(name)));
  } catch (error) {
    settingsStatus.textContent = `設定を読み込めませんでした（${error.message}）。`;
  }
  for (const [name, select] of settings) {
    const key = settingKey(name);
    const value = stored[key];
    if ([...select.options].some(option => option.value === value)) select.value = value;
    select.disabled = false;
    select.addEventListener("change", async () => {
      try {
        await chrome.storage.local.set({ [key]: select.value });
        settingsStatus.textContent = "";
      } catch (error) {
        settingsStatus.textContent = `設定を保存できませんでした（${error.message}）。`;
      }
    });
  }
}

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
  const result = injection?.result;
  const fields = Array.isArray(result) ? result : result?.fields;
  if (!Array.isArray(fields)) throw new Error("ページから項目を取得できませんでした。");
  return fields;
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
  card.append(title, limit);

  if (!answer) {
    card.dataset.state = "pending";
    const waiting = document.createElement("p");
    waiting.className = "status";
    waiting.textContent = "回答を待機中…";
    card.append(waiting);
    return card;
  }
  card.dataset.state = answer.failed ? "failed" : "ready";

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
  card.append(count, body);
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
  const cards = document.createDocumentFragment();
  for (const field of fieldsByIndex.values()) cards.append(createAnswerCard(field));
  answerList.replaceChildren(cards);
  answersSection.classList.toggle("hidden", !fieldsByIndex.size);
}

function showGenerated(generated) {
  for (const answer of generated) {
    const field = fieldsByIndex.get(answer.fieldIndex);
    if (!field || answers.has(field.index)) continue;
    answers.set(field.index, answer);
    answerList.querySelector(`[data-field-index="${field.index}"]`).replaceWith(createAnswerCard(field, answer));
  }
}

function showFailure({ fieldIndices, error }) {
  showGenerated(fieldIndices.map(fieldIndex => ({
    fieldIndex, text: "", charCount: 0, materialRefs: [], failed: true,
    note: `回答の生成に失敗しました（${error.message}）`,
  })));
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
  let message = FALLBACK;
  try {
    const reply = await callNative({ type: "ping" }, { timeout: 15_000 });
    if (reply?.loggedIn === false) {
      message = "Codex CLI は未ログインです。ターミナルで `codex login` を実行してください。";
    } else if (reply?.codexAvailable === true) {
      nativeReady = true;
      message = "";
    }
  } catch {
    // The fallback message also covers a disconnected native host.
  }
  nativeStatus.textContent = message;
  retryNativeBtn.classList.toggle("hidden", nativeReady);
  updateAnalysisButtons();
}

async function generateAnswers(targetFields, materialBlocks, { status = analysisStatus, onBatch } = {}) {
  status.textContent = "Codex の起動を待機中…";
  await settingsReady;
  const request = { fields: targetFields, materials: materialBlocks };
  for (const [name, select] of Object.entries(generationSettings)) {
    if (select.value) request[name] = select.value;
  }
  const streamedAnswers = [];
  const streamedFailures = [];
  const reply = await callNative(request, {
    timeout: 610_000,
    onStatus: ({ elapsedSeconds = 0, batch = 1, totalBatches = 1 }) => {
      const progress = totalBatches > 1 ? `、${batch} / ${totalBatches} バッチ` : "";
      status.textContent = `Codex で回答を生成中…（${elapsedSeconds} 秒経過${progress}）`;
    },
    onBatch: result => {
      if (Array.isArray(result.answers)) streamedAnswers.push(...result.answers);
      if (result.failure) streamedFailures.push(result.failure);
      onBatch?.(result);
    },
  });
  if (reply?.status === "done") return { answers: streamedAnswers, failures: streamedFailures };
  if (Array.isArray(reply?.answers)) {
    return {
      answers: streamedAnswers.length ? streamedAnswers : reply.answers,
      failures: streamedFailures.length ? streamedFailures : reply.failures,
    };
  }
  throw new Error("Codex から有効な回答が届きませんでした。");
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
    const { answers: [answer] } = await generateAnswers([field], source, { status });
    if (!answer) throw new Error("Codex から有効な回答が届きませんでした。");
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
  let fields;
  try {
    await materialsReady;
    const source = getMaterialBlocks();
    if (!source.length) {
      analysisStatus.textContent = EMPTY_MATERIALS;
      return;
    }
    analysisStatus.textContent = "入力欄を抽出中…";
    fields = await extractActiveFields();
    fieldsByIndex = new Map(fields.map(field => [field.index, field]));
    answers = new Map();
    renderFields(fields);
    renderAnswers();
    if (!fields.length) {
      analysisStatus.textContent = "入力欄が見つかりませんでした。";
      return;
    }
    const { answers: generated, failures = [] } = await generateAnswers(fields, source, {
      onBatch: result => {
        if (Array.isArray(result.answers)) showGenerated(result.answers);
        if (result.failure) showFailure(result.failure);
      },
    });
    showGenerated(generated);
    failures.forEach(showFailure);
    const failedCount = failures.reduce((count, failure) => count + failure.fieldIndices.length, 0);
    analysisStatus.textContent = `${generated.length} 件の回答生成が完了しました。` +
      (failedCount ? ` ${failedCount} 件の生成に失敗しました。` : "");
  } catch (error) {
    if (fields) showFailure({ fieldIndices: fields.map(field => field.index), error });
    analysisStatus.textContent = `分析に失敗しました（${error.message}）。`;
    await refreshNativeAfterError(error);
  } finally {
    busy = false;
    updateAnalysisButtons();
  }
});

retryNativeBtn.addEventListener("click", checkNative);
checkNative();
