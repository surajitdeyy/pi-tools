/**
 * Strategy 2: Smart Summarization via Secondary LLM
 *
 * When a tool output exceeds a threshold (default 10,000 chars), this
 * extension calls a cheap/fast secondary model to summarize it before
 * the output enters the main conversation context.
 *
 * The summary preserves: file paths, error messages, line numbers,
 * specific data values, and structural information — while discarding
 * verbose noise.
 *
 * Default summarizer: Google Gemini 2.5 Flash (cheap, fast).
 * Configure SUMMARIZER_PROVIDER and SUMMARIZER_MODEL below to change.
 *
 * Trade-offs:
 *   + Intelligent compression that preserves semantics
 *   + Model sees a useful summary instead of raw noise
 *   - Adds latency (~1-3s) for the secondary LLM call
 *   - Small additional cost for the summarizer model
 *
 * Best combined with Strategy 1 (shrink-tool-output) as a fallback:
 *   - Strategy 2 handles very large outputs intelligently
 *   - Strategy 1 catches everything else with fast head+tail truncation
 *
 * Usage:
 *   pi -e ./smart-summarize.ts
 */

import { complete } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---- Configuration ----
const MIN_CHARS_TO_SUMMARIZE = 10_000; // Only summarize outputs larger than this
const SUMMARIZER_PROVIDER = "google";
const SUMMARIZER_MODEL = "gemini-2.5-flash";
const MAX_SUMMARY_TOKENS = 1024;
// -----------------------

function buildSummaryPrompt(toolName: string, output: string): string {
  return [
    `Summarize this ${toolName} command output concisely.`,
    `CRITICAL: Preserve ALL of the following exactly as they appear:`,
    `- File paths and names`,
    `- Error messages and stack traces`,
    `- Line numbers`,
    `- Version numbers, hashes, IDs`,
    `- Specific data values (numbers, strings, config values)`,
    `- Command exit codes`,
    ``,
    `Discard: progress bars, repetitive log lines, empty lines,`,
    `ANSI escape codes, and verbose noise.`,
    ``,
    `Keep the summary under 200 words.`,
    ``,
    `<output>`,
    output.slice(0, 30_000), // Cap input to summarizer at 30K chars
    `</output>`,
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_result", async (event, ctx) => {
    // Find the primary text block
    const textBlock = event.content.find(
      (c): c is { type: "text"; text: string } => c.type === "text",
    );
    if (!textBlock || textBlock.text.length < MIN_CHARS_TO_SUMMARIZE) return;

    // Find the summarizer model
    const summarizerModel = ctx.modelRegistry.find(
      SUMMARIZER_PROVIDER,
      SUMMARIZER_MODEL,
    );
    if (!summarizerModel) {
      // Silently skip — the full output will still enter context
      return;
    }

    // Get API key for the summarizer
    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(summarizerModel);
    if (!auth.ok || !auth.apiKey) return;

    try {
      const response = await complete(
        summarizerModel,
        {
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: buildSummaryPrompt(event.toolName, textBlock.text),
                },
              ],
              timestamp: Date.now(),
            },
          ],
        },
        {
          apiKey: auth.apiKey,
          headers: auth.headers,
          maxTokens: MAX_SUMMARY_TOKENS,
          signal: ctx.signal, // Honor abort (Esc key)
        },
      );

      const summary = response.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n");

      if (!summary.trim()) return; // Empty summary, keep original

      // Replace the text block with the summary + metadata
      textBlock.text =
        `[Summarized ${event.toolName} output]\n` +
        `Original: ${textBlock.text.length.toLocaleString()} chars\n` +
        `Summary:\n${summary}`;

      return { content: event.content };
    } catch {
      // On any error (network, abort, etc.), keep the original output
      return;
    }
  });
}
