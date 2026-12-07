const analyzeBtn = document.getElementById("analyzeBtn");
const analysisStatus = document.getElementById("analysisStatus");
const fieldSummary = document.getElementById("fieldSummary");
const extractionDiagnostics = document.getElementById("extractionDiagnostics");
const fieldList = document.getElementById("fieldList");
const answersSection = document.getElementById("answersSection");
const answerList = document.getElementById("answerList");
const draftSource = document.getElementById("draftSource");
const draftSourceText = document.getElementById("draftSourceText");
const draftContent = document.getElementById("draftContent");
const toggleDraftBtn = document.getElementById("toggleDraftBtn");
const draftStorageStatus = document.getElementById("draftStorageStatus");
const retryNativeBtn = document.getElementById("retryNativeBtn");
const nativeStatus = document.getElementById("nativeStatus");
const settingsStatus = document.getElementById("settingsStatus");
const generationSettings = {
  model: document.getElementById("codexModel"),
  effort: document.getElementById("codexEffort"),
};
const settingKey = name => `es.codex.${name}`;
const FALLBACK = "未检测到本机 Codex，已切换为剪贴板模式";
const DRAFT_KEY = "jpesDraftsV1";
const WRITING_TYPES = new Set(["text", "textarea", "richtext"]);
const CHOICE_TYPES = new Set(["radio-group", "checkbox-group", "select"]);
const COPY_LABEL = "回答をコピー";
const MAX_REQUEST_BYTES = 4_000_000;
let nativeReady = false;
let busy = false;
let draft;
let previousDraft = false;
let showOtherPageDraft = false;
let activeUrl;
let activeTabId;
let activeTabQuery = 0;
let draftWrite = Promise.resolve();
let copyConfirmation;
const writingFields = new Map();
const answers = new Map();
const failures = new Map();
let currentMaterialHashes = hashMaterials(getMaterialBlocks());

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

function contradiction({ length, maxLength }) {
  const max = Math.min(length.max ?? Infinity, maxLength ?? Infinity);
  if (length.min !== null && length.min > max) {
    return `制約が矛盾しています（最低${length.min}字／上限${max}字）。ページ側の指定を確認してください`;
  }
  return "";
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

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function extractActiveFields() {
  const tab = await getActiveTab();
  if (tab?.id === undefined) throw new Error("現在のタブを取得できません。");
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["content.js"],
  });
  const result = injection?.result;
  const fields = Array.isArray(result) ? result : result?.fields;
  if (!Array.isArray(fields)) throw new Error("ページから項目を取得できませんでした。");
  if ((await chrome.tabs.get(tab.id)).url !== tab.url) {
    throw new Error("抽出中にページが移動しました。");
  }
  return { fields, diagnostics: result?.diagnostics, sourceUrl: tab.url ?? "", sourceTabId: tab.id };
}

function sameDraftPage() {
  return Boolean(activeUrl && activeUrl === draft?.sourceUrl);
}

function updateDraftAccess() {
  if (!draft) return;
  const otherPage = !sameDraftPage();
  const collapsed = otherPage && !showOtherPageDraft;
  draftContent.classList.toggle("hidden", collapsed);
  toggleDraftBtn.classList.toggle("hidden", !otherPage);
  toggleDraftBtn.setAttribute("aria-expanded", String(!collapsed));
  toggleDraftBtn.textContent = collapsed ? "別ページの下書きを表示" : "下書きを折りたたむ";
  if (collapsed) clearCopyConfirmation();
  answerList.querySelectorAll(".copy-answer").forEach(button => {
    const index = Number(button.closest(".answer").dataset.fieldIndex);
    button.disabled = collapsed || !answers.get(index)?.text.trim();
  });
  updateAnalysisButtons();
}

async function refreshActiveUrl() {
  const query = ++activeTabQuery;
  const tab = await getActiveTab().catch(() => undefined);
  if (query !== activeTabQuery) return;
  if (tab?.url !== activeUrl || tab?.id !== activeTabId) {
    activeUrl = tab?.url;
    activeTabId = tab?.id;
    showOtherPageDraft = false;
    clearCopyConfirmation();
  }
  updateDraftAccess();
}

function renderDraftSource() {
  const prefix = previousDraft ? "前回の下書き" : "下書きの出典";
  const url = draft.sourceUrl || "URL を取得できませんでした";
  draftSourceText.textContent = `${prefix}：${url}（${new Date(draft.savedAt).toLocaleString("ja-JP")}）`;
  draftSource.classList.remove("hidden");
}

