const SCHEMA = [
  {
    title: "基本情報",
    sections: [
      {
        title: "氏名",
        fields: [
          ["basic.lastName", "姓"],
          ["basic.firstName", "名"],
          ["basic.fullName", "氏名"],
          ["basic.lastNameRoman", "ローマ字 姓"],
          ["basic.firstNameRoman", "ローマ字 名"],
          ["basic.fullNameRoman", "ローマ字 氏名"]
        ]
      },
      {
        title: "連絡先",
        fields: [
          ["basic.email", "メールアドレス"],
          ["phone.full", "携帯電話番号（全部）"],
          ["phone.part1", "携帯電話番号①"],
          ["phone.part2", "携帯電話番号②"],
          ["phone.part3", "携帯電話番号③"],
          ["phone.hyphen", "携帯電話番号（ハイフン付き）"],
          ["phone.international", "携帯電話番号（国際形式）"]
        ]
      },
      {
        title: "住所",
        fields: [
          ["address.postalCode", "郵便番号"],
          ["address.prefecture", "都道府県"],
          ["address.city", "市区町村"],
          ["address.street", "番地"],
          ["address.building", "建物名"],
          ["address.full", "住所（全文）"]
        ]
      }
    ]
  },
  {
    title: "学歴",
    sections: [
      {
        title: "小学校",
        fields: [
          ["education.elementary.name", "小学校名"],
          ["education.elementary.entry", "入学年月"],
          ["education.elementary.graduation", "卒業年月"]
        ]
      },
      {
        title: "中学校",
        fields: [
          ["education.juniorHigh.name", "中学校名"],
          ["education.juniorHigh.entry", "入学年月"],
          ["education.juniorHigh.graduation", "卒業年月"]
        ]
      },
      {
        title: "高等学校",
        fields: [
          ["education.highSchool.name", "高等学校名"],
          ["education.highSchool.entry", "入学年月"],
          ["education.highSchool.graduation", "卒業年月"]
        ]
      },
      {
        title: "大学",
        fields: [
          ["education.university.name", "大学名"],
          ["education.university.faculty", "学部名"],
          ["education.university.department", "学科名"],
          ["education.university.entry", "入学年月"],
          ["education.university.graduation", "卒業年月"]
        ]
      },
      {
        title: "大学院",
        fields: [
          ["education.graduate.name", "大学院名"],
          ["education.graduate.faculty", "研究科名"],
          ["education.graduate.department", "専攻・コース名"],
          ["education.graduate.entry", "入学年月"],
          ["education.graduate.graduation", "修了予定年月"],
          ["education.graduate.advisor", "指導教員氏名"],
          ["education.graduate.lab", "研究室またはゼミ名"]
        ]
      },
      {
        title: "その他",
        fields: [
          ["education.other", "その他学歴・活動"]
        ]
      }
    ]
  },
  {
    title: "語学・資格",
    sections: [
      {
        title: "英語",
        fields: [
          ["language.toeic", "TOEICスコア"],
          ["language.toefl", "TOEFLスコア"],
          ["language.ielts", "IELTSスコア"],
          ["language.englishLevel", "英語レベル"]
        ]
      },
      {
        title: "日本語・その他",
        fields: [
          ["language.jlpt", "JLPT"],
          ["language.other", "その他語学に関する資格等"]
        ]
      }
    ]
  },
  {
    title: "研究・経験",
    sections: [
      {
        title: "研究",
        fields: [
          ["research.theme", "研究テーマ"],
          ["research.summary", "研究概要"],
          ["research.thesis", "論文・卒論・修論テーマ"]
        ]
      },
      {
        title: "経験",
        fields: [
          ["experience.internship", "インターン経験"],
          ["experience.project", "プロジェクト経験"],
          ["experience.partTime", "アルバイト経験"],
          ["experience.other", "その他経験"]
        ]
      }
    ]
  },
  {
    title: "ESテンプレート",
    sections: [
      {
        title: "エントリーシート",
        fields: [
          ["templates.selfPr", "自己PR"],
          ["templates.motivation", "志望動機"],
          ["templates.gakuchika", "学生時代に力を入れたこと"],
          ["templates.research", "研究内容説明"]
        ]
      }
    ]
  }
];

