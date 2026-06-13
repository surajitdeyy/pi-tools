# pi-tools

Extensions for [pi coding agent](https://github.com/earendil-works/pi-coding-agent) to reduce context window bloat and token usage.

## The Problem

Pi's `read` and `bash` tools dump full output into the LLM context window. A single `read` of a large file or a verbose `bash` command can consume tens of thousands of tokens. This leads to:

- Faster context window exhaustion
- More frequent (and lossy) compaction
- Higher API costs

## Strategies

| # | Strategy | File | Approach | Latency | Cost |
|---|----------|------|----------|---------|------|
| 1 | **Shrink Tool Output** | `shrink-tool-output.ts` | Head+tail truncation of all tool results via `tool_result` event | None | Free |
| 2 | **Smart Summarization** | `smart-summarize.ts` | Secondary LLM (Gemini Flash) summarizes large outputs | ~1-3s | Tiny |
| 3 | **Smarter Tool Replacements** | `smart-read.ts`, `smart-bash.ts` | `read` returns outline by default; `bash` returns head/tail + temp file | None | Free |
| 4 | **Context Filtering** | `context-filter.ts` | Shrink/drop old tool results from context via `context` event | None | Free |
| 5 | **Aggressive Compaction** | `aggressive-compaction.ts` | Custom compaction with cheaper model + full-span summarization | ~2-5s | Small |

### Strategy 1: Shrink Tool Output

Simplest, highest-leverage strategy. One `tool_result` handler covers every tool — `read`, `bash`, `grep`, `find`, custom tools — without replacing any built-in implementations.

- Keeps first ~4000 chars and last ~4000 chars of large outputs
- Drops the middle with a clear marker telling the model how to get full output
- Zero latency, zero additional cost

```bash
pi -e ./shrink-tool-output.ts
```

**Config:** `MAX_OUTPUT_CHARS` (default 8000), `HEAD_RATIO` (default 0.5)

### Strategy 2: Smart Summarization

When a tool output exceeds 10,000 chars, calls a cheap secondary model (Gemini 2.5 Flash) to produce an intelligent summary that preserves file paths, error messages, line numbers, and specific data — while discarding noise.

- Best for very large outputs where head+tail truncation might miss critical info
- Adds ~1-3s latency per large output
- Costs ~$0.0001 per summary (Gemini Flash pricing)

```bash
pi -e ./smart-summarize.ts
```

**Config:** `MIN_CHARS_TO_SUMMARIZE`, `SUMMARIZER_PROVIDER`, `SUMMARIZER_MODEL`

### Strategy 3: Smarter Tool Replacements

Replaces built-in `read` and `bash` with smarter implementations:

**`smart-read.ts`** — Returns a structural outline by default (imports, functions, classes, exports, type definitions). The model uses `mode: "full"` when it needs complete content, or `offset`/`limit` for specific sections. Works with TypeScript, JavaScript, Python, Go, Rust, and similar languages.

**`smart-bash.ts`** — Returns exit code + first 30 and last 30 lines. Full output saved to a temp file the model can read with the `read` tool. Strips ANSI escape codes.

```bash
pi -e ./smart-read.ts -e ./smart-bash.ts
```

### Strategy 4: Context Filtering

Intercepts the message array before each LLM call and shrinks or drops old tool results. Non-destructive — session history on disk stays intact.

- **Shrink mode** (default): Old tool results >4000 chars are replaced with a compact marker
- **Drop mode**: Tool results older than N messages are removed entirely

```bash
pi -e ./context-filter.ts
```

**Config:** `MAX_OLD_OUTPUT_CHARS`, `MAX_TOOL_RESULT_AGE`, `MODE` ("shrink" or "drop")

### Strategy 5: Aggressive Compaction

Replaces pi's default compaction with a more aggressive approach:

- Uses Gemini 2.5 Flash (cheaper/faster) instead of the main conversation model
- Summarizes ALL messages being compacted into a comprehensive structured summary
- Summary captures: goals, decisions, progress, file changes, blockers, next steps

Combine with lower thresholds in `~/.pi/agent/settings.json`:

```json
{
  "compaction": {
    "enabled": true,
    "keepRecentTokens": 8000,
    "reserveTokens": 8192
  }
}
```

```bash
pi -e ./aggressive-compaction.ts
```

**Config:** `COMPACTION_PROVIDER`, `COMPACTION_MODEL`, `MAX_SUMMARY_TOKENS`

## Recommended Combinations

### Maximum Impact (recommended)
```bash
pi -e ./shrink-tool-output.ts -e ./context-filter.ts -e ./aggressive-compaction.ts
```
- Strategy 1 shrinks every tool call before it enters context
- Strategy 4 keeps old context lean between turns
- Strategy 5 compacts aggressively with a cheap model
- **All free except Strategy 5's tiny compaction cost**

### Maximum Intelligence
```bash
pi -e ./smart-summarize.ts -e ./smart-read.ts -e ./smart-bash.ts -e ./aggressive-compaction.ts
```
- Strategy 2 intelligently summarizes very large outputs
- Strategy 3 gives the model outline-first access to files and head/tail bash output
- Strategy 5 handles cross-turn compaction
- **Small additional cost for summarization + compaction LLM calls**

### All Five
```bash
pi -e ./shrink-tool-output.ts -e ./smart-summarize.ts -e ./smart-read.ts -e ./smart-bash.ts -e ./context-filter.ts -e ./aggressive-compaction.ts
```
- Strategies 1+2 both run on `tool_result` — Strategy 2 handles very large outputs, Strategy 1 catches the rest
- Strategy 3 replaces built-in tools with smarter defaults
- Strategy 4 filters old context
- Strategy 5 handles compaction

## Permanent Installation

Copy desired files to pi's auto-discovery directory:

```bash
cp shrink-tool-output.ts ~/.pi/agent/extensions/
cp context-filter.ts ~/.pi/agent/extensions/
cp aggressive-compaction.ts ~/.pi/agent/extensions/
```

Then they load automatically in every pi session. Use `/reload` to pick up changes.

## Configuration

Each strategy has configurable constants at the top of its file. Edit them to tune thresholds for your workflow:

| Strategy | Key Settings | Default |
|----------|-------------|---------|
| 1 | `MAX_OUTPUT_CHARS`, `HEAD_RATIO` | 8000, 0.5 |
| 2 | `MIN_CHARS_TO_SUMMARIZE`, model | 10000, gemini-2.5-flash |
| 3 | `HEAD_LINES`, `TAIL_LINES` (bash) | 30, 30 |
| 4 | `MAX_OLD_OUTPUT_CHARS`, `MODE` | 4000, "shrink" |
| 5 | Compaction model, `MAX_SUMMARY_TOKENS` | gemini-2.5-flash, 8192 |

## How It Works

All strategies use pi's extension API — no fork or core modification needed:

- **Strategies 1 & 2**: Hook into `tool_result` event (fires after tool execution, before context entry)
- **Strategy 3**: `pi.registerTool()` with same name as built-in replaces it entirely
- **Strategy 4**: Hook into `context` event (fires before each LLM call, messages are mutable)
- **Strategy 5**: Hook into `session_before_compact` event (fires before auto/manual compaction)
