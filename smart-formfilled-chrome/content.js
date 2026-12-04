// Runs in Chrome's isolated world only when the user requests analysis.
(() => {
  const editable = '[contenteditable=""],[contenteditable="true" i],[contenteditable="plaintext-only" i]';
  const controls = "input,textarea,select," + editable;
  const excludedTypes = new Set(["hidden", "button", "submit", "reset", "image", "file", "password"]);
  const excludedText = controls + ",option,button,output,script,style,template,noscript";
  const hidden = '[hidden],[inert],[aria-hidden="true"]';
  const ignoredText = excludedText + "," + hidden;
  const containers = "form,fieldset,section";
  const headings = "h1,h2,h3,h4,h5,h6,legend,dt,th,label,[role=heading]";
  const textBlocks = "div,p,span";
  const note = "small,[role=note]";
  const digits = String.raw`[0-9]+(?:,[0-9]{3})*`;
  const number = `(${digits})`;
  const unit = "(?:文字|字)";
  const qualifier = "(以内|以下|以上|まで|未満|超|程度|前後|目安)";
  const range = String.raw`${number}\s*(?:${unit})?\s*(?:[~〜–—−-]|から)\s*${number}\s*${unit}(?:以内|まで)?`;
  const bound = String.raw`${number}\s*${unit}\s*${qualifier}`;
  const maximumLabel = String.raw`(?:入力可能文字数|文字数\s*(?:の\s*)?上限|(?:上限|最大)(?:\s*文字数)?)`;
  const maximum = String.raw`${maximumLabel}\s*:?\s*${number}\s*${unit}(?:\s*(?:以内|以下|まで|未満))?`;
  const limitPhrase = `${range}|${maximum}|${bound}`;
  const limitOnly = new RegExp(String.raw`^(?:文字数\s*:?\s*)?(?:${limitPhrase}|${number}\s*${unit})$`);
  const countLabel = String.raw`(?:(?:現在|入力)\s*(?:の\s*)?)?文字数`;
  const counterEnd = String.raw`(?=$|[\s※(、。,.]|全角|半角|改行)`;
  const fraction = new RegExp(String.raw`^(?:(?<label>${countLabel})\s*:?\s*)?${digits}\s*(?<firstUnit>${unit})?\s*/\s*(?<max>${digits})(?:\s*(?<lastUnit>${unit}|characters?\b))?${counterEnd}`, "i");
  const remaining = new RegExp(String.raw`^(?:残り|あと)\s*${number}\s*${unit}(?:\s*(?:まで)?(?:入力|記入|使用)(?:することが)?(?:できます|可能です)|\s*まで)?`);
  const explicitMaximum = new RegExp(`^${maximum}${counterEnd}`);
  const badge = /^(?:必須(?:項目)?|任意(?:項目)?|選択必須|required|optional|\*)$/i;
  const formatWords = /^(?:全角|半角|文字|英数字|英字|数字|カナ|かな|カタカナ|ひらがな|スペース|空白|改行|記号|ハイフン|以下の形式|形式|入力方法|のみ|だけ|および|または|せず|行わず|なし|しない|禁止|不可|できます|できません|可|すべて|で|を|に|は|と|・|\/|\s)*$/;
  const formatAction = /(?:入力|記入|記載|作成|使用|書いて)(?:を|して|しないで|すること)?(?:ください|願います|できます|できません)?$/;
  const diagnostics = { crossOriginFrames: 0, skippedHidden: 0 };
  const entries = [];
  const groups = new Map();

  function clean(text) {
    return text.replace(/\s+/g, " ").trim();
  }

  function hiddenByContainer(element) {
    if (element.closest(hidden)) return true;
    for (let details = element.closest("details:not([open])"); details;
         details = details.parentElement?.closest("details:not([open])")) {
      if (details !== element && !details.querySelector(":scope > summary")?.contains(element)) return true;
    }
    return false;
  }

  function isBadge(text) {
    return badge.test(text.replace(/^[※【「\[\s*]+|[】」\]\s*]+$/g, "")) || /^\*+$/.test(text);
  }

  function visibleText(node, options = {}) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    const { includeHidden, omitBadges } = options;
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(includeHidden ? excludedText : ignoredText)) return "";
    if (!includeHidden) {
      const { display, visibility } = getComputedStyle(node);
      if (display === "none" || visibility !== "visible") return "";
      if (node.matches("details:not([open])")) {
        const summary = node.querySelector(":scope > summary");
        return summary ? visibleText(summary, options) : "";
      }
    }
    const text = [...node.childNodes].map(child => visibleText(child, options)).join(" ");
    return omitBadges && isBadge(clean(text.normalize("NFKC"))) ? "" : text;
  }

  function referencedText(field, attribute, omitBadges = false) {
    const root = field.getRootNode();
    const ids = (field.getAttribute(attribute) || "").match(/\S+/g) || [];
    return [...new Set(ids)].flatMap(id => {
      let matches = [...root.querySelectorAll("#" + CSS.escape(id))];
      if (matches.length > 1) {
        const container = field.closest(containers);
        matches = container ? matches.filter(node => node.closest(containers) === container) : [];
      }
      if (matches.length !== 1 || matches[0].closest(excludedText)) return [];
      // ARIA can deliberately reference a visually hidden label.
      const text = clean(visibleText(matches[0], { includeHidden: true, omitBadges }));
      return text ? [text] : [];
    });
  }

  function toNumber(token) {
    return Number(token.replaceAll(",", ""));
  }

  // Match the normalized text for parsing, then locate the same boundary in the original text.
  function originalOffset(text, offset) {
    let start = 0;
    let end = text.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      if (text.slice(0, middle).normalize("NFKC").length < offset) start = middle + 1;
      else end = middle;
    }
    return start;
  }

  function classify(text, { title = 0, help = false } = {}) {
    const fragment = { text, title, kind: "question" };
    const normalized = text.normalize("NFKC");
    const source = normalized.replace(/^[※\s]+|\s+$/g, "").replace(/^\(\s*(.*?)\s*\)$/, "$1");
    const count = source.match(fraction);
    const available = source.match(remaining);
    const maximum = source.match(explicitMaximum);
    const match = count || available || maximum;
    if (match) {
      const bare = count && !count.groups.label && !count.groups.firstUnit && !count.groups.lastUnit;
      const tail = source.slice(match[0].length);
      // An unlabelled number pair followed by ordinary prose can itself be part of a question.
      if (!bare || !tail || /^\s*[※(、。,.]/.test(tail)) {
        const sourceStart = normalized.indexOf(source);
        const tailStart = originalOffset(text, sourceStart + match[0].length);
        const tailEnd = tail ? originalOffset(text, sourceStart + source.length) : tailStart;
        return {
          ...fragment,
          kind: "counter",
          bare: Boolean(bare),
          remaining: Boolean(available),
          amount: toNumber(count ? count.groups.max : match[1]) - Number(match[0].endsWith("未満")),
          source: match[0],
          help: text.slice(tailStart, tailEnd).replace(/^[\s※、。,.]+/, "").trim(),
        };
      }
    }
    const instruction = source.replace(new RegExp(limitPhrase, "g"), "")
      .replace(/[()、。,.]/g, "").trim();
    const metadata = source.replace(/[\s。.!]+$/g, "");
    if (help || isBadge(metadata) || limitOnly.test(metadata) ||
        (formatAction.test(instruction) && formatWords.test(instruction.replace(formatAction, ""))) ||
        (instruction && formatWords.test(instruction))) fragment.kind = "help";
    return fragment;
  }

  function readLimits(text) {
    return [...text.normalize("NFKC").matchAll(new RegExp(limitPhrase, "g"))]
      .flatMap(([source, rangeMin, rangeMax, max, amount, qualifier]) => {
        const rule = { source };
        if (rangeMin !== undefined) {
          rule.min = toNumber(rangeMin);
          rule.max = toNumber(rangeMax);
        } else if (max !== undefined) {
          rule.max = toNumber(max) - Number(source.endsWith("未満"));
        } else {
          const count = toNumber(amount);
          if (qualifier === "以上" || qualifier === "超") rule.min = count + Number(qualifier === "超");
          if (["以内", "以下", "まで", "未満"].includes(qualifier)) rule.max = count - Number(qualifier === "未満");
        }
        return [rule].filter(({ min, max }) =>
          (min === undefined || Number.isSafeInteger(min)) && (max === undefined || Number.isSafeInteger(max)));
      });
  }

  function titleRank(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return 0;
    if (node.matches(headings)) return 3;
    if (!node.matches(textBlocks) || node.querySelector(controls)) return 0;
    if (/title|question|heading|label/i.test(node.id + " " + (node.getAttribute("class") || ""))) return 2;
    for (let previous = node.previousSibling; previous; previous = previous.previousSibling) {
      if (previous.matches?.(controls) || previous.querySelector?.(controls) || clean(visibleText(previous))) return 0;
    }
    return 1;
  }

  function fragmentFrom(node) {
    const text = clean(visibleText(node));
    if (!text) return null;
    let title = titleRank(node);
    for (const heading of node.querySelectorAll?.(headings + "," + textBlocks) || []) {
      const rank = titleRank(heading);
      if (rank > title && !heading.closest(ignoredText) && clean(visibleText(heading)) === text) title = rank;
    }
    const fragment = classify(text, { title, help: node.matches?.(note) });
    if (fragment.kind === "question") fragment.text = clean(visibleText(node, { omitBadges: true }));
    return fragment;
  }

  function controlBoundary(node, field, group) {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    return node.matches(controls + ",fieldset,section,form,hr,iframe") || node.querySelector(controls) ||
      (node.matches("label") && node.control && (group || node.control !== field));
  }

  function nearFragments(field, direction, group) {
    for (let anchor = field; anchor.parentNode; anchor = anchor.parentElement) {
      if (anchor !== field && anchor.matches(containers + ",body")) break;
      const fragments = [];
      for (let node = anchor[direction]; node && fragments.length < 3; node = node[direction]) {
        if (controlBoundary(node, field, group)) {
          if (direction === "nextSibling" && (node.matches(controls) || node.querySelector(controls))) {
            // A prompt introducing the next control can have its own counter before that control.
            const nextPrompt = fragments.findIndex(({ kind, bare }) => kind === "question" || bare);
            if (nextPrompt !== -1) return fragments.slice(0, nextPrompt);
          }
          return fragments;
        }
        const fragment = fragmentFrom(node);
        if (fragment) fragments.push(fragment);
      }
      if (fragments.length || !anchor.parentElement) return fragments;
    }
    return [];
  }

  function questionCandidate(fragment, otherQuestion) {
    return fragment.kind === "question" || (fragment.bare && fragment.title > 0 && !otherQuestion);
  }

  function bestQuestion(fragments, otherQuestion) {
    return fragments.reduce((best, fragment) =>
      questionCandidate(fragment, otherQuestion) && (!best || fragment.title > best.title) ? fragment : best, null);
  }

  function containerHeadings(field, group) {
    const bareTitles = [];
    for (let anchor = field; anchor.parentNode; anchor = anchor.parentElement) {
      if (anchor !== field && anchor.matches(containers + ",body")) break;
      const candidates = [];
      for (let node = anchor.previousElementSibling; node; node = node.previousElementSibling) {
        if (node.matches(containers + ",iframe")) break;
        if (controlBoundary(node, field, group) || node.closest(ignoredText)) continue;
        const pending = [node];
        while (pending.length) {
          const element = pending.pop();
          if (element.closest(ignoredText) || hiddenByContainer(element) || !element.getClientRects().length ||
              (element.matches("label") && element.control && (group || element.control !== field))) continue;
          const fragment = fragmentFrom(element);
          if (!fragment) continue;
          if (fragment.title && questionCandidate(fragment, false)) candidates.push(fragment);
          // Nested elements displaying the current count or formatting a badge belong to that fragment.
          if (fragment.kind === "question") pending.push(...[...element.children].reverse());
        }
      }
      if (candidates.some(fragment => fragment.kind === "question")) return candidates;
      bareTitles.push(...candidates.filter(fragment => questionCandidate(fragment, false)));
      if (!anchor.parentElement) break;
    }
    return bareTitles;
  }

  function labelTexts(field, omitBadges = true) {
    const referenced = referencedText(field, "aria-labelledby", omitBadges);
    const ariaLabel = clean(field.getAttribute("aria-label") || "");
    const labels = [...(field.labels || [])].filter(label => !label.closest(editable))
      .map(label => clean(visibleText(label, { omitBadges }))).filter(Boolean);
    return [referenced, ariaLabel ? [ariaLabel] : [], labels];
  }

  function optionLabel(field, question) {
    const labels = labelTexts(field, false).filter(texts => texts.length).map(texts => texts.join(" "));
    return labels.find(label => label !== question) ?? labels[0] ?? "";
  }

  function placeholderQuestion(placeholder) {
    const text = clean(placeholder);
    const normalized = text.normalize("NFKC");
    const limits = String.raw`(?:${limitPhrase})(?:[\s、,・]+(?:${limitPhrase}))*`;
    const phrases = new RegExp(String.raw`\(\s*${limits}\s*\)|${limits}`, "g");
    let question = "";
    let position = 0;
    for (const match of normalized.matchAll(phrases)) {
      question += text.slice(position, originalOffset(text, match.index));
      position = originalOffset(text, match.index + match[0].length);
    }
    return clean(question + text.slice(position)).replace(/^[、,。\s]+|[、,\s]+$/g, "");
  }

  function extract(field, group) {
    const before = nearFragments(field, "previousSibling", group);
    const after = nearFragments(field, "nextSibling", group);
    const describedBy = (group || [field]).flatMap(member => referencedText(member, "aria-describedby"));
    const labels = group ? [] : labelTexts(field).map(texts => texts.map(text => classify(text, { title: 3 })));
    const legend = field.closest("fieldset")?.querySelector(":scope > legend");
    const legendFragment = legend && fragmentFrom(legend);
    const localQuestion = [...labels.flat(), ...before].some(fragment => fragment.kind === "question");
    const headings = group || !localQuestion ? containerHeadings(field, group) : [];
    const otherQuestion = [...labels.flat(), ...before, ...headings, ...after, legendFragment]
      .some(fragment => fragment?.kind === "question");
    const label = labels.map(fragments => fragments.filter(fragment => questionCandidate(fragment, otherQuestion))
      .map(fragment => fragment.text).join(" ")).find(Boolean);
    const legendQuestion = legendFragment && questionCandidate(legendFragment, otherQuestion) ? legendFragment.text : "";
    const ancestorQuestion = bestQuestion(headings, otherQuestion)?.text;
    const beforeQuestion = bestQuestion(before, otherQuestion)?.text;
    const afterQuestion = after.find(fragment => questionCandidate(fragment, otherQuestion))?.text;
    const placeholder = field.getAttribute("placeholder") || "";
    let question = (group ? legendQuestion || ancestorQuestion || beforeQuestion : label || beforeQuestion ||
      ancestorQuestion || legendQuestion) || afterQuestion || "";
    let questionSource;
    if (!question && placeholder) {
      const fallback = placeholderQuestion(placeholder);
      if (fallback && questionCandidate(classify(fallback, { title: 3 }), false)) {
        question = fallback;
        questionSource = "placeholder";
      }
    }
    if (!question) {
      question = describedBy.find(text => questionCandidate(classify(text), false)) || "";
    }

    const nearby = [...before, ...after];
    const descriptions = describedBy.map(text => classify(text));
    const counters = nearby.filter(fragment => fragment.kind === "counter" && !questionCandidate(fragment, otherQuestion));
    const remainingCount = [...counters, ...descriptions].some(fragment => fragment.remaining);
    const empty = remainingCount && field.matches("input,textarea") && field.value.length === 0;
    const counterRule = ({ amount, remaining, source }) => ({
      source,
      max: Number.isSafeInteger(amount) && (!remaining || empty) ? amount : undefined,
    });
    const counterRules = counters.map(counterRule);
    const questionRules = readLimits(questionSource ? placeholder : question);
    const descriptionRules = descriptions.flatMap(fragment => fragment.kind === "counter"
      ? [counterRule(fragment), ...readLimits(fragment.help)] : readLimits(fragment.text));
    const nearbyRules = nearby.flatMap(fragment => readLimits(fragment.kind === "counter" ? fragment.help : fragment.text));
    if (!questionSource) nearbyRules.push(...readLimits(placeholder));
    const sources = [questionRules, descriptionRules, counterRules, nearbyRules];
    const bounds = (key, combine) => {
      const rules = sources.find(rules => rules.some(rule => rule[key] !== undefined));
      return rules ? combine(...rules.flatMap(rule => rule[key] === undefined ? [] : [rule[key]])) : null;
    };
    const requirements = [...new Set([...questionRules, ...descriptionRules, ...nearbyRules, ...counterRules]
      .map(({ source }) => source))];
    const help = [...before].reverse().concat(after).flatMap(fragment => {
      if (fragment.kind === "help") return [fragment.text];
      return fragment.help && !questionCandidate(fragment, otherQuestion) ? [fragment.help] : [];
    });
    let type = field.localName;
    if (group) type = field.type + "-group";
    else if (type === "input") type = field.type;
    else if (field.matches(editable) && type !== "textarea" && type !== "select") type = "richtext";
    const result = {
      type,
      question,
      name: field.getAttribute("name") || "",
      id: field.id,
      maxLength: field.hasAttribute("maxlength") && field.maxLength >= 0 ? field.maxLength : null,
      placeholder,
      description: [...new Set([...describedBy, ...help])].join(" "),
      length: { min: bounds("min", Math.max), max: bounds("max", Math.min), requirements },
    };
    if (questionSource) result.questionSource = questionSource;
    if (group) {
      result.options = group.map(member => optionLabel(member));
    } else if (type === "select") {
      result.options = [...field.options].map(option => clean(option.label));
    }
    return result;
  }

  function isChoice(field) {
    return field.type === "radio" || field.type === "checkbox";
  }

  function addField(field) {
    const name = field.getAttribute("name");
    if (name && isChoice(field)) {
      const owner = field.form || field.getRootNode();
      if (!groups.has(owner)) groups.set(owner, new Map());
      const ownerGroups = groups.get(owner);
      const key = field.type + ":" + name;
      if (ownerGroups.has(key)) {
        ownerGroups.get(key).push(field);
        return;
      }
      const group = [field];
      ownerGroups.set(key, group);
      entries.push({ field, group });
    } else {
      entries.push({ field });
    }
  }

  function mergeAdjacentChoices() {
    const extracted = entries.map(({ field, group }, position) => {
      const index = position + 1;
      const result = { index, ...extract(field, group) };
      if (!isChoice(field) || group?.length > 1) return { result };

      // An unnamed choice can use its own label as the standalone question.
      let choice = result;
      if (!group && result.question && result.question === labelTexts(field)[2].join(" ")) {
        const context = extract(field, [field]);
        if (context.question) choice = { index, ...context };
      }
      return { result, field, choice };
    });

    const fields = [];
    for (let start = 0; start < extracted.length;) {
      const { result, field, choice } = extracted[start];
      let end = start + 1;
      if (choice?.question) {
        for (; end < extracted.length; end++) {
          const next = extracted[end];
          if (next.choice?.question !== choice.question || next.field.form !== field.form ||
              next.field.type !== field.type) break;
        }
      }
      if (end === start + 1) {
        fields.push(result);
      } else {
        const options = extracted.slice(start, end).map(member => optionLabel(member.field, choice.question));
        fields.push({ ...choice, type: field.type + "-group", options });
      }
      start = end;
    }
    return fields;
  }

  function isEligible(field) {
    return !excludedTypes.has(field.type) && !field.matches(":disabled") && !field.readOnly &&
      !field.parentElement?.closest(editable);
  }

  function isHidden(field) {
    return hiddenByContainer(field) || getComputedStyle(field).visibility !== "visible" ||
      !field.getClientRects().length;
  }

  function walk(root, ancestorHidden = false) {
    const walker = (root.ownerDocument || root).createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let element = walker.nextNode(); element; element = walker.nextNode()) {
      if (element.matches(controls) && isEligible(element)) {
        if (ancestorHidden || isHidden(element)) diagnostics.skippedHidden++;
        else addField(element);
      }
      if (element.shadowRoot) walk(element.shadowRoot, ancestorHidden || hiddenByContainer(element));
      if (element.localName === "iframe") {
        const frameDocument = element.contentDocument;
        if (frameDocument?.documentElement) walk(frameDocument, ancestorHidden || isHidden(element));
        else if (element.contentWindow && !frameDocument) diagnostics.crossOriginFrames++;
      }
    }
  }

  walk(document);
  const fields = mergeAdjacentChoices();
  return { fields, diagnostics };
})();
