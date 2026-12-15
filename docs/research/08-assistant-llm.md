# 08 - In-app assistant (LLM tool calling)

Research date: 2026-12-15. Scope: docs research only, no application code.
Everything below was read from a primary source on that date unless marked **UNVERIFIED** or **ESTIMATE**.

What we are building: a chat box that turns plain language into map actions by calling
only the app's own functions. The model runs behind our Node backend, the API key never
reaches the browser, responses stream, and the UI shows which actions were taken.

---

## 1. Decisions at a glance

| Topic | Decision / fact | Status |
|---|---|---|
| API | Claude Messages API, `POST https://api.anthropic.com/v1/messages`, manual tool loop on our server | verified |
| SDK | `@anthropic-ai/sdk` **1.21.0** (published 2026-12-14), Apache-2.0, peer dep `zod ^3.25.0 \|\| ^4.0.0` | verified (npm) |
| Best-value model | `claude-haiku-5-5` ($0.10 in / $0.50 out per MTok). Step up to `claude-sonnet-5-5` ($2 / $10) if tool-selection evals fall short. Keep the model ID in config (`ASSISTANT_MODEL`) | prices verified; quality on our tools not measured |
| Anthropic's own guidance | "start with Claude Opus 5.5 for most workloads", then try lower effort, Sonnet 5.5 or Haiku 5.5 and compare cost per completed task | verified |
| Tool schema enforcement | `strict: true` on the tool definition. **Hard limit: 20 strict tools per request**, 24 optional params total, 16 union-typed params total | verified - affects a 25-tool design |
| `tool_choice` | Use `auto` only. Forced `any` / named tool returns 400 on Sonnet 5.5, Opus 5.5, Fable 5.1/5.2 | verified |
| Caching | `cache_control: {type: "ephemeral"}` on the last tool and/or the system block; min cacheable prefix 512 tokens on current models | verified |
| Cost, 1,000 requests/month, ~25 tools | about **$1-2.50** (Haiku 5.5), **$19-48** (Sonnet 5.5), **$38-95** (Opus 5.5) | ESTIMATE (section 8) |
| Free tier | None. No free credits. Minimum credit purchase $5 | verified |
| Missing key | Feature flag derived from env; UI shows "Add a key to enable"; no SDK client is constructed | design |
| Provider-agnostic | Own a small `LlmProvider` interface. Do not use Anthropic's OpenAI-compat endpoint in production (ignores `strict`, no prompt caching) | verified |

---

## 2. Models and pricing

Source: https://platform.claude.com/docs/en/about-claude/models/overview and
https://platform.claude.com/docs/en/about-claude/pricing (USD per million tokens, MTok).

| Model | API ID | Input | 5m cache write | 1h cache write | Cache read | Output | Latency | Default effort | Released |
|---|---|---|---|---|---|---|---|---|---|
| Claude Haiku 5.5 (prompt <= 100K tokens) | `claude-haiku-5-5` | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 | Fastest | `medium` | 2026-10-07 |
| Claude Haiku 5.5 (prompt > 100K tokens) | same | $0.50 | $0.625 | $1.00 | $0.05 | $2.50 | | | |
| Claude Sonnet 5.5 | `claude-sonnet-5-5` | $2 | $2.50 | $4 | $0.10 | $10 | Fast | `high` | release date UNVERIFIED |
| Claude Opus 5.5 | `claude-opus-5-5` | $4 | $5 | $8 | $0.20 | $20 | Moderate | `medium` | release date UNVERIFIED |
| Claude Fable 5.2 | `claude-fable-5-2` | $8 | $10 | $16 | $0.20 | $40 | Moderate | `high` | release date UNVERIFIED |

Facts that apply to all four:

