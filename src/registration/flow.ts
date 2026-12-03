// The registration form as a plain state machine: no Telegram code here, so it
// can be tested on its own. The Telegram layer shows the current step and feeds
// the person's replies back in.

import { QUESTIONS, type Answers, type AnswerValue, type Question } from "./questions.ts";

/** Shown before the first question: what the form is for, and agreeing to it. */
export const CONSENT = "consent";
/** Shown after the last question: check the answers, then submit. */
export const REVIEW = "review";

export interface RegistrationState {
  answers: Answers;
  /** A question id, or CONSENT / REVIEW. */
  step: string;
}

export type Reply =
  | { type: "text"; text: string }
  | { type: "option"; index: number }
  | { type: "contact"; phone: string }
  | { type: "skip" };

export type StepResult =
  | { status: "next"; state: RegistrationState }
  | { status: "retry"; error: string }
  | { status: "stop"; message: string };

const BY_ID = new Map(QUESTIONS.map((q) => [q.id, q]));

export function questionById(id: string): Question | undefined {
  return BY_ID.get(id);
}

export function startRegistration(): RegistrationState {
  return { answers: {}, step: CONSENT };
}

/** Questions that apply to these answers, in order (follow-ups depend on the needs picked). */
export function applicableQuestions(answers: Answers): Question[] {
  return QUESTIONS.filter((q) => !q.when || q.when(answers));
}

/** Moves to the next question that applies, filling in automatic answers along the way. */
export function advance(state: RegistrationState): RegistrationState {
  const answers = { ...state.answers };
  const from = state.step === CONSENT ? 0 : QUESTIONS.findIndex((q) => q.id === state.step) + 1;

  for (let i = from; i < QUESTIONS.length; i++) {
    const q = QUESTIONS[i];
    if (q.when && !q.when(answers)) {
      delete answers[q.id];
      continue;
    }
    const auto = q.autoAnswer?.(answers);
    if (auto !== undefined) {
      answers[q.id] = auto;
      continue;
    }
    return { answers, step: q.id };
  }
  return { answers, step: REVIEW };
}

/** Accepts 09171234567, 9171234567, +639171234567 or 639171234567 (spaces and dashes allowed). */
export function normalizePhone(raw: string): string | null {
  const compact = raw.replace(/[\s\-().]/g, "");
  const match = /^(?:\+?63|0)?(9\d{9})$/.exec(compact);
  return match ? `+63${match[1]}` : null;
}

function parse(q: Question, reply: Reply): { value: AnswerValue } | { error: string } | { stop: string } {
  switch (q.kind) {
    case "text": {
      if (reply.type !== "text") return { error: "Please type your answer." };
      const text = reply.text.trim();
      if (!text) return { error: "Please type your answer." };
      if (text.length > q.maxLength) {
        return { error: `That's a bit long. Please keep it under ${q.maxLength} characters.` };
      }
      const problem = q.validate?.(text);
      return problem ? { error: problem } : { value: text };
    }
    case "number": {
      if (reply.type !== "text" || !/^\d{1,3}$/.test(reply.text.trim())) return { error: q.rangeError };
      const value = Number(reply.text.trim());
      if (value < q.min || value > q.max) return { error: q.rangeError };
      if (q.stopBelow && value < q.stopBelow.value) return { stop: q.stopBelow.message };
      return { value };
    }
    case "choice": {
      if (reply.type !== "option" || !Number.isInteger(reply.index) || !q.options[reply.index]) {
        return { error: "Please tap one of the buttons above." };
      }
      return { value: q.options[reply.index] };
    }
    case "phone": {
      if (reply.type === "contact") {
        const digits = reply.phone.replace(/[^\d+]/g, "");
        return { value: digits.startsWith("+") ? digits : `+${digits}` };
      }
      if (reply.type !== "text") return { error: "Please type your mobile number or tap Skip." };
      const phone = normalizePhone(reply.text);
      return phone
        ? { value: phone }
        : { error: "That doesn't look like a mobile number. Please type it like 09171234567, or tap Skip." };
    }
    case "multi":
      return { error: "Please use the buttons above, then tap Done." };
  }
}

/** Applies the person's reply to the current question. */
export function answer(state: RegistrationState, reply: Reply): StepResult {
  const q = questionById(state.step);
  if (!q) return { status: "retry", error: "Please use the buttons above." };

  if (reply.type === "skip") {
    if (!q.optional) return { status: "retry", error: "This question is required, so it can't be skipped." };
    const answers = { ...state.answers };
    delete answers[q.id];
    return { status: "next", state: advance({ answers, step: q.id }) };
  }

  const result = parse(q, reply);
  if ("error" in result) return { status: "retry", error: result.error };
  if ("stop" in result) return { status: "stop", message: result.stop };
  return { status: "next", state: advance({ answers: { ...state.answers, [q.id]: result.value }, step: q.id }) };
}

/** Ticks or unticks an option on a pick-several question. */
export function toggleOption(state: RegistrationState, index: number): RegistrationState {
  const q = questionById(state.step);
  if (q?.kind !== "multi" || !q.options[index]) return state;
  const current = Array.isArray(state.answers[q.id]) ? (state.answers[q.id] as string[]) : [];
  const key = q.options[index].key;
  const picked = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  // Keep the list order, so summaries read the same however the boxes were ticked.
  const ordered = q.options.map((o) => o.key).filter((k) => picked.includes(k));
  return { ...state, answers: { ...state.answers, [q.id]: ordered } };
}

/** Finishes a pick-several question; at least one option is needed. */
export function finishMulti(state: RegistrationState): StepResult {
  const q = questionById(state.step);
  if (q?.kind !== "multi") return { status: "retry", error: "Please use the buttons above." };
  const picked = state.answers[q.id];
  if (!Array.isArray(picked) || picked.length === 0) {
    return { status: "retry", error: "Please choose at least one option first." };
  }
  return { status: "next", state: advance(state) };
}
