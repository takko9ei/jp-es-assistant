// Runs in Chrome's isolated world only when the user requests analysis.
(() => {
  const fields = [];
  const controls = "input,textarea,select";
  const excludedTypes = new Set(["hidden", "button", "submit", "reset", "image", "file", "password"]);
  const excludedText = controls + ",option,button,output,script,style,template,noscript,[contenteditable]";
  const hidden = '[hidden],[inert],[aria-hidden="true"]';
  const ignoredText = excludedText + "," + hidden;
  const headings = "h1,h2,h3,h4,h5,h6,legend,dt,th,label";
  const digits = String.raw`[0-9]+(?:,[0-9]{3})*`;
  const number = `(${digits})`;
  const unit = String.raw`(?:文字|字)`;
  const qualifier = String.raw`(以内|以下|以上|まで|未満|超|程度|前後|目安)`;
  const range = String.raw`${number}\s*(?:${unit})?\s*(?:[~〜–—−-]|から)\s*${number}\s*${unit}(?:以内|まで)?`;
  const bound = String.raw`${number}\s*${unit}\s*${qualifier}`;
  const counter = new RegExp(String.raw`^(?:(?<label>(?:(?:現在|入力)\s*(?:の\s*)?)?文字数)\s*:?\s*)?${digits}\s*/\s*(?<max>${digits})\s*(?<unit>${unit})?$`);
  const maximumLabel = String.raw`(?:文字数\s*(?:の\s*)?上限|(?:上限|最大)(?:\s*文字数)?)`;
  const explicitMaximum = new RegExp(String.raw`^${maximumLabel}\s*:?\s*${number}\s*${unit}$`);
  const limitOnly = new RegExp(String.raw`^(?:(?:文字数|${maximumLabel})\s*:?\s*)?(?:${range}|${bound}|${number}\s*${unit})$`);

  function clean(text) {
    return text.replace(/\s+/g, " ").trim();
  }

  function visibleText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (node.matches(ignoredText)) return "";
    const { display, visibility } = getComputedStyle(node);
    if (display === "none" || visibility !== "visible") return "";
    return [...node.childNodes].map(visibleText).join(" ");
  }

  function referencedText(field, attribute) {
    const root = field.getRootNode();
    return clean((field.getAttribute(attribute) || "").split(/\s+/).map(id => {
      const node = id && root.getElementById(id);
      // ARIA can deliberately reference a visually hidden label. Still skip form controls.
      return node && !node.matches(excludedText) ? [...node.childNodes].map(visibleText).join(" ") : "";
    }).join(" "));
  }

  function toNumber(token) {
    return Number(token.replaceAll(",", ""));
  }

  function classifyMetadata(text) {
    const source = text.normalize("NFKC").replace(/^※\s*|[。.]$/g, "").trim()
      .replace(/^\(\s*(.*?)\s*\)$/, "$1");
    const count = source.match(counter)?.groups;
    // An unlabelled fraction needs a character unit to count as metadata.
    if (count && (count.label || count.unit)) return { source, max: toNumber(count.max) };
    const maximum = source.match(explicitMaximum);
    if (maximum) return { source, max: toNumber(maximum[1]) };
    return limitOnly.test(source) ? { source } : null;
  }

  function readLimits(text) {
    const rules = [];
    const normalized = text.normalize("NFKC");
    const withoutRanges = normalized.replace(new RegExp(range, "g"), (source, min, max) => {
      rules.push({ source, min: toNumber(min), max: toNumber(max) });
      return " ";
    });
    for (const [source, digits, qualifier] of withoutRanges.matchAll(new RegExp(bound, "g"))) {
      const amount = toNumber(digits);
      const rule = { source };
      if (qualifier === "以上" || qualifier === "超") rule.min = amount + Number(qualifier === "超");
      if (["以内", "以下", "まで", "未満"].includes(qualifier)) rule.max = amount - Number(qualifier === "未満");
      rules.push(rule);
    }
    return rules.filter(({ min, max }) =>
      (min === undefined || Number.isSafeInteger(min)) && (max === undefined || Number.isSafeInteger(max)));
  }

  function headingText(node, field) {
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const candidates = node.matches(headings) ? [node] : [...node.querySelectorAll(headings)].reverse();
    for (const heading of candidates) {
      if (heading.closest(ignoredText) || !heading.getClientRects().length ||
          (heading.matches("label") && heading.control && heading.control !== field)) continue;
      const text = clean(visibleText(heading));
      if (text && !classifyMetadata(text)) return text;
    }
    return "";
  }

  function nearText(field, direction, { headingsOnly = false } = {}) {
    const fragments = [];
    const maxDepth = headingsOnly ? 5 : 3;
    for (let anchor = field, depth = 0; anchor?.parentElement && depth < maxDepth; anchor = anchor.parentElement, depth++) {
      if (anchor !== field && anchor.matches("form,fieldset,body")) break;
      let inspected = 0;
      for (let node = anchor[direction]; node && inspected < 3; node = node[direction]) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.matches(controls) || node.querySelector(controls) ||
              node.matches("fieldset,hr,iframe") ||
              (node.matches("label") && node.control && node.control !== field)) return fragments;
          if (direction === "nextSibling" && node.matches("label,legend,h1,h2,h3,h4,h5,h6")) return fragments;
        }
        const text = headingsOnly ? headingText(node, field) : clean(visibleText(node));
        if (!text) continue;
        // A prompt immediately preceding the next control usually describes that control.
        if (direction === "nextSibling" && node.nextElementSibling?.matches(controls) &&
            !node.matches?.("small,[role=note]")) return fragments;
        fragments.push(text);
        inspected++;
      }
      if (fragments.length) break;
    }
    return fragments;
  }

  function isCandidate(field) {
    return !excludedTypes.has(field.type) && !field.matches(":disabled") && !field.readOnly &&
      !field.closest(hidden) && getComputedStyle(field).visibility === "visible" &&
      field.getClientRects().length > 0;
  }

  function extract(field) {
    const label = referencedText(field, "aria-labelledby") || clean(field.getAttribute("aria-label") || "") ||
      clean([...(field.labels || [])].map(visibleText).join(" "));
    const describedBy = referencedText(field, "aria-describedby");
    const before = nearText(field, "previousSibling");
    const after = nearText(field, "nextSibling");
    const legend = clean(visibleText(field.closest("fieldset")?.querySelector(":scope > legend") || field));
    const nearbyQuestion = before.find(text => !classifyMetadata(text) &&
      !/^(?:[（(]\s*)?\d+\s*(?:文字|字|[~〜-])/.test(text.normalize("NFKC")));
    const nearby = before.length ? before : after;
    const question = label || nearbyQuestion ||
      (nearby.length && nearby.every(classifyMetadata) && nearText(field, "previousSibling", { headingsOnly: true })[0]) ||
      legend || describedBy;
    const closestLimit = fragments => fragments.map(readLimits).find(rules => rules.length) || [];
    const closestMetadataLimit = fragments => fragments.map(classifyMetadata).find(rule => Number.isSafeInteger(rule?.max));
    const metadataLimits = [closestMetadataLimit(before), closestMetadataLimit(after)].filter(Boolean);
    const uniqueRules = new Map();
    for (const rule of [...readLimits(question), ...readLimits(describedBy), ...closestLimit(before), ...closestLimit(after), ...metadataLimits]) {
      uniqueRules.set(rule.source, rule);
    }
    const requirements = [...uniqueRules.values()];
    const min = requirements.flatMap(rule => rule.min === undefined ? [] : [rule.min]);
    const max = requirements.flatMap(rule => rule.max === undefined ? [] : [rule.max]);
    return {
      index: fields.length + 1,
      type: field.localName === "input" ? field.type : field.localName,
      question,
      name: field.getAttribute("name") || "",
      id: field.id,
      maxLength: field.hasAttribute("maxlength") && field.maxLength >= 0 ? field.maxLength : null,
      placeholder: field.getAttribute("placeholder") || "",
      length: {
        min: min.length ? Math.max(...min) : null,
        max: max.length ? Math.min(...max) : null,
        requirements: requirements.map(rule => rule.source),
      },
    };
  }

  function walk(root) {
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (el.matches(controls) && isCandidate(el)) fields.push(extract(el));
      if (el.shadowRoot && !el.closest(hidden)) walk(el.shadowRoot);
      if (el.localName === "iframe" && el.contentDocument?.documentElement &&
          !el.closest(hidden) && el.getClientRects().length) walk(el.contentDocument.documentElement);
    }
  }

  walk(document.documentElement);
  return fields;
})();