let profile = {};
let profileLoaded = false;
let profileBusy = false;
let phoneEditSource = "full";
let manualProfileFields = new Set();

const PHONE_PART_PATHS = ["phone.part1", "phone.part2", "phone.part3"];
const PHONE_DISPLAY_PATHS = ["phone.hyphen", "phone.international"];

// Area codes based on MIC's area code list.
// https://www.soumu.go.jp/main_content/000141817.pdf
const LANDLINE_AREA_CODES = new Set(`
  03 06
  011 015 017 019 022 023 024 025 026 027 028 029 042 043 044 045 046 047 048 049
  052 053 054 055 058 059 072 073 076 077 078 079 082 083 084 086 087 088 089 092
  093 095 096 097 098 099
  0123 0124 0125 0126 0133 0134 0135 0136 0137 0138 0139 0142 0143 0144 0145 0146
  0152 0153 0154 0156 0157 0158 0162 0163 0164 0165 0166 0167 0172 0173 0174 0175
  0176 0178 0179 0182 0183 0184 0185 0186 0187 0191 0192 0193 0194 0195 0197 0198
  0220 0223 0224 0225 0226 0228 0229 0233 0234 0235 0237 0238 0240 0241 0242 0243
  0244 0246 0247 0248 0250 0254 0255 0256 0257 0258 0259 0260 0261 0263 0264 0265
  0266 0267 0268 0269 0270 0274 0277 0278 0279 0280 0282 0283 0284 0285 0287 0288
  0289 0291 0293 0294 0295 0296 0297 0299 0422 0428 0436 0438 0439 0460 0463 0465
  0466 0467 0470 0475 0476 0478 0479 0480 0493 0494 0495 0531 0532 0533 0536 0537
  0538 0539 0544 0545 0547 0548 0550 0551 0553 0554 0555 0556 0557 0558 0561 0562
  0563 0564 0565 0566 0567 0568 0569 0572 0573 0574 0575 0576 0577 0578 0581 0584
  0585 0587 0594 0595 0596 0597 0598 0599 0721 0725 0735 0736 0737 0738 0739 0740
  0742 0743 0744 0745 0746 0747 0748 0749 0761 0763 0765 0766 0767 0768 0770 0771
  0772 0773 0774 0776 0778 0779 0790 0791 0794 0795 0796 0797 0798 0799 0820 0823
  0824 0826 0827 0829 0833 0834 0835 0836 0837 0838 0845 0846 0847 0848 0852 0853
  0854 0855 0856 0857 0858 0859 0863 0865 0866 0867 0868 0869 0875 0877 0879 0880
  0883 0884 0885 0887 0889 0892 0893 0894 0895 0896 0897 0898 0920 0930 0940 0942
  0943 0944 0946 0947 0948 0949 0952 0954 0955 0956 0957 0959 0964 0965 0966 0967
  0968 0969 0972 0973 0974 0977 0978 0979 0980 0982 0983 0984 0985 0986 0987 0993
  0994 0995 0996 0997
`.trim().split(/\s+/));

const DERIVED_PROFILE_FIELDS = [
  { path: "basic.fullName", components: ["basic.lastName", "basic.firstName"], separator: " " },
  { path: "basic.fullNameRoman", components: ["basic.lastNameRoman", "basic.firstNameRoman"], separator: " " },
  { path: "address.full", components: ["address.prefecture", "address.city", "address.street", "address.building"], separator: "" },
];

function getByPath(obj, path) {
  return path.split(".").reduce((acc, key) => acc?.[key], obj);
}

function setByPath(obj, path, value) {
  const keys = path.split(".");
  let cur = obj;
  for (const key of keys.slice(0, -1)) {
    cur[key] ??= {};
    cur = cur[key];
  }
  cur[keys[keys.length - 1]] = value;
}

function stripPhoneFormatting(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\s()\p{Dash_Punctuation}−]/gu, "");
}

function normalizePhone(value) {
  const digits = stripPhoneFormatting(value);
  const domestic = digits.replace(/^(?:\+81|81(?=\d{9,10}$))0?(?=[1-9])/, "0");
  return /^0\d+$/.test(domestic) ? domestic : "";
}

