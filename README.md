# pi-tools

Extensions for [pi coding agent](https://github.com/earendil-works/pi-coding-agent) to reduce context window bloat and token usage.

## Strategies

| # | Strategy | File | Approach |
|---|----------|------|----------|
| 1 | **Shrink Tool Output** | `shrink-tool-output.ts` | Post-process all tool results via `tool_result` event — head+tail truncation |
| 2 | **Smart Summarization** | `smart-summarize.ts` | Use a cheap secondary LLM to summarize large tool outputs |
| 3 | **Smarter Tool Replacements** | `smart-read.ts`, `smart-bash.ts` | Replace built-in `read` (outline mode) and `bash` (head/tail + temp file) |
| 4 | **Context Filtering** | `context-filter.ts` | Drop/shrink old tool results from context via `context` event |
| 5 | **Aggressive Compaction** | `aggressive-compaction.ts` | Custom compaction with cheaper model + lower token thresholds |

## Usage

Load individual strategies:

```bash
pi -e ./shrink-tool-output.ts
pi -e ./smart-read.ts -e ./smart-bash.ts
```

Or combine multiple:

```bash
pi -e ./shrink-tool-output.ts -e ./context-filter.ts -e ./aggressive-compaction.ts
```

For permanent use, copy files to `~/.pi/agent/extensions/`.

## Recommended Combination

For maximum impact: **Strategy 1 + Strategy 4 + Strategy 5**

- Strategy 1 shrinks every tool call before it enters context
- Strategy 4 keeps old context lean
- Strategy 5 compacts aggressively with a cheap model
