/**
 * Strategy 1: Shrink Tool Output
 *
 * Post-processes ALL tool results via the `tool_result` event before they
 * enter the LLM context window. Uses head+tail truncation — keeps the
 * first and last portions of large outputs, drops the middle.
 *
 * This is the simplest, highest-leverage strategy: one handler covers
 * every tool (read, bash, grep, find, custom tools) without replacing
 * any built-in tool implementations.
 *
 * Configuration:
 *   MAX_OUTPUT_CHARS — maximum characters per tool output (default 8000, ~2K tokens)
 *   HEAD_RATIO — fraction kept from the beginning (default 0.5)
 *
 * Usage:
 *   pi -e ./shrink-tool-output.ts
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_OUTPUT_CHARS = 8000; // ~2000 tokens
const HEAD_RATIO = 0.5; // keep 50% from head, 50% from tail

export default function (pi: ExtensionAPI) {
  pi.on("tool_result", async (event, _ctx) => {
    // Only process text-based content blocks
    const textBlocks = event.content.filter(
      (c): c is { type: "text"; text: string } => c.type === "text",
    );
    if (textBlocks.length === 0) return;

    let modified = false;

    for (const block of textBlocks) {
      if (block.text.length <= MAX_OUTPUT_CHARS) continue;

      const headSize = Math.floor(MAX_OUTPUT_CHARS * HEAD_RATIO);
      const tailSize = MAX_OUTPUT_CHARS - headSize;
      const omitted = block.text.length - MAX_OUTPUT_CHARS;

      const head = block.text.slice(0, headSize);
      const tail = block.text.slice(-tailSize);

      block.text =
        `${head}\n\n` +
        `[... ${omitted.toLocaleString()} chars omitted. ` +
        `Use read with offset/limit or rerun bash with a more specific command ` +
        `to see the full output ...]\n\n` +
        `${tail}`;

      modified = true;
    }

    if (modified) {
      return { content: event.content };
    }
  });
}
