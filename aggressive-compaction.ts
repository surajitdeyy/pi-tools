/**
 * Strategy 5: Aggressive Compaction
 *
 * Replaces pi's default compaction with a more aggressive strategy:
 *
 * 1. Uses a cheaper/faster secondary model (Gemini Flash by default)
 *    instead of the main conversation model for summarization.
 * 2. Summarizes ALL messages being compacted (not just old turns).
 * 3. Produces a comprehensive structured summary that replaces the
 *    entire summarized span.
 *
 * Combine with lower keepRecentTokens in settings.json for earlier
 * triggering:
 *
 *   {
 *     "compaction": {
 *       "enabled": true,
 *       "keepRecentTokens": 8000,
 *       "reserveTokens": 8192
 *     }
 *   }
 *
 * The summary format captures: goals, decisions, progress, file changes,
 * blockers, and next steps — everything needed to continue work.
 *
 * Usage:
 *   pi -e ./aggressive-compaction.ts
 */

import { complete } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  convertToLlm,
  serializeConversation,
} from "@earendil-works/pi-coding-agent";

// ---- Configuration ----
const COMPACTION_PROVIDER = "google";
const COMPACTION_MODEL = "gemini-2.5-flash";
const MAX_SUMMARY_TOKENS = 8192;
// -----------------------

function buildCompactionPrompt(
  conversationText: string,
  previousSummary?: string,
): string {
  const previousContext = previousSummary
    ? `\n\nPrevious session summary for context:\n${previousSummary}`
    : "";

  return [
    `You are a conversation summarizer. Create a comprehensive, structured summary ` +
      `of this coding session that captures everything needed to continue the work ` +
      `without losing context.${previousContext}`,
    ``,
    `## Required Sections`,
    ``,
    `### Goal`,
    `What the user is trying to accomplish. The overall objective.`,
    ``,
    `### Constraints & Preferences`,
    `Requirements, preferences, and constraints the user mentioned.`,
    ``,
    `### Progress`,
    `#### Done`,
    `Completed tasks with specific details (files changed, commands run, results).`,
    `#### In Progress`,
    `Current work — what's being actively worked on right now.`,
    `#### Blocked`,
    `Any blockers, errors, or issues encountered.`,
    ``,
    `### Key Decisions`,
    `Important decisions made and their rationale.`,
    ``,
    `### Next Steps`,
    `Specific, actionable next steps in priority order.`,
    ``,
    `### Critical Context`,
    `Data, file paths, command outputs, or configuration details ` +
      `essential for continuing the work.`,
    ``,
    `Be thorough but concise. The summary will REPLACE the conversation ` +
      `history, so include ALL information needed to continue effectively.`,
    ``,
    `<conversation>`,
    conversationText,
    `</conversation>`,
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  pi.on("session_before_compact", async (event, ctx) => {
    const { preparation, signal } = event;
    const {
      messagesToSummarize,
      turnPrefixMessages,
      tokensBefore,
      firstKeptEntryId,
      previousSummary,
    } = preparation;

    // Find the compaction model
    const model = ctx.modelRegistry.find(
      COMPACTION_PROVIDER,
      COMPACTION_MODEL,
    );
    if (!model) {
      // Fall back to default compaction
      return;
    }

    // Get API key
    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
    if (!auth.ok || !auth.apiKey) return;

    // Combine all messages for a full summary
    const allMessages = [...messagesToSummarize, ...turnPrefixMessages];

    if (allMessages.length === 0) return;

    // Convert to text format
    const conversationText = serializeConversation(convertToLlm(allMessages));

    try {
      const response = await complete(
        model,
        {
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: buildCompactionPrompt(
                    conversationText,
                    previousSummary,
                  ),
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
          signal, // Honor abort (Esc key)
        },
      );

      const summary = response.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n");

      if (!summary.trim()) return; // Empty summary, fall back to default

      return {
        compaction: {
          summary,
          firstKeptEntryId,
          tokensBefore,
        },
      };
    } catch {
      // On any error, fall back to default compaction
      return;
    }
  });
}
