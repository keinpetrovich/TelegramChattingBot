import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONSENT,
  REVIEW,
  advance,
  answer,
  finishMulti,
  normalizePhone,
  startRegistration,
  toggleOption,
  type RegistrationState,
  type Reply,
} from "../src/registration/flow.ts";
import type { Profile } from "../src/registration/profiles.ts";
import { NCR, NEEDS, REGIONS } from "../src/registration/questions.ts";
import { formatAnswers, toCsv } from "../src/registration/summary.ts";

const text = (t: string): Reply => ({ type: "text", text: t });
const option = (index: number): Reply => ({ type: "option", index });
const skip: Reply = { type: "skip" };

function ok(state: RegistrationState, reply: Reply): RegistrationState {
  const result = answer(state, reply);
  assert.equal(result.status, "next", `expected to move on from "${state.step}", got ${JSON.stringify(result)}`);
  return (result as { state: RegistrationState }).state;
}

function pickNeeds(state: RegistrationState, ...keys: string[]): RegistrationState {
  assert.equal(state.step, "needs");
  for (const key of keys) state = toggleOption(state, NEEDS.findIndex((n) => n.key === key));
  const result = finishMulti(state);
  assert.equal(result.status, "next");
  return (result as { state: RegistrationState }).state;
}

/** Answers every base question (step 2) and stops at the needs question. */
function throughBaseQuestions(region = REGIONS.indexOf("III – Central Luzon")): RegistrationState {
  let s = advance(startRegistration());
  s = ok(s, text("Juan Dela Cruz"));
  s = ok(s, text("30"));
  s = ok(s, text("0917 123 4567"));
  s = ok(s, option(region));
  if (s.step === "province") s = ok(s, text("Pampanga"));
  s = ok(s, text("San Fernando"));
  s = ok(s, skip); // barangay
  s = ok(s, option(5)); // education
  s = ok(s, option(4)); // employment status
  s = ok(s, text("Driving, cooking"));
  s = ok(s, skip); // experience
  return s;
}

test("registration starts with consent, then asks the full name", () => {
  const s = startRegistration();
  assert.equal(s.step, CONSENT);
  assert.equal(advance(s).step, "fullName");
});

test("the base questions are asked in order and stored", () => {
  const s = throughBaseQuestions();
  assert.equal(s.step, "needs");
  assert.deepEqual(s.answers, {
    fullName: "Juan Dela Cruz",
    age: 30,
    mobile: "+639171234567",
    region: "III – Central Luzon",
    province: "Pampanga",
    city: "San Fernando",
    education: "College graduate",
    employmentStatus: "Unemployed",
    skills: "Driving, cooking",
  });
});

test("NCR fills in the province automatically", () => {
  const s = throughBaseQuestions(REGIONS.indexOf(NCR));
  assert.equal(s.answers.province, "Metro Manila");
});

test("people under 18 are stopped", () => {
  let s = advance(startRegistration());
  s = ok(s, text("Ana Santos"));
  const result = answer(s, text("16"));
  assert.equal(result.status, "stop");
});

test("bad answers are rejected with a reason", () => {
  let s = advance(startRegistration());
  assert.equal(answer(s, text("   ")).status, "retry");
  assert.equal(answer(s, text("12345")).status, "retry", "a name needs letters");
  assert.equal(answer(s, skip).status, "retry", "full name is required");
  s = ok(s, text("Ana Santos"));
  assert.equal(answer(s, text("thirty")).status, "retry");
  assert.equal(answer(s, text("200")).status, "retry");
  s = ok(s, text("25"));
  assert.equal(answer(s, text("12345")).status, "retry", "not a mobile number");
  s = ok(s, skip); // mobile is optional
  assert.equal(s.step, "region");
  assert.equal(answer(s, text("Region 3")).status, "retry", "region must be picked with a button");
  assert.equal(answer(s, option(99)).status, "retry");
});

test("a shared contact is stored with a leading +", () => {
  let s = advance(startRegistration());
  s = ok(s, text("Ana Santos"));
  s = ok(s, text("25"));
  s = ok(s, { type: "contact", phone: "639171234567" });
  assert.equal(s.answers.mobile, "+639171234567");
});