function splitPhone(full) {
  if (full.length === 11 && /^0[5789]0/.test(full)) {
    return [full.slice(0, 3), full.slice(3, 7), full.slice(7)];
  }
  if (full.length !== 10) return ["", "", ""];

  const areaLength = [4, 3, 2].find(length => LANDLINE_AREA_CODES.has(full.slice(0, length))) ?? 3;
  return [full.slice(0, areaLength), full.slice(areaLength, -4), full.slice(-4)];
}

function derivePhone(value) {
  const full = normalizePhone(value);
  const [part1, part2, part3] = splitPhone(full);
  return {
    full,
    part1,
    part2,
    part3,
    hyphen: part1 ? `${part1}-${part2}-${part3}` : "",
    international: part1 ? `+81-${part1.slice(1)}-${part2}-${part3}` : "",
  };
}

function migrateOldProfile(data = profile) {
  if (getByPath(data, "meta.legacyMigrationComplete") === true) return false;

  for (const [section, oldKey, newPath] of [
    ["contact", "phone", "phone.full"],
    ["language", "toeflScore", "language.toefl"],
  ]) {
    const oldSection = data[section];
    if (!oldSection || !Object.hasOwn(oldSection, oldKey)) continue;
    if (getByPath(data, newPath) === undefined) {
      setByPath(data, newPath, oldSection[oldKey]);
    }
    delete oldSection[oldKey];
    if (!Object.keys(oldSection).length) delete data[section];
  }
  setByPath(data, "meta.legacyMigrationComplete", true);
  return true;
}

function autoGenerateFields(data = profile, source = "full") {
  let phoneInput = getByPath(data, "phone.full");
  if (source === "parts") {
    const parts = PHONE_PART_PATHS.map(path => stripPhoneFormatting(getByPath(data, path)));
    phoneInput = parts.every(Boolean) ? parts.join("") : "";
  }
  data.phone = { ...data.phone, ...derivePhone(phoneInput) };

  const manualFields = getByPath(data, "meta.manualFields") ?? [];
  for (const { path, components, separator } of DERIVED_PROFILE_FIELDS) {
    if (manualFields.includes(path)) continue;
    setByPath(data, path, components.map(part => getByPath(data, part) ?? "").join(separator).trim());
  }
}

async function loadProfile() {
  if (profileBusy || profileLoaded) return;
  profileBusy = true;
  retryProfileBtn.disabled = true;
  profileStatus.textContent = "";
  try {
    const result = await chrome.storage.local.get("profile");
    const loaded = result.profile ?? {};
    const migrated = migrateOldProfile(loaded);
    autoGenerateFields(loaded);
    if (migrated && result.profile !== undefined) {
      await chrome.storage.local.set({ profile: loaded });
    }

    profile = loaded;
    manualProfileFields = new Set(getByPath(profile, "meta.manualFields") ?? []);
    renderInsertView();
    renderEditView();
    profileLoaded = true;
    retryProfileBtn.classList.add("hidden");
  } catch (error) {
    profileStatus.textContent = `プロフィールの読み込みに失敗しました（${error.message}）。`;
    retryProfileBtn.classList.remove("hidden");
  } finally {
    profileBusy = false;
    saveProfileBtn.disabled = !profileLoaded;
    retryProfileBtn.disabled = false;
  }
}

async function saveProfile() {
  if (!profileLoaded || profileBusy) return;
  profileBusy = true;
  saveProfileBtn.disabled = true;
  editProfileView.inert = true;
  profileStatus.textContent = "";
  try {
    const updated = structuredClone(profile);
    editProfileView.querySelectorAll("[data-path]:not([readonly])").forEach((el) => {
      setByPath(updated, el.dataset.path, el.value);
    });
    setByPath(updated, "meta.manualFields", [...manualProfileFields]);
    autoGenerateFields(updated, phoneEditSource);
    await chrome.storage.local.set({ profile: updated });

    profile = updated;
    phoneEditSource = "full";
    renderInsertView();
    renderEditView();
    profileStatus.textContent = "プロフィールを保存しました。";
  } catch (error) {
    profileStatus.textContent = `プロフィールの保存に失敗しました（${error.message}）。`;
  } finally {
    profileBusy = false;
    saveProfileBtn.disabled = false;
    editProfileView.inert = false;
  }
}

