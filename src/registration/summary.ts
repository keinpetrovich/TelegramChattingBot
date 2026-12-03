import { applicableQuestions } from "./flow.ts";
import type { Profile } from "./profiles.ts";
import { QUESTIONS, type Answers, type AnswerValue, type Question } from "./questions.ts";

function display(q: Question, value: AnswerValue | undefined): string {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return "—";
  if (q.kind === "multi" && Array.isArray(value)) {
    return value.map((key) => q.options.find((o) => o.key === key)?.label ?? key).join(", ");
  }
  return String(value);
}

/** The answers as readable plain text, grouped by section. */
export function formatAnswers(answers: Answers): string {
  const lines: string[] = [];
  let section = "";
  for (const q of applicableQuestions(answers)) {
    if (q.section !== section) {
      section = q.section;
      lines.push("", section);
    }
    lines.push(`• ${q.label}: ${display(q, answers[q.id])}`);
  }
  return lines.join("\n").trim();
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });
}

function csvCell(value: string): string {
  // A leading = + - @ would make Excel treat the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** All registrations as a CSV file that opens cleanly in Excel or Google Sheets. */
export function toCsv(profiles: Profile[]): string {
  const header = [
    "Telegram ID",
    "Telegram username",
    "Telegram name",
    "Registered at",
    "Updated at",
    ...QUESTIONS.map((q) => q.label),
  ];
  const rows = profiles.map((p) => [
    String(p.telegramId),
    p.telegramUsername ? `@${p.telegramUsername}` : "",
    p.telegramName,
    p.registeredAt,
    p.updatedAt,
    ...QUESTIONS.map((q) => (p.answers[q.id] === undefined ? "" : display(q, p.answers[q.id]))),
  ]);
  // The byte-order mark tells Excel the file is UTF-8, so ₱ and accented names show correctly.
  return "﻿" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
