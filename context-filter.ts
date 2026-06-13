/**
 * Strategy 4: Context Filtering
 *
 * Intercepts the message array before each LLM call via the `context`
 * event and shrinks or drops old tool results that are no longer
 * relevant. This is non-destructive — session history on disk stays
 * intact, only the in-flight context sent to the LLM is filtered.
 *
 * Two filtering modes:
 *
 * 1. SHRINK (default): Old tool results exceeding MAX_OLD_OUTPUT_CHARS
 *    are replaced with a compact marker showing the tool name and
 *    original size. The model knows the output exists but doesn't
 *    consume tokens on stale details.
 *
 * 2. DROP: Tool results older than MAX_TOOL_RESULT_AGE (in messages)
 *    are removed entirely from context. More aggressive.
 *
 * Configuration:
 *   MAX_OLD_OUTPUT_CHARS — shrink threshold for old results (default 4000)
 *   MAX_TOOL_RESULT_AGE — drop results older than N messages (default 20)
 *   MODE — "shrink" (default) or "drop"
 *
 * Usage:
 *   pi -e ./context-filter.ts
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---- Configuration ----
const MAX_OLD_OUTPUT_CHARS = 4000;
const MAX_TOOL_RESULT_AGE = 20; // messages
const MODE: "shrink" | "drop" = "shrink";
// -----------------------

interface ToolResultMessage {
  role: string;
  content?: Array<{ type: string; text: string }>;
  toolName?: string;
}

export default function (pi: ExtensionAPI) {
  pi.on("context", async (event, _ctx) => {
    const messages = event.messages;
    if (messages.length <= MAX_TOOL_RESULT_AGE) return; // Nothing old enough to filter

    const cutoffIndex = messages.length - MAX_TOOL_RESULT_AGE;
    let modified = false;

    for (let i = 0; i < cutoffIndex; i++) {
      const msg = messages[i] as ToolResultMessage;
      if (msg.role !== "toolResult") continue;

      const textBlock = msg.content?.find((c) => c.type === "text");
      if (!textBlock) continue;

      if (MODE === "drop") {
        // Remove the message entirely
        messages.splice(i, 1);
        i--; // Adjust index after removal
        modified = true;
        continue;
      }

      // MODE === "shrink": replace large outputs with a compact marker
      if (textBlock.text.length > MAX_OLD_OUTPUT_CHARS) {
        const toolName = msg.toolName || "unknown";
        const originalLen = textBlock.text.length;
        textBlock.text =
          `[${toolName} output: ${originalLen.toLocaleString()} chars. ` +
          `See session history for full output.]`;
        modified = true;
      }
    }

    if (modified) {
      return { messages };
    }
  });
}