function saveDraft() {
  draft.savedAt = Date.now();
  renderDraftSource();
  const snapshot = {
    ...draft,
    answersSoFar: [...answers.values()],
    failures: [...failures].map(([fieldIndex, note]) => ({ fieldIndex, note })),
  };
  draftWrite = draftWrite.then(async () => {
    try {
      await chrome.storage.session.set({ [DRAFT_KEY]: snapshot });
      draftStorageStatus.textContent = "";
    } catch (error) {
      draftStorageStatus.textContent = `下書きを保存できませんでした（${error.message}）。`;
    }
  });
  return draftWrite;
}

function renderDraft(diagnostics, waiting) {
  writingFields.clear();
  let choices = 0;
  const cards = document.createDocumentFragment();
  for (const field of draft.fields) {
    if (WRITING_TYPES.has(field.type)) writingFields.set(field.index, field);
    else if (CHOICE_TYPES.has(field.type)) choices++;
    else continue;
    cards.append(createAnswerCard(field, waiting));
  }
  clearCopyConfirmation();
  answerList.replaceChildren(cards);
  answersSection.classList.toggle("hidden", !writingFields.size && !choices);
  renderFields(draft.fields);
  fieldSummary.textContent = `生成対象 ${writingFields.size}件／選択項目 ${choices}件／対象外 ${draft.fields.length - writingFields.size - choices}件`;
  const skipped = [
    diagnostics?.crossOriginFrames > 0 ? `読み取れなかったフレーム ${diagnostics.crossOriginFrames}件` : "",
    diagnostics?.skippedHidden > 0 ? `非表示のため除外した項目 ${diagnostics.skippedHidden}件` : "",
  ].filter(Boolean);
  extractionDiagnostics.textContent = skipped.length
    ? `${skipped.join("／")}があります（ページの構造により一部を取得できません）` : "";
  renderDraftSource();
  updateDraftAccess();
}

async function restoreDraft() {
  try {
    const [{ [DRAFT_KEY]: saved }] = await Promise.all([chrome.storage.session.get(DRAFT_KEY), materialsReady]);
    if (!saved) return;
    const { sourceUrl, sourceTabId, savedAt, fields, answersSoFar, failures: savedFailures } = saved;
    draft = { sourceUrl, sourceTabId, savedAt, fields };
    previousDraft = true;
    for (const answer of answersSoFar) answers.set(answer.fieldIndex, answer);
    for (const { fieldIndex, note } of savedFailures) failures.set(fieldIndex, note);
    renderDraft(undefined, false);
  } catch (error) {
    draftStorageStatus.textContent = `下書きを読み込めませんでした（${error.message}）。`;
  }
}

function clearCopyConfirmation() {
  if (!copyConfirmation) return;
  clearTimeout(copyConfirmation.timer);
  copyConfirmation.button.textContent = COPY_LABEL;
  copyConfirmation = undefined;
}

function copyAnswer(button, text, status, over) {
  if (button.disabled) return;
  const confirmed = copyConfirmation?.button === button && performance.now() < copyConfirmation.deadline;
  clearCopyConfirmation();
  if (!over || confirmed) {
    copyText(text, status);
    return;
  }
  button.textContent = "上限超過のままコピーしますか？";
  copyConfirmation = {
    button, deadline: performance.now() + 3_000, timer: setTimeout(clearCopyConfirmation, 3_000),
  };
}

function hashMaterials(blocks) {
  return new Map(blocks.map(({ title, body }) => {
    let hash = 5381;
    for (let i = 0; i < body.length; i++) hash = (Math.imul(hash, 33) + body.charCodeAt(i)) >>> 0;
    return [title, hash.toString(16)];
  }));
}

function renderMaterialRefs(line, answer) {
  line.textContent = "引用素材 ";
  for (const [index, title] of answer.materialRefs.entries()) {
    line.append(index ? `、${title}` : title);
    const savedHash = answer.materialHashes?.[title];
    const currentHash = currentMaterialHashes.get(title);
    if (currentHash === undefined || (typeof savedHash === "string" && savedHash !== currentHash)) {
      const badge = document.createElement("span");
      badge.className = "answer-count material-changed";
      badge.textContent = "素材が変更されています";
      line.append(" ", badge);
    }
  }
}

