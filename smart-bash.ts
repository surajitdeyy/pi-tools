/**
 * Strategy 3b: Smart Bash — Head/Tail Output with Temp File
 *
 * Replaces the built-in `bash` tool with a smarter version that:
 * - Returns exit code prominently
 * - Shows first 30 and last 30 lines of output
 * - Saves full output to a temp file when truncated
 * - Strips ANSI escape codes from output
 *
 * For small outputs (≤60 lines), passes through unchanged.
 * For large outputs, keeps head + tail and saves the complete
 * output to a temp file the model can read with the `read` tool.
 *
 * Usage:
 *   pi -e ./smart-bash.ts
 *
 * Best combined with smart-read.ts so the model can read temp files
 * efficiently:
 *   pi -e ./smart-read.ts -e ./smart-bash.ts
 */

import {
  createBashTool,
  type BashToolDetails,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HEAD_LINES = 30;
const TAIL_LINES = 30;
const MAX_PASSTHROUGH_LINES = HEAD_LINES + TAIL_LINES; // 60

/**
 * Strip ANSI escape codes (color, cursor movement, etc.) from output.
 * Keeps the text readable and reduces token waste on invisible characters.
 */
function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

export default function (pi: ExtensionAPI) {
  const originalBash = createBashTool(process.cwd());

  pi.registerTool({
    name: "bash",
    label: "bash",
    description: `Execute bash commands. Output shows exit code + first ${HEAD_LINES} and last ${TAIL_LINES} lines. Full output saved to a temp file when output exceeds ${MAX_PASSTHROUGH_LINES} lines. Use timeout for long-running commands. Output is truncated to 2000 lines or 50KB.`,
    parameters: originalBash.parameters,

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const result = await originalBash.execute(
        toolCallId,
        params,
        signal,
        onUpdate,
      );

      const textBlock = result.content.find(
        (c): c is { type: "text"; text: string } => c.type === "text",
      );
      if (!textBlock) return result;

      // Strip ANSI codes
      const cleanOutput = stripAnsi(textBlock.text);
      const lines = cleanOutput.split("\n");

      // Extract exit code line (built-in bash appends it)
      const exitLine = lines.find((l) => /^exit code:\s*\d+/.test(l)) || "";
      const contentLines = lines.filter((l) => !/^exit code:\s*\d+/.test(l));

      // Small output: pass through unchanged (but cleaned)
      if (contentLines.length <= MAX_PASSTHROUGH_LINES) {
        textBlock.text = cleanOutput;
        return { ...result, content: result.content };
      }

      // Large output: head + tail + temp file
      const head = contentLines.slice(0, HEAD_LINES);
      const tail = contentLines.slice(-TAIL_LINES);
      const omitted = contentLines.length - HEAD_LINES - TAIL_LINES;

      // Save full output to temp file
      const tempDir = await mkdtemp(join(tmpdir(), "pi-bash-"));
      const tempFile = join(tempDir, "output.txt");
      await writeFile(tempFile, cleanOutput, "utf8");

      textBlock.text =
        head.join("\n") +
        `\n\n[... ${omitted} lines omitted ...]\n\n` +
        tail.join("\n") +
        (exitLine ? `\n${exitLine}` : "") +
        `\n[Full output (${contentLines.length} lines) saved to: ${tempFile}]`;

      return { ...result, content: result.content };
    },
  });
}
