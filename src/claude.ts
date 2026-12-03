import Anthropic from "@anthropic-ai/sdk";
import type { Effort } from "./config.ts";
import { SYSTEM_PROMPT } from "./persona.ts";

export type Message = Anthropic.Beta.BetaMessageParam;

export type ReplyResult =
  | { kind: "ok"; text: string; assistant: Message }
  | { kind: "refusal" }
  | { kind: "empty" };

// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
// When a safety classifier declines a message, the API re-runs it on a
// suitable fallback model inside the same call instead of just stopping.
const FALLBACK_MODELS = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
  "claude-fable-5-1",
]);

export interface ClaudeChatOptions {
  model: string;
  effort: Effort;
}

export class ClaudeChat {
  readonly #client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  readonly #model: string;
  readonly #effort: Effort;

  constructor(options: ClaudeChatOptions) {
    this.#model = options.model;
    this.#effort = options.effort;
  }

  /** Asks Claude for the next reply, given the stored history and the new user message. */
  async reply(history: Message[], userMessage: Message): Promise<ReplyResult> {
    const useFallbacks = FALLBACK_MODELS.has(this.#model);
    const betas = ["thinking-binding-controls-2026-08-01"];
    if (useFallbacks) betas.push("server-side-fallback-2026-07-01");

    const response = await this.#client.beta.messages.create({
      model: this.#model,
      max_tokens: 16000,
      betas,
      fallbacks: useFallbacks ? "default" : undefined,
      // Thinking is always on for current models; effort controls how much.
      // "drop_block" means: if a stored thinking block no longer matches the
      // conversation (e.g. after history was trimmed or the persona changed),
      // the API drops it instead of rejecting the request.
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: this.#effort },
      cache_control: { type: "ephemeral" }, // caches the conversation so far between messages
      system: SYSTEM_PROMPT,
      messages: [...history, userMessage],
    });

    // A declined message comes back as HTTP 200 with stop_reason "refusal" — check before reading content.
    if (response.stop_reason === "refusal") return { kind: "refusal" };

    const dropped = (response.input_transformations ?? []).filter((t) => t.type === "thinking_dropped");
    if (dropped.length > 0) {
      console.warn(`[claude] API dropped ${dropped.length} stale thinking block(s) from the history.`);
    }

    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    if (!text) return { kind: "empty" };

    // Store the full content (thinking blocks included) so later turns can reuse Claude's reasoning.
    return { kind: "ok", text, assistant: { role: "assistant", content: response.content } };
  }
}