window.addEventListener("materialschange", () => {
  currentMaterialHashes = hashMaterials(getMaterialBlocks());
  for (const line of answerList.querySelectorAll(".material-refs")) {
    const index = Number(line.closest(".answer").dataset.fieldIndex);
    renderMaterialRefs(line, answers.get(index));
  }
});

function createAnswerCard(field, waiting = false) {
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

  if (CHOICE_TYPES.has(field.type)) {
    card.dataset.state = "reference";
    const badge = document.createElement("p");
    badge.className = "answer-count";
    badge.textContent = "選択項目（生成対象外）";
    const options = document.createElement("ul");
    for (const option of field.options ?? []) {
      const item = document.createElement("li");
      item.textContent = option;
      options.append(item);
    }
    card.append(badge, options);
    return card;
  }

  const answer = answers.get(field.index);
  const failure = failures.get(field.index);
  const conflict = contradiction(field);
  if (conflict || (waiting && !answer && !failure)) {
    card.dataset.state = conflict ? "failed" : "pending";
    const message = document.createElement("p");
    message.className = "status";
    message.textContent = conflict || "回答を待機中…";
    card.append(message);
    return card;
  }
  card.dataset.state = failure ? "failed" : answer ? "ready" : "unanswered";

  const text = answer?.text ?? "";
  const hasText = Boolean(text.trim());
  const count = document.createElement("p");
  const actual = hasText ? [...text].length : 0;
  const utf16 = hasText ? text.length : 0;
  const { min, max } = field.length;
  const over = hasText && ((max !== null && actual > max) || (field.maxLength !== null && utf16 > field.maxLength));
  const under = hasText && min !== null && actual < min;
  count.className = "answer-count";
  if (over) count.classList.add("over-limit");
  else if (under) count.classList.add("under-limit");
  const warning = [over ? "上限超過" : "", under ? "下限未満" : ""].filter(Boolean).join("・");
  count.textContent = `${actual} 字${utf16 !== actual ? `（UTF-16では${utf16}字）` : ""}${warning ? `（${warning}）` : ""}`;

  const body = document.createElement("p");
  body.className = "answer-text";
  body.textContent = hasText ? text : answer || failure ? "回答なし" : "未生成";
  if (answer || failure) card.append(count);
  if (answer && !hasText) {
    const badge = document.createElement("p");
    badge.className = "answer-count";
    badge.textContent = "素材不足";
    card.append(" ", badge);
  }
  card.append(body);
  if (hasText && answer?.materialRefs.length) {
    const refs = document.createElement("p");
    refs.className = "field-meta material-refs";
    renderMaterialRefs(refs, answer);
    card.append(refs);
  }
  const noteText = failure || answer?.note?.trim() || (answer && !hasText ? "回答本文がありません。素材と設問の条件を確認してください。" : "");
  if (noteText) {
    const note = document.createElement("p");
    note.className = "field-meta";
    note.textContent = noteText;
    card.append(note);
  }

  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "copy-answer";
  copy.disabled = (!sameDraftPage() && !showOtherPageDraft) || !hasText;
  copy.textContent = COPY_LABEL;
  copy.addEventListener("click", () => copyAnswer(copy, text, status, over));
  const regenerate = document.createElement("button");
  regenerate.type = "button";
  regenerate.className = "secondary regenerate";
  regenerate.disabled = busy || !nativeReady || !sameDraftPage();
  regenerate.textContent = "再生成";
  regenerate.addEventListener("click", () => regenerateAnswer(field, status));
  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(copy, regenerate);
  card.append(actions, status);
  return card;
}

function replaceAnswerCard(field) {
  const card = answerList.querySelector(`[data-field-index="${field.index}"]`);
  if (copyConfirmation && card.contains(copyConfirmation.button)) clearCopyConfirmation();
  const replacement = createAnswerCard(field);
  card.replaceWith(replacement);
  return replacement;
}

function showBatch(generated = [], failure) {
  for (const answer of generated) {
    const field = writingFields.get(answer.fieldIndex);
    if (!field || answers.has(field.index) || failures.has(field.index)) continue;
    answers.set(field.index, answer);
    replaceAnswerCard(field);
  }
  for (const index of failure?.fieldIndices ?? []) {
    const field = writingFields.get(index);
    if (!field || answers.has(index) || failures.has(index)) continue;
    failures.set(index, `回答の生成に失敗しました（${failure.error.message}）`);
    replaceAnswerCard(field);
  }
}

