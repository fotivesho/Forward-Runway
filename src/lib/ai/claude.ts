import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type * as z from "zod/v4";

/**
 * The one place the app talks to Claude. Always the fast, low-cost model, at low effort: every AI feature
 * here is a small job (read a summary, write a few sentences, pull fields out of text or a photo). The
 * numbers always come from the app's own engine; Claude only explains, reads and tidies.
 */
export const AI_MODEL = "claude-haiku-5-5";

/** Set up when the server has a key (entered by the owner in Vercel, never in the code). */
export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY?.trim();

let client: Anthropic | null = null;
const claude = () => (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY!.trim(), maxRetries: 2, timeout: 45_000 }));

export type Image = { mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; base64: string };

interface Ask {
  system: string;
  /** What to read: the facts, then the request. */
  prompt: string;
  image?: Image;
  /** A PDF (a statement, a bill), base64. */
  pdf?: string;
  maxTokens?: number;
  effort?: "low" | "medium";
}

const content = (a: Ask): Anthropic.ContentBlockParam[] => [
  ...(a.pdf ? [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: a.pdf } }] : []),
  ...(a.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: a.image.mediaType, data: a.image.base64 } }] : []),
  { type: "text" as const, text: a.prompt },
];

/** A structured answer, checked against the schema. Null when it can't be had (declined, cut off, offline). */
export async function askFor<T extends z.ZodType>(schema: T, a: Ask): Promise<z.infer<T> | null> {
  if (!aiConfigured()) return null;
  try {
    const res = await claude().messages.parse({
      model: AI_MODEL,
      max_tokens: a.maxTokens ?? 4_000,
      system: a.system,
      output_config: { effort: a.effort ?? "low", format: zodOutputFormat(schema) },
      messages: [{ role: "user", content: content(a) }],
    });
    if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return null;
    return (res.parsed_output as z.infer<T> | null) ?? null;
  } catch (e) {
    console.error("AI request failed", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return null;
  }
}

/**
 * Looks something up on the web and reports back in plain text (what a named restaurant or venue
 * really charges). Null when it can't be had. The text is findings to read, never numbers to show
 * as they are: a second, checked step turns them into an estimate.
 */
export async function lookUp(a: { system: string; prompt: string; maxSearches?: number; maxTokens?: number }): Promise<string | null> {
  if (!aiConfigured()) return null;
  try {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: a.prompt }];
    const ask = () =>
      claude().messages.create(
        {
          model: AI_MODEL,
          max_tokens: a.maxTokens ?? 3_000,
          system: a.system,
          output_config: { effort: "medium" },
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: a.maxSearches ?? 6 }],
          messages,
        },
        { timeout: 55_000 },
      );
    let res = await ask();
    // A long search can pause: hand it back unchanged and it carries on.
    for (let i = 0; i < 2 && res.stop_reason === "pause_turn"; i++) {
      messages.push({ role: "assistant", content: res.content });
      res = await ask();
    }
    if (res.stop_reason === "refusal" || res.stop_reason === "pause_turn") return null;
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return text || null;
  } catch (e) {
    console.error("AI lookup failed", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return null;
  }
}