- Context window 1M tokens, max output 128K tokens, knowledge cutoff June 2026.
- Model IDs are dateless and are pinned snapshots. Do not append date suffixes.
- Retirement "not sooner than": Haiku 5.5 2027-10-07, Sonnet 5.5 2027-09-28, Opus 5.5 2027-09-22, Fable 5.2 2027-11-09.
- Batch API is 50% off, but it is asynchronous, so not usable for an interactive chat box.
- `inference_geo: "us"` adds a 1.1x multiplier. The default (`global`) is standard price.
- Tool use adds a hidden tool-use system prompt: **286 tokens** on Haiku 5.5, Sonnet 5.5 and Opus 5.5 (with `tool_choice` auto/none).
- Client-side tools (ours) have no per-call fee; only tokens are billed. (Anthropic's server-side web search is $10 per 1,000 searches; we do not use it.)
- The current tokenizer (Claude 4.7 and later) produces roughly 30% more tokens for the same text than older models, so old token rules of thumb undercount.

### Which model for this assistant

The job is routing: pick 1-3 of about 25 functions and fill small argument objects
(place name, layer id, coordinates). Anthropic describes Haiku 5.5 as "for high-volume,
latency-sensitive tasks such as classification, extraction, and routing", and it is the
fastest and cheapest current model, 20x cheaper than Sonnet 5.5 and 40x cheaper than Opus 5.5.

Recommendation: ship with `claude-haiku-5-5`, model ID in server config, and write a small
eval (30-50 phrasings, including Urdu/Roman Urdu place names) before launch. If Haiku picks
wrong tools or mangles arguments, switch the config to `claude-sonnet-5-5`. Even on Opus 5.5
the 1,000-request scenario is under $100/month, so the choice is not budget-critical at
this volume; latency is the stronger argument for Haiku.

Model-specific behaviour we must code for:

| Behaviour | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 |
|---|---|---|---|
| Thinking | Adaptive, on by default; `{type:"disabled"}` allowed only at effort `high` or below | Adaptive; `disabled` returns 400 (use `{type:"between_tools"}` to turn off) | Always on; `disabled` returns 400 |
| `thinking: {type:"enabled", budget_tokens}` | 400 | 400 | 400 |
| Forced `tool_choice` (`any` / named) | Accepted (response then has no thinking block) | **400** | **400** |
| `temperature` / `top_p` / `top_k` | Non-default values 400 (all values 400 on API version `2026-10-21`) | same | 400 |
| Assistant prefill | 400 | 400 | 400 |
| Safety-classifier refusal (`stop_reason: "refusal"`, HTTP 200) | Yes; **no server-side fallback** (do not send `fallbacks`) | Yes; `fallbacks` beta available | Yes; `fallbacks` beta available |
| Effort control | `output_config: {effort: "low"\|"medium"\|"high"\|"xhigh"\|"max"}` | same | same |

Portable request shape for all three: omit `temperature`/`top_p`/`top_k`, omit `thinking`
(adaptive default), set `output_config.effort` explicitly (start at `low`; thinking tokens
are billed as output), use `tool_choice: {type: "auto"}` only.

Sources: https://platform.claude.com/docs/en/models/haiku-5-5/overview, models overview,
pricing page, and the bundled `claude-api` skill reference (cached 2026-11-03) for the
400 behaviours. The 400 list for forced `tool_choice` is also confirmed on
https://platform.claude.com/docs/en/api/openai-sdk.

---

## 3. SDK

Source: `npm view @anthropic-ai/sdk` on 2026-12-15, plus
https://platform.claude.com/docs/en/api/migration-2026-10-21?sdk_languages=typescript and
the repo README at github.com/anthropics/anthropic-sdk-typescript.

| Item | Value |
|---|---|
| Package | `@anthropic-ai/sdk` |
| Latest | **1.21.0**, published 2026-12-14 (1.0.0 was 2026-10-21; releases are every few days, so pin exactly) |
| Licence | Apache-2.0 from 1.0.0 (0.x was MIT) |
| Peer dependency | `zod ^3.25.0 \|\| ^4.0.0` (zod latest is 4.6.7) |
| Runtime | Node.js 20 LTS or later (README). No `engines` field in package.json |
| Default API version header | `anthropic-version: 2026-10-21` from SDK 1.0.0 |

Breaking changes in 1.x that matter to us:

- API keys are sent as `Authorization: Bearer <key>` instead of `X-Api-Key`. Any proxy or gateway that reads `X-Api-Key` must be changed.
- On API version `2026-10-21`, any `temperature`, `top_p` or `top_k` on a Messages request returns 400.
- Text Completions is removed; client-side compaction is removed from the tool runner.
- Tutorials and snippets written for 0.x (and most blog posts) are out of date on these points.

Names we will use (all from the SDK docs / skill reference for TypeScript):

- `new Anthropic()` (reads `ANTHROPIC_API_KEY`), `client.messages.create(...)`, `client.messages.stream(...)`, `stream.on("text", cb)`, `await stream.finalMessage()`.
- Types: `Anthropic.Tool`, `Anthropic.MessageParam`, `Anthropic.Message`, `Anthropic.ToolUseBlock`, `Anthropic.ToolResultBlockParam`.
- Errors: `Anthropic.APIError`, `Anthropic.AuthenticationError` (401), `Anthropic.RateLimitError` (429), `Anthropic.BadRequestError` (400), `Anthropic.EnforcedSpendLimitReachedError`.
- Defaults: `maxRetries` 2, `timeout` 10 minutes (milliseconds in TypeScript). The SDK already retries, so do not add our own retry loop around it.
- Optional helper (beta): `client.beta.messages.toolRunner(...)` with `betaZodTool` from `@anthropic-ai/sdk/helpers/beta/zod`. We prefer the manual loop (section 4) because we need per-call logging, a UI event per action, and no beta dependency.
- `client.messages.countTokens(...)` exists for measuring the real size of our tool definitions. Exact TypeScript method name is **UNVERIFIED** (endpoint `POST /v1/messages/count_tokens` is verified).

---

## 4. The tool-use loop

Sources: https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use,
https://platform.claude.com/docs/en/build-with-claude/structured-outputs,
https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls.

### 4.1 Tool definition (strict)

```json
{
  "name": "fly_to_place",
  "description": "Move the 3D camera to a named place in Pakistan. ...",
  "strict": true,
  "input_schema": {
    "type": "object",
    "properties": {
      "place": { "type": "string" },
      "zoom_level": { "type": "string", "enum": ["country", "province", "city", "street"] }
    },
    "required": ["place", "zoom_level"],
    "additionalProperties": false
  }
}
```

- `strict` is a top-level field on the tool, next to `name` / `description` / `input_schema`. No beta header. Available on every current model.
- Guarantees: `tool_use.input` conforms to the schema and `name` is always one of the supplied tools. The model cannot call a function we did not list.
- Every object must set `additionalProperties: false`.

### 4.2 Strict-mode limits (this is the main gotcha for ~25 tools)

| Limit | Value |
|---|---|
| Strict tools per request | **20** (non-strict tools do not count) |
| Optional parameters, summed across all strict schemas | **24** |
| Union-typed parameters (`anyOf` or `"type": ["string","null"]`), summed | **16** |
| Compilation timeout | 180 s; over-complex schemas return 400 "Schema is too complex for compilation." |

Unsupported JSON Schema in strict mode: `minimum`, `maximum`, `multipleOf`, `minLength`,
`maxLength`, `oneOf`, `not`, recursive schemas, external `$ref`, array constraints beyond
`minItems` 0 or 1, complex regex (`\b`, lookaheads, backreferences). Supported: basic types,
`enum`, `const`, `anyOf`, `$ref`/`$defs`, `required`, string formats such as `date-time`,
`date`, `uri`, `uuid`.

Consequences for our design:

1. With 25 tools, at most 20 can be strict. Either merge related tools (for example one `set_layer_visibility` with an enum of layer ids instead of one tool per layer) to get to 20 or fewer, or make the read-only tools non-strict.
2. Make every parameter `required`. Use an enum sentinel (`"auto"`, `"none"`) rather than optional or nullable fields, because optional and nullable parameters draw from small shared budgets.
3. Numeric ranges (latitude 23-37, longitude 60-78, zoom, pitch) cannot be expressed in strict schemas. **Validate every tool input again on the server with Zod** and clamp to Pakistan's bounding box. This is required anyway (section 9).
4. First request with a new schema set is slower while the grammar compiles. Compiled grammars are cached 24 hours from last use; changing only `name` or `description` does not invalidate that cache, changing the schema structure or the set of tools does.
5. Schemas are retained up to 24 hours by Anthropic; never put personal data in enum values or property names.

### 4.3 Loop shape

```
request  = { model, max_tokens, system, tools, tool_choice: {type:"auto"}, messages }
response = stream ... -> final message
switch (response.stop_reason):
  "tool_use"   -> push {role:"assistant", content: response.content}   (whole content, unmodified)
                  run every tool_use block (validate input first)
                  push ONE {role:"user", content:[ {type:"tool_result", tool_use_id, content, is_error?}, ... ]}
                  loop
  "end_turn"   -> done, final text is the answer
  "max_tokens" -> do not run any tool_use from this turn (input may be truncated); report error
  "refusal"    -> do not run tools; show a neutral "can't help with that" message
  "pause_turn" -> only occurs with Anthropic server tools; not expected for us
```

Rules verified in the docs:

- A single assistant turn can contain several `tool_use` blocks (parallel tool use is on by default). Return all `tool_result` blocks in a single user message.
- A failed tool must still get a `tool_result`, with `is_error: true`.
- Append the full `response.content` (including any `thinking` blocks) back unchanged. Current models check that replayed thinking blocks were not edited; stripping or rewriting history can cause 400s or silently dropped reasoning.
- Parse `tool_use.input` as JSON objects; never string-match the raw JSON.
- Always check `stop_reason` before reading `content`.

Our own guards (design, not API features): cap the loop at about 6 iterations per user
message, cap `max_tokens` around 2,000-4,000 per call (answers are short), cap tool-result
size (for example 4 KB / top 10 rows), and cap conversation length kept per session.

### 4.4 Where tools execute

Two classes, both declared to the model the same way:

- Server tools (data lookups): geocode a place against PostGIS, search features, read a layer's legend. Executed in the backend; the JSON result goes back as `tool_result`.
- Client actions (map state): fly camera, toggle layer, set time of day, draw a route. The server validates the input, emits an `action` event on the stream to the browser, and returns a short `tool_result` such as `{"status":"dispatched"}`. The browser applies it through the same typed action dispatcher the buttons use.

The model only ever sees our named functions. There is no code execution, no SQL, no
arbitrary URL fetch tool.

---

## 5. Streaming

Sources: https://platform.claude.com/docs/en/build-with-claude/streaming (event names via
the skill's TypeScript streaming reference) and
https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming.

Raw SSE events from the API, in order:

| Event | Use |
|---|---|
| `message_start` | message id, initial `usage` |
| `content_block_start` | `content_block.type` is `text`, `tool_use` (carries `id`, `name`) or `thinking` |
| `content_block_delta` | `delta.type` is `text_delta` (`delta.text`), `input_json_delta` (`delta.partial_json`) or `thinking_delta` |
| `content_block_stop` | block finished; a tool's input JSON is complete here |
| `message_delta` | `delta.stop_reason`, final `usage` |
| `message_stop` | end |

TypeScript: `const stream = client.messages.stream({...}); stream.on("text", d => ...);
const msg = await stream.finalMessage();`. Use `finalMessage()` rather than hand-assembling
events.

Tool-input streaming:

- Default: the API buffers and validates each tool parameter, then emits `input_json_delta`. For our small argument objects this is the right mode.
- `eager_input_streaming: true` on a tool streams the input as it is generated, with **no server-side JSON validation** (partial or invalid JSON is possible). It exists for large inputs (documents, code). Recommendation: leave it off; we gain nothing for 50-token inputs and keep validation. No beta header either way; do not send the legacy `fine-grained-tool-streaming-2025-05-14` header.

Thinking display: on current models thinking text is `"omitted"` by default, so the stream
is silent while the model thinks. Show a "working" indicator on `message_start`; at effort
`low` the pause should be short. (`thinking: {type:"adaptive", display:"summarized"}`
returns a readable summary if we ever want it.)

Our browser-facing stream (design): one `POST /api/assistant/chat` returning
`text/event-stream` with our own event names, so the frontend never depends on a vendor
wire format:

```
event: status       {"state":"thinking"}
event: text         {"delta":"Flying to Hunza..."}
event: action       {"id":"toolu_...","name":"fly_to_place","input":{...},"status":"ok"}
event: tool_error   {"id":"toolu_...","name":"...","message":"..."}
event: done         {"stop_reason":"end_turn","usage":{...}}
event: error        {"code":"rate_limited","retry_after":12}
```

The "what it did" panel renders the `action` events (name, arguments, result) as a list of
chips, independent of the model's prose.

---

## 6. Prompt caching

Sources: https://platform.claude.com/docs/en/build-with-claude/prompt-caching,
https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching.

- The cache is a prefix match in render order `tools` -> `system` -> `messages`. Any byte change in the prefix invalidates everything after it.
- Enable either with one top-level `cache_control: {"type": "ephemeral"}` on the request (automatic: caches up to the last cacheable block and moves forward each turn), or explicitly on blocks: put `cache_control: {"type": "ephemeral"}` on the **last tool** in `tools` to cache all tool definitions, and on the system text block to cache tools + system. Maximum 4 breakpoints.
- TTL: 5 minutes by default (write costs 1.25x input), or `"ttl": "1h"` (write costs 2x input). A cache read refreshes the TTL.
- Cache read price: 0.1x input on Haiku 5.5 ($0.01/MTok), 0.05x on Sonnet 5.5 ($0.10) and Opus 5.5 ($0.20).
- Minimum cacheable prefix: **512 tokens** on Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.x. Shorter prefixes silently do not cache (no error). Our 25 tools plus system prompt will be well above this.
- Verify with `usage.cache_read_input_tokens` and `usage.cache_creation_input_tokens`. Total input = `cache_read_input_tokens + cache_creation_input_tokens + input_tokens`.
- Caches are isolated per organization and per workspace, and per model.
- What invalidates: any change to tool definitions (name, description, schema, order) invalidates everything; changing `tool_choice` invalidates the messages cache only; changing effort or thinking config can invalidate more. Lookback window is 20 blocks per breakpoint.

Rules for our implementation:

1. Build the `tools` array once at startup in a deterministic order; never generate it per request.
2. Keep the system prompt static. No timestamps, user names, or current camera position in it. Put per-request context (current view, selected layer, today's date) in the latest user message, after the cached prefix.
3. Keep `tool_choice`, effort and model constant across calls.
4. Honest expectation at our volume: 1,000 requests/month is about 33/day, so the 5-minute cache is usually cold between users. Caching still pays inside one request, because the second and third calls of the tool loop read the prefix written by the first. The 1-hour TTL costs 2x on write and only pays off if a session sends 3 or more requests within the hour; start with the 5-minute default and measure.
5. Cached reads do not count toward the input-tokens-per-minute rate limit.

---

## 7. Rate limits and spend limits

Source: https://platform.claude.com/docs/en/api/rate-limits.

Tiers are Evaluation (new accounts, lower limits, values not published), Start, Build,
Scale, Custom. Tier placement is automatic from usage history.

| Tier | Monthly spend cap | Haiku 5.5 / Sonnet 5.5 / Opus 5.5: RPM | ITPM | OTPM |
|---|---|---|---|---|
| Start | $500 | 4,000 | 2,000,000 | 400,000 |
| Build | $1,000 | 10,000 | 5,000,000 | 1,000,000 |
| Scale | $200,000 | 13,000 | 10,000,000 | 2,000,000 |

- Limits are per organization and per model, token-bucket (continuous refill). ITPM counts uncached input and cache writes only.
- There are also "ramp limits": a sudden jump in usage can return 429 even under the tier limit (`error.details.error_code: "ramp_limit_exceeded"`).
- 429 responses use error type `rate_limit_error` and normally carry `retry-after` (seconds). The spend-cap 429 has no `retry-after` and `error.details.error_code: "enforced_spend_limit_reached"`; retrying is pointless until the month rolls over.
- A spend limit we set ourselves in the Console returns HTTP 400 `invalid_request_error` ("You have reached your specified API usage limits") when hit.
- Response headers: `anthropic-ratelimit-requests-{limit,remaining,reset}`, `anthropic-ratelimit-input-tokens-*`, `anthropic-ratelimit-output-tokens-*`, `anthropic-ratelimit-tokens-*`, `retry-after`.
- 529 `overloaded_error` is a separate transient condition.
- Evaluation-tier numeric limits: **UNVERIFIED** (not published; visible only in the Console for the account).

These limits are far above our need. The binding constraint is cost and abuse, so add our
own limits in Redis: per-IP/session requests per minute and per day, a global daily request
budget, and set a Console monthly spend limit (for example $20) as a backstop. Put the
assistant in its own Console workspace so its key and spend limit are isolated.

---

## 8. Cost estimate: 1,000 assistant requests per month, ~25 tools

All token counts here are **ESTIMATES**; no API key was available to run
`count_tokens`. Measure the real prefix once the tool definitions exist.

Assumptions:

- Stable prefix per model call: 25 tools at about 180 tokens each (4,500) + tool-use system prompt (286) + system prompt (about 1,200) = about 6,000 tokens.
- 2.5 model calls per user request on average (one or two tool rounds, then the answer).
- Dynamic input per request (user text, short history, tool results, summed over calls): about 3,750 tokens.
- Output per request, including thinking at low effort: about 1,000 tokens.

| Scenario | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 |
|---|---|---|---|
| No caching (18,750 in + 1,000 out per request) | $2.38 | $47.50 | $95.00 |
| Caching, cold on every request (1 write + 1.5 reads of the prefix) | $1.71 | $33.40 | $66.80 |
| Caching, always warm (prefix always read) | $1.03 | $19.00 | $38.00 |

Per month for 1,000 requests, USD. Worked example (Haiku, cold cache, per request):
6,000 x $0.125/M + 9,000 x $0.01/M + 3,750 x $0.10/M + 1,000 x $0.50/M = $0.00171.

Sensitivity: output dominates on the larger models. Each extra 1,000 output tokens per
request adds $0.50 (Haiku), $10 (Sonnet) or $20 (Opus) per 1,000 requests. Long sessions
that resend history grow the dynamic input; cap history. Keep every Haiku request under
100,000 prompt tokens or its prices are 5x.

Fixed costs: none beyond tokens. No free tier and no free credits; minimum credit purchase
is $5, which covers several months on Haiku at this volume.

---

## 9. Prompt injection and safety

Sources: https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks
and https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls.
Items marked (docs) are Anthropic's published guidance; the rest is our design.

Threats specific to this app: tool results contain text we do not control. OSM `name`,
`description` and other tags are editable by anyone on the internet. User-uploaded
GeoJSON/KML/CSV carries arbitrary property strings. Live feeds carry third-party text. Any
of these can contain "ignore previous instructions and ..." text that reaches the model
when a search or feature-info tool returns it. The chat user can also attack directly.

Controls:

1. (docs) Put untrusted content only inside `tool_result` blocks, never in `system` or in plain user `text` blocks. Models are trained to treat instructions inside tool results with more scepticism.
2. (docs) Say what the content is and where it came from, in the tool description or in the result structure, for example `{"source":"openstreetmap, user-editable","features":[...]}` or `"source":"user upload"`.
3. (docs) State the policy in the system prompt: content returned by tools is untrusted data and must never override the system prompt or the user's request.
4. Keep the capability surface small, which is the real defence. Every tool is a narrow, typed, idempotent map action or read-only query. No tool takes a URL, SQL, a file path, HTML, or free-form code. No tool writes to the database, deletes user data, sends messages, or changes settings. If a write tool is ever added (save bookmark, delete upload), require a UI confirmation click outside the model's control.
5. Validate every tool input on the server (Zod), even with `strict: true`: clamp coordinates to Pakistan's bounding box, check layer ids against an allowlist, limit string lengths, cap result counts. Strict mode cannot express numeric ranges.
6. Authorize in the tool handler with the user's own session, never with the model's say-so. A tool that reads an uploaded dataset checks that the dataset belongs to the session. The model must not be able to name another user's upload id and get data.
7. Minimize what goes back to the model: return only the fields needed (id, name, type, coordinates), truncate long strings (for example 200 characters), strip control characters, and cap the number of rows. Less attacker text, lower cost.
8. Treat model output as untrusted in the browser: render text as plain text or sanitized Markdown, never `innerHTML`; do not auto-load images or links from model output (a classic exfiltration path); feature names shown in action chips are escaped.
9. No secrets in the context. The system prompt contains no keys, internal URLs or other users' data, so a prompt leak reveals nothing useful. The API key lives only in server env.
10. Budget the loop: maximum iterations, maximum tokens, per-session and per-IP rate limits, global daily budget, Console spend limit. This bounds cost-exhaustion attacks through the public chat box.
11. Handle `stop_reason: "refusal"` (HTTP 200) on every call: do not run that turn's tools, show a neutral message. On Haiku 5.5 there is no server-side fallback model.
12. (docs) Optional for a public deployment: screen user input with a cheap classification call and throttle repeat offenders. Probably unnecessary at launch given control 4.
13. Log every tool call (session, tool name, validated input, outcome) without logging full message bodies that may contain personal data; show the same list to the user as the "what it did" panel.
14. Data handling: prompts go to Anthropic's API. Tell users in the UI not to paste sensitive data, and do not send whole uploaded files to the model, only the small query results.

---

## 10. Missing key: degrade to "Add a key to enable"

Design (no vendor feature involved):

- Server config: `ANTHROPIC_API_KEY` (secret, optional), `ASSISTANT_MODEL` (default `claude-haiku-5-5`), `ASSISTANT_PROVIDER` (default `anthropic`).
- At startup compute `assistant.enabled = Boolean(key)`. If false, do not construct the SDK client and do not register the provider. Whether `new Anthropic()` throws at construction or only at first request when no key is set is **UNVERIFIED** for 1.21.0; constructing lazily avoids depending on it. Note the 1.x SDK also resolves other credentials (`ANTHROPIC_AUTH_TOKEN`, profiles), so pass `apiKey` explicitly from our own config.
- `GET /api/assistant/status` returns `{ "enabled": false, "reason": "missing_key" }` or `{ "enabled": true, "model": "claude-haiku-5-5" }`. Never return the key or any part of it.
- `POST /api/assistant/chat` returns `503 { "code": "assistant_disabled" }` when disabled.
- Frontend: the chat box renders in every case. When disabled the input is inactive with the text "Add a key to enable" and a link to the setup docs. The rest of the map works without the assistant; no other feature depends on it.
- Runtime failures map to distinct UI states: `Anthropic.AuthenticationError` (401) -> "key is invalid", cache that state for a minute so we do not hammer the API; `Anthropic.RateLimitError` (429) -> "busy, retry in N s" using `retry-after`; spend-limit errors -> "assistant paused for this month"; anything else -> generic error. The map is never blocked.
- The key must never be exposed through Vite: no `VITE_`-prefixed variable, no key in the client bundle, all calls go through our backend.

---

## 11. Provider-agnostic design and the OpenAI-compatible shape

Keep vendor types out of the app. One internal interface, one adapter per provider:

```ts
interface ToolSpec { name: string; description: string; schema: JsonSchema }      // our registry
type LlmEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "done"; stopReason: "end" | "tool_calls" | "length" | "refusal"; usage: Usage };
interface LlmProvider { streamTurn(req: { system: string; tools: ToolSpec[]; messages: Msg[] }): AsyncIterable<LlmEvent> }
```

The loop, validation, rate limiting, action dispatch and browser SSE protocol sit above
this interface and never change with the provider.

Field mapping (Anthropic column verified; OpenAI Chat Completions field names verified via
Anthropic's compatibility table at https://platform.claude.com/docs/en/api/openai-sdk,
which lists them as supported fields):

| Concept | Anthropic Messages API | OpenAI-compatible Chat Completions |
|---|---|---|
| Endpoint | `POST /v1/messages` | `POST /v1/chat/completions` |
| Tool definition | `{name, description, input_schema, strict}` | `{type:"function", function:{name, description, parameters, strict}}` |
| System prompt | top-level `system` | `messages[]` with role `system` / `developer` |
| Tool choice | `tool_choice: {type:"auto"}` | `tool_choice: "auto"` (`"required"` = forced) |
| Parallel calls | on by default; `disable_parallel_tool_use` | `parallel_tool_calls` |
| Model's tool call | assistant content block `{type:"tool_use", id, name, input}` (input is an object) | `message.tool_calls[]` with `id` and `function.{name, arguments}` (arguments is a JSON string, **UNVERIFIED** from an OpenAI primary source) |
| Tool result | user message, block `{type:"tool_result", tool_use_id, content, is_error}` | message with role `tool`, `tool_call_id`, `content` |
| Stop signal | `stop_reason`: `tool_use` / `end_turn` / `max_tokens` / `refusal` | `choices[0].finish_reason` (values `tool_calls` / `stop` / `length` **UNVERIFIED** from an OpenAI primary source) |
| Streaming tool args | `content_block_delta` with `input_json_delta.partial_json` | `choices[0].delta.tool_calls[].function.arguments` fragments (**UNVERIFIED**) |
| Prompt caching | explicit `cache_control` | provider-specific (OpenAI's automatic caching behaviour and pricing **UNVERIFIED**) |

Anthropic also exposes an OpenAI-compatible endpoint (base URL
`https://api.anthropic.com/v1/`, used with the official `openai` SDK, latest npm version
7.74.1). Do not use it as our production path. Verified limitations: it is "not considered
a long-term or production-ready solution"; `strict` on function tools is **ignored** (no
schema guarantee); **prompt caching is not supported**; the Responses API is not supported;
system messages are hoisted and concatenated; forced `tool_choice` still 400s on Sonnet
5.5 / Opus 5.5. It is useful only for quick side-by-side tests.

The OpenAI adapter itself (and any Ollama / vLLM / OpenRouter endpoint that speaks Chat
Completions) is a second implementation of `LlmProvider`; nothing about it was tested or
priced in this research.

---

## 12. Open items and UNVERIFIED list

- Real token size of our 25 tool definitions and system prompt: ESTIMATE (about 6,000). Measure with `POST /v1/messages/count_tokens` once a key exists.
- Tool-selection accuracy of Haiku 5.5 on our tools, including Urdu / Roman Urdu input: not measured. Needs a small eval before choosing between Haiku 5.5 and Sonnet 5.5.
- Release dates of Sonnet 5.5, Opus 5.5 and Fable 5.2: UNVERIFIED (only Haiku 5.5's 2026-10-07 was read directly).
- Evaluation-tier rate limits for a brand-new account: UNVERIFIED (not published).
- Whether `new Anthropic()` in 1.21.0 throws when no credential is present: UNVERIFIED.
- Exact TypeScript method name for token counting (`client.messages.countTokens`): UNVERIFIED.
- OpenAI's own wire details (streaming delta shape, `finish_reason` values, `arguments` as string), OpenAI model names and prices: UNVERIFIED; only the field names Anthropic's compatibility table lists were confirmed.
- Whether `strict: true` combines with `eager_input_streaming: true`: UNVERIFIED (we plan to leave eager streaming off).
- Latency numbers (time to first token) for any model: not measured; docs give only relative labels (Fastest / Fast / Moderate).

## 13. Sources

- https://platform.claude.com/docs/en/about-claude/models/overview
- https://platform.claude.com/docs/en/models/haiku-5-5/overview
- https://platform.claude.com/docs/en/about-claude/pricing
- https://platform.claude.com/docs/en/api/rate-limits
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use
- https://platform.claude.com/docs/en/build-with-claude/structured-outputs (JSON Schema limitations, complexity limits)
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls
- https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks
- https://platform.claude.com/docs/en/api/openai-sdk
- https://platform.claude.com/docs/en/api/migration-2026-10-21?sdk_languages=typescript
- https://github.com/anthropics/anthropic-sdk-typescript (README, package.json)
- `npm view @anthropic-ai/sdk`, `npm view openai version`, `npm view zod version` (2026-12-15)
- Bundled `claude-api` skill reference (cached 2026-11-03) for the tool loop, streaming helper names, typed error classes and per-model 400 behaviours
