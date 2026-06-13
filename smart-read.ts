/**
 * Strategy 3a: Smart Read — File Outline Mode
 *
 * Replaces the built-in `read` tool with a smarter version that returns
 * a structural outline by default instead of full file contents.
 *
 * Default mode ("outline"): Returns imports, function/class/interface
 *   signatures, exports, and top-level constants. Dramatically smaller
 *   than full file content for large files.
 *
 * Full mode ("full"): Delegates to the original read implementation.
 *   The model explicitly requests this when it needs complete content.
 *
 * Partial mode: When offset/limit are provided, delegates to original
 *   read regardless of mode — the model is already being selective.
 *
 * The outline extraction uses regex patterns that work for:
 *   TypeScript, JavaScript, Python, Go, Rust, and similar C-family languages.
 *
 * Usage:
 *   pi -e ./smart-read.ts
 */

import {
  createReadTool,
  type ExtensionAPI,
  type ReadToolDetails,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

// Structural patterns for outline extraction
const STRUCTURAL_PATTERNS = [
  /^\s*import\s/,            // import statements
  /^\s*export\s/,            // export statements
  /^\s*(export\s+)?(async\s+)?function\s/, // function definitions
  /^\s*(export\s+)?class\s/, // class definitions
  /^\s*(export\s+)?(const|let|var)\s/, // top-level variable declarations
  /^\s*(export\s+)?interface\s/, // interface definitions
  /^\s*(export\s+)?type\s/,  // type aliases
  /^\s*(export\s+)?enum\s/,  // enum definitions
  /^\s*(export\s+)?abstract\s+class\s/, // abstract classes
  /^\s*def\s/,               // Python function definitions
  /^\s*class\s/,             // Python class definitions (caught by JS pattern too)
  /^\s*fn\s/,                // Rust function definitions
  /^\s*pub\s/,               // Rust public items
  /^\s*func\s/,              // Go function definitions
  /^\s*type\s/,              // Go type definitions
  /^\s*#/,                   // Python/Ruby comments (section headers)
  /^\s*\/\/\s*#/,            // JS/TS region markers (// #region)
  /^\s*\/\/\s*={2,}/,        // JS/TS section dividers
  /^\s*\/\*\*/,              // JSDoc/doc comment start
];

function isStructuralLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return STRUCTURAL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export default function (pi: ExtensionAPI) {
  const originalRead = createReadTool(process.cwd());

  pi.registerTool({
    name: "read",
    label: "read",
    description: `Read files. By default returns a structural outline (imports, functions, classes, exports, type definitions). Use mode: "full" to get complete file content. Use offset/limit to read specific line ranges (always returns full content). Output is truncated to 2000 lines or 50KB.`,
    parameters: Type.Object({
      path: Type.String({
        description: "Path to the file to read (relative or absolute)",
      }),
      offset: Type.Optional(
        Type.Number({
          description: "Line number to start reading from (1-indexed)",
        }),
      ),
      limit: Type.Optional(
        Type.Number({ description: "Maximum number of lines to read" }),
      ),
      mode: Type.Optional(
        Type.String({
          description:
            '"outline" (default) returns structural overview. "full" returns complete content.',
        }),
      ),
    }),

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const mode = params.mode || "outline";

      // For full mode or partial reads, delegate to original
      if (mode === "full" || params.offset !== undefined || params.limit !== undefined) {
        return originalRead.execute(toolCallId, params, signal, onUpdate);
      }

      // Outline mode: read the file and extract structure
      const fullResult = await originalRead.execute(
        toolCallId,
        { path: params.path },
        signal,
        onUpdate,
      );

      const textContent = fullResult.content.find((c) => c.type === "text");
      if (!textContent || textContent.type !== "text") {
        // Image file or no text content — pass through
        return fullResult;
      }

      const lines = textContent.text.split("\n");
      const structuralLines: string[] = [];
      let prevWasStructural = false;

      for (const line of lines) {
        if (isStructuralLine(line)) {
          structuralLines.push(line);
          prevWasStructural = true;
        } else if (prevWasStructural && line.trim() === "") {
          // Keep one blank line between structural blocks
          structuralLines.push(line);
          prevWasStructural = false;
        }
      }

      const details = fullResult.details as ReadToolDetails | undefined;

      if (structuralLines.length === 0) {
        // No structural patterns detected — return a compact summary
        return {
          content: [
            {
              type: "text",
              text:
                `File: ${params.path} (${lines.length} lines)\n\n` +
                `[No structural patterns detected (imports, functions, classes, etc.). ` +
                `Use mode: "full" to read complete content, or offset/limit for specific sections.]`,
            },
          ],
          details: { ...details, outlineMode: true },
        };
      }

      const outlineText =
        `File: ${params.path} (${lines.length} lines, ${structuralLines.length} structural lines shown)\n\n` +
        `${structuralLines.join("\n")}\n\n` +
        `[Outline mode. Use mode: "full" for complete content, ` +
        `or offset/limit for specific sections.]`;

      return {
        content: [{ type: "text", text: outlineText }],
        details: { ...details, outlineMode: true },
      };
    },
  });
}
