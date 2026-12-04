const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const panel = readFileSync(join(__dirname, "../smart-formfilled-chrome/sidepanel.js"), "utf8");
const profileCode = panel.slice(panel.indexOf("let profile ="), panel.indexOf("async function copyText"));
const { derivePhone, autoGenerateFields, migrateOldProfile } = Function(
  profileCode + "return { derivePhone, autoGenerateFields, migrateOldProfile };",
)();

const emptyPhone = { full: "", part1: "", part2: "", part3: "", hyphen: "", international: "" };

test("normalizes domestic and international inputs and derives every phone format", () => {
  for (const [input, part1, part2, part3] of [
    ["09012345678", "090", "1234", "5678"],
    ["07012345678", "070", "1234", "5678"],
    ["05012345678", "050", "1234", "5678"],
    ["０８０（１２３４）－５６７８", "080", "1234", "5678"],
    [" ＋８１　（９０） １２３４—５６７８ ", "090", "1234", "5678"],
    ["+819012345678", "090", "1234", "5678"],
    ["819012345678", "090", "1234", "5678"],
    ["81312345678", "03", "1234", "5678"],
    ["+81 (0)3 1234 5678", "03", "1234", "5678"],
    ["0312345678", "03", "1234", "5678"],
    ["0612345678", "06", "1234", "5678"],
    ["0112345678", "011", "234", "5678"],
    ["0221234567", "022", "123", "4567"],
    ["0225123456", "0225", "12", "3456"],
    ["0465123456", "0465", "12", "3456"],
    ["0123123456", "0123", "12", "3456"],
    ["0101234567", "010", "123", "4567"],
  ]) {
    assert.deepEqual(derivePhone(input), {
      full: part1 + part2 + part3,
      part1,
      part2,
      part3,
      hyphen: [part1, part2, part3].join("-"),
      international: ["+81", part1.slice(1), part2, part3].join("-"),
    }, input);
  }
  for (const input of ["", " () - ", "+12123456789", "090-ABC-5678", "819012345"]) {
    assert.deepEqual(derivePhone(input), emptyPhone, input);
  }
});

test("rebuilds all derived values from the selected phone inputs", () => {
  const profile = { phone: { ...derivePhone("08022223333"), full: "09011111111" } };
  autoGenerateFields(profile, "full");
  assert.deepEqual(profile.phone, derivePhone("09011111111"));

  profile.phone.part2 = "１２３４";
  autoGenerateFields(profile, "parts");
  assert.deepEqual(profile.phone, derivePhone("09012341111"));

  for (const part of ["part1", "part2", "part3"]) {
    const profile = { phone: { ...derivePhone("09011111111"), [part]: "" } };
    autoGenerateFields(profile, "parts");
    assert.deepEqual(profile.phone, emptyPhone);
  }
  profile.phone.full = "";
  autoGenerateFields(profile, "full");
  assert.deepEqual(profile.phone, emptyPhone);
});

test("moves legacy keys once, including empty legacy values", () => {
  const profile = { contact: { phone: "０９０-１２３４-５６７８" }, language: { toeflScore: "" } };
  assert.equal(migrateOldProfile(profile), true);
  autoGenerateFields(profile);
  assert.deepEqual(profile.phone, derivePhone("09012345678"));
  assert.deepEqual(profile.language, { toefl: "" });
  assert.equal(Object.hasOwn(profile, "contact"), false);
  assert.equal(profile.meta.legacyMigrationComplete, true);

  profile.phone.full = "";
  const saved = structuredClone(profile);
  assert.equal(migrateOldProfile(profile), false);
  assert.deepEqual(profile, saved);
  autoGenerateFields(profile);
  assert.deepEqual(profile.phone, emptyPhone);
});

test("cleans leftover legacy keys and preserves present destinations", () => {
  const profile = {
    contact: { phone: "09012345678", other: "keep" },
    phone: { ...derivePhone("08022223333"), full: "" },
    language: { toefl: "", toeflScore: "82", toeic: "900" },
  };
  assert.equal(migrateOldProfile(profile), true);
  autoGenerateFields(profile);
  assert.deepEqual(profile.contact, { other: "keep" });
  assert.deepEqual(profile.phone, emptyPhone);
  assert.deepEqual(profile.language, { toefl: "", toeic: "900" });

  const alreadyMigrated = { contact: { phone: "08022223333" }, phone: { full: "09011111111" } };
  assert.equal(migrateOldProfile(alreadyMigrated), true);
  assert.deepEqual(alreadyMigrated.phone, { full: "09011111111" });
  assert.equal(Object.hasOwn(alreadyMigrated, "contact"), false);
});