function trackProfileEdit({ target }) {
  const path = target.dataset.path;
  if (path === "phone.full") phoneEditSource = "full";
  if (PHONE_PART_PATHS.includes(path)) phoneEditSource = "parts";

  for (const { path: fullPath, components, separator } of DERIVED_PROFILE_FIELDS) {
    if (path === fullPath) manualProfileFields.add(path);
    if (!components.includes(path) || manualProfileFields.has(fullPath)) continue;

    const input = key => editProfileView.querySelector(`[data-path="${key}"]`);
    input(fullPath).value = components.map(part => input(part).value).join(separator).trim();
  }
}

async function copyText(value, status = document.getElementById("copyStatus")) {
  try {
    await navigator.clipboard.writeText(String(value));
    status.textContent = "コピーしました。";
  } catch {
    status.textContent = "コピーできませんでした。表示されている本文を選択してコピーしてください。";
  }
}

function createInsertButton(label, value) {
  const btn = document.createElement("button");
  btn.className = "item";

  btn.innerHTML = `
    <div class="item-label">${escapeHtml(label)}</div>
    <div class="item-value">${escapeHtml(value)}</div>
  `;

  btn.addEventListener("click", () => {
    copyText(value);
  });

  return btn;
}

function renderInsertView() {
  const root = document.getElementById("insertView");
  root.innerHTML = "";

  SCHEMA.forEach((group) => {
    const block = document.createElement("section");
    block.className = "block";

    const title = document.createElement("div");
    title.className = "block-title";
    title.textContent = group.title;
    block.appendChild(title);

    group.sections.forEach((section) => {
      const validFields = section.fields.filter(([path]) => {
        const value = getByPath(profile, path);
        return value !== undefined && value !== null && String(value).trim() !== "";
      });

      if (!validFields.length) return;

      const sub = document.createElement("div");
      sub.className = "sub-block";

      const subTitle = document.createElement("div");
      subTitle.className = "sub-title";
      subTitle.textContent = section.title;
      sub.appendChild(subTitle);

      validFields.forEach(([path, label]) => {
        const value = getByPath(profile, path);
        sub.appendChild(createInsertButton(label, value));
      });

      block.appendChild(sub);
    });

    if (block.children.length > 1) {
      root.appendChild(block);
    }
  });

  if (!root.innerHTML.trim()) {
    root.innerHTML = `<div class="empty">まだ資料が登録されていません。「資料編集」から入力してください。</div>`;
  }
}

function renderEditView() {
  const root = editProfileView;
  root.innerHTML = "";

  SCHEMA.forEach((group) => {
    const block = document.createElement("section");
    block.className = "block";

    const title = document.createElement("div");
    title.className = "block-title";
    title.textContent = group.title;
    block.appendChild(title);

    group.sections.forEach((section) => {
      const sub = document.createElement("div");
      sub.className = "sub-block";

      const subTitle = document.createElement("div");
      subTitle.className = "sub-title";
      subTitle.textContent = section.title;
      sub.appendChild(subTitle);

      section.fields.forEach(([path, label]) => {
        const labelEl = document.createElement("div");
        labelEl.className = "edit-label";
        labelEl.textContent = label;

        const isLong =
          path.includes("summary") ||
          path.includes("experience") ||
          path.includes("templates") ||
          path.includes("other") ||
          path.includes("research") ||
          path.includes("thesis");

        const input = document.createElement(isLong ? "textarea" : "input");
        input.dataset.path = path;
        input.placeholder = label;
        input.value = getByPath(profile, path) ?? "";
        input.readOnly = PHONE_DISPLAY_PATHS.includes(path);

        sub.appendChild(labelEl);
        sub.appendChild(input);
      });

      block.appendChild(sub);
    });

    root.appendChild(block);
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const saveProfileBtn = document.getElementById("saveBtn");
const retryProfileBtn = document.getElementById("retryProfileBtn");
const profileStatus = document.getElementById("profileStatus");
const editProfileView = document.getElementById("editView");

saveProfileBtn.addEventListener("click", saveProfile);
retryProfileBtn.addEventListener("click", loadProfile);
editProfileView.addEventListener("input", trackProfileEdit);

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => {
      t.classList.remove("active");
    });

    tab.classList.add("active");

    const target = tab.dataset.tab;

    document.querySelectorAll(".view").forEach((view) => {
      view.classList.toggle("hidden", view.id !== `${target}View`);
    });
  });
});

loadProfile();