function updateAnalysisButtons() {
  analyzeBtn.disabled = busy || !nativeReady;
  retryNativeBtn.disabled = busy;
  answerList.querySelectorAll(".regenerate").forEach(button => {
    button.disabled = busy || !nativeReady || !sameDraftPage();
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

function prepareGenerationRequest(targetFields, materialBlocks) {
  const request = { fields: targetFields, materials: materialBlocks };
  for (const [name, select] of Object.entries(generationSettings)) {
    if (select.value) request[name] = select.value;
  }
  const encoder = new TextEncoder();
  const byteSize = value => encoder.encode(JSON.stringify(value)).length;
  const total = byteSize(request);
  if (total > MAX_REQUEST_BYTES) {
    const largest = materialBlocks.map(material => ({ title: material.title, bytes: byteSize(material) }))
      .sort((a, b) => b.bytes - a.bytes).slice(0, 3)
      .map(({ title, bytes }) => `${title}（${bytes.toLocaleString("ja-JP")} バイト）`).join("、");
    const megabytes = (total / 1_000_000).toLocaleString("ja-JP", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
    throw new Error(`送信する素材とフォーム情報は ${megabytes} MB です。上限の 4 MB を超えているため、素材を減らしてください。容量の大きい素材：${largest}`);
  }
  return request;
}

async function generateAnswers(request, { status = analysisStatus, onBatch } = {}) {
  status.textContent = "Codex の起動を待機中…";
  const sentHashes = hashMaterials(request.materials);
  const attachHashes = answer => ({
    ...answer,
    materialHashes: Object.fromEntries(answer.materialRefs.filter(title => sentHashes.has(title))
      .map(title => [title, sentHashes.get(title)])),
  });
  const streamedAnswers = [];
  const streamedFailures = [];
  const reply = await callNative(request, {
    timeout: 610_000,
    onStatus: ({ elapsedSeconds = 0, batch = 1, totalBatches = 1 }) => {
      const progress = totalBatches > 1 ? `、${batch} / ${totalBatches} バッチ` : "";
      status.textContent = `Codex で回答を生成中…（${elapsedSeconds} 秒経過${progress}）`;
    },
    onBatch: result => {
      const generated = Array.isArray(result.answers) ? result.answers.map(attachHashes) : [];
      streamedAnswers.push(...generated);
      if (result.failure) streamedFailures.push(result.failure);
      onBatch?.({ ...result, answers: generated });
    },
  }).catch(error => {
    if (error.code === "REQUEST_TOO_LARGE") error.message += " 素材の合計サイズが大きすぎる可能性があります。";
    throw error;
  });
  if (reply?.status === "done") return { answers: streamedAnswers, failures: streamedFailures };
  if (Array.isArray(reply?.answers)) {
    return {
      answers: streamedAnswers.length ? streamedAnswers : reply.answers.map(attachHashes),
      failures: streamedFailures.length ? streamedFailures : reply.failures,
    };
  }
  throw new Error("Codex から有効な回答が届きませんでした。");
}

async function refreshNativeAfterError(error) {
  if (error.code === "HOST_DISCONNECTED" || error.code === "CODEX_UNAVAILABLE") await checkNative();
}

async function regenerateAnswer(field, status) {
  if (busy || !nativeReady || !sameDraftPage() || contradiction(field)) return;
  const source = getMaterialBlocks();
  if (!source.length) {
    status.textContent = EMPTY_MATERIALS;
    return;
  }
  busy = true;
  updateAnalysisButtons();
  let received = false;
  function applyAnswer(answer) {
    if (received || !answer) return;
    received = true;
    failures.delete(field.index);
    answers.set(field.index, answer);
    const replacement = replaceAnswerCard(field);
    if (answer.text.trim()) replacement.querySelector(".status").textContent = "再生成が完了しました。";
  }
  try {
    const tab = await getActiveTab();
    if (!tab?.url || tab.url !== draft.sourceUrl) return;
    await settingsReady;
    const request = prepareGenerationRequest([field], source);
    const result = await generateAnswers(request, {
      status,
      onBatch: batch => {
        applyAnswer(batch.answers?.find(answer => answer.fieldIndex === field.index));
        saveDraft();
      },
    });
    if (!received) {
      const answer = result.answers.find(item => item.fieldIndex === field.index);
      if (!answer) throw new Error(result.failures?.[0]?.error.message || "Codex から有効な回答が届きませんでした。");
      applyAnswer(answer);
      saveDraft();
    }
    if (!previousDraft) showGenerationSummary();
  } catch (error) {
    status.textContent = `再生成に失敗しました（${error.message}）。`;
    await refreshNativeAfterError(error);
  } finally {
    await draftWrite;
    busy = false;
    updateAnalysisButtons();
  }
}

function showGenerationSummary(error) {
  const succeeded = [...answers.values()].filter(({ text }) => text.trim()).length;
  const empty = answers.size - succeeded;
  const summary = [
    succeeded ? `${succeeded} 件の回答生成が完了しました。` : failures.size ? "生成に失敗しました。" : "",
    [empty ? `素材不足 ${empty}件` : "", failures.size ? `失敗 ${failures.size}件` : ""].filter(Boolean).join("／"),
    error?.message,
  ].filter(Boolean);
  analysisStatus.textContent = summary.join(" ") ||
    (draft.fields.length ? "生成対象の項目がありませんでした。" : "入力欄が見つかりませんでした。");
}

analyzeBtn.addEventListener("click", async () => {
  if (busy || !nativeReady) return;
  busy = true;
  updateAnalysisButtons();
  try {
    await Promise.all([materialsReady, draftReady, settingsReady]);
    const source = getMaterialBlocks();
    if (!source.length) {
      analysisStatus.textContent = EMPTY_MATERIALS;
      return;
    }
    analysisStatus.textContent = "入力欄を抽出中…";
    let extraction;
    try {
      extraction = await extractActiveFields();
    } catch (error) {
      if (draft) {
        previousDraft = true;
        showOtherPageDraft = false;
        renderDraftSource();
        await refreshActiveUrl();
        analysisStatus.textContent = "抽出に失敗しました。前回の下書きを表示しています";
      } else {
        analysisStatus.textContent = `抽出に失敗しました（${error.message}）。`;
      }
      return;
    }
    const { fields, diagnostics, sourceUrl, sourceTabId } = extraction;
    const targets = fields.filter(field => WRITING_TYPES.has(field.type) && !contradiction(field));
    let request;
    if (targets.length) {
      try {
        request = prepareGenerationRequest(targets, source);
      } catch (error) {
        analysisStatus.textContent = error.message;
        return;
      }
    }
    draft = { sourceUrl, sourceTabId, savedAt: Date.now(), fields };
    previousDraft = false;
    showOtherPageDraft = false;
    answers.clear();
    failures.clear();
    for (const field of fields) {
      if (!WRITING_TYPES.has(field.type)) continue;
      const message = contradiction(field);
      if (message) failures.set(field.index, message);
    }
    renderDraft(diagnostics, true);
    await Promise.all([saveDraft(), refreshActiveUrl()]);

    if (!request) {
      showGenerationSummary();
      return;
    }
    let generationError;
    try {
      const result = await generateAnswers(request, {
        onBatch: batch => {
          showBatch(Array.isArray(batch.answers) ? batch.answers : [], batch.failure);
          saveDraft();
        },
      });
      showBatch(result.answers);
      result.failures?.forEach(failure => showBatch([], failure));
    } catch (error) {
      generationError = error;
    }
    showBatch([], {
      fieldIndices: targets.map(field => field.index),
      error: generationError ?? new Error("Codex から有効な回答が届きませんでした。"),
    });
    await saveDraft();
    showGenerationSummary(generationError);
    if (generationError) await refreshNativeAfterError(generationError);
  } finally {
    busy = false;
    updateAnalysisButtons();
  }
});

function clearConfirmationOnOtherCard(event) {
  const card = event.target.closest(".answer");
  if (card && copyConfirmation && !card.contains(copyConfirmation.button)) clearCopyConfirmation();
}

answerList.addEventListener("pointerdown", clearConfirmationOnOtherCard, true);
answerList.addEventListener("click", clearConfirmationOnOtherCard, true);
toggleDraftBtn.addEventListener("click", () => {
  showOtherPageDraft = !showOtherPageDraft;
  updateDraftAccess();
});
chrome.tabs.onActivated.addListener(refreshActiveUrl);
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && (change.url !== undefined || change.status === "complete")) refreshActiveUrl();
});
const draftReady = restoreDraft();
refreshActiveUrl();
retryNativeBtn.addEventListener("click", checkNative);
checkNative();