test("phone numbers are normalised to +63 format", () => {
  for (const raw of ["09171234567", "0917-123-4567", "+63 917 123 4567", "639171234567", "9171234567"]) {
    assert.equal(normalizePhone(raw), "+639171234567", raw);
  }
  for (const raw of ["12345", "0817123456", "091712345678", "abc"]) assert.equal(normalizePhone(raw), null, raw);
});

test("at least one need must be picked, and ticking twice unticks", () => {
  let s = throughBaseQuestions();
  assert.equal(finishMulti(s).status, "retry");
  s = toggleOption(s, 0);
  s = toggleOption(s, 0);
  assert.deepEqual(s.answers.needs, []);
  assert.equal(finishMulti(s).status, "retry");
});

test("needs are stored in list order whatever order they were ticked", () => {
  let s = throughBaseQuestions();
  s = toggleOption(s, 4);
  s = toggleOption(s, 0);
  assert.deepEqual(s.answers.needs, ["employment", "education"]);
});

test("employment needs get the employment follow-ups only", () => {
  let s = pickNeeds(throughBaseQuestions(), "employment");
  const asked: string[] = [];
  while (s.step !== REVIEW) {
    asked.push(s.step);
    s = s.step === "jobType" ? ok(s, text("Driver")) : ok(s, skip);
  }
  assert.deepEqual(asked, ["jobType", "workSetup", "desiredSalary", "situation"]);
});

test("financial and business needs share the household income question", () => {
  let s = pickNeeds(throughBaseQuestions(), "financial", "business");
  const asked: string[] = [];
  while (s.step !== REVIEW) {
    asked.push(s.step);
    s = s.step === "businessStage" ? ok(s, option(1)) : ok(s, skip);
  }
  assert.deepEqual(asked, [
    "householdIncome",
    "dependents",
    "financialNeed",
    "businessStage",
    "businessType",
    "businessSupport",
    "situation",
  ]);
});

test("dependents must be a number from 0 to 30", () => {
  let s = pickNeeds(throughBaseQuestions(), "financial");
  s = ok(s, option(0)); // household income
  assert.equal(s.step, "dependents");
  assert.equal(answer(s, text("31")).status, "retry");
  assert.equal(ok(s, text("0")).answers.dependents, 0);
});

test("the summary lists answers by section and marks skipped ones", () => {
  let s = pickNeeds(throughBaseQuestions(), "other");
  s = ok(s, text("Need help with a wheelchair"));
  s = ok(s, skip);
  assert.equal(s.step, REVIEW);
  const summary = formatAnswers(s.answers);
  assert.match(summary, /👤 Personal\n• Full name: Juan Dela Cruz/);
  assert.match(summary, /• Barangay: —/);
  assert.match(summary, /• Support needs: Other assistance/);
  assert.match(summary, /• Other assistance needed: Need help with a wheelchair/);
  assert.doesNotMatch(summary, /Desired monthly salary/, "follow-ups for other needs are left out");
});

test("CSV export quotes cells and defuses spreadsheet formulas", () => {
  const profile: Profile = {
    version: 1,
    telegramId: 42,
    telegramUsername: "juan",
    telegramName: 'Juan "JD" Dela Cruz',
    registeredAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    answers: { fullName: "=HYPERLINK(\"x\")", mobile: "+639171234567", needs: ["employment", "other"] },
  };
  const csv = toCsv([profile]);
  assert.ok(csv.startsWith("﻿"), "starts with a UTF-8 BOM for Excel");
  const [header, row] = csv.slice(1).trim().split("\r\n");
  assert.match(header, /^"Telegram ID","Telegram username",/);
  assert.match(row, /"Juan ""JD"" Dela Cruz"/);
  assert.match(row, /"'=HYPERLINK\(""x""\)"/);
  assert.match(row, /"'\+639171234567"/);
  assert.match(row, /"Employment, Other assistance"/);
});
