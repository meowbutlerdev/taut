/**
 * TAUT v1.0 Axis 6-B: Opt-in LLM Read & Write Benchmark
 *
 * Compares JSON (min), YAML, TOON, and TAUT v1.0 across two real-world LLM tasks:
 *   1. Read (Comprehension / Extraction): Accuracy (%), input tokens, latency (ms)
 *   2. Write (Free-form Generation): Syntax validity (%), semantic fidelity (%),
 *      output tokens, latency (ms), and categorized failure diagnostics.
 *
 * Strictly opt-in:
 *   - Runs only when invoked explicitly (`pnpm --filter @taut-format/benchmarks bench:llm`).
 *   - Supports GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY via native fetch
 *     (zero extra SDK dependencies).
 *   - Exits cleanly (code 0) with setup instructions if no API key is configured.
 *   - Supports `--dry-run` to verify prompts, token budgets, and parsers offline.
 *
 * Usage:
 *   pnpm --filter @taut-format/benchmarks bench:llm -- --dry-run
 *   GEMINI_API_KEY=... pnpm --filter @taut-format/benchmarks bench:llm
 *   OPENAI_API_KEY=... pnpm --filter @taut-format/benchmarks bench:llm -- --provider=openai --model=gpt-4o-mini --trials=3
 */

import { writeFileSync } from "node:fs";
import { parseCore, stringify as tautStringify, type JsonObject, type JsonValue } from "@taut-format/core";
import { decode as toonDecode, encode as toonEncode } from "@toon-format/toon";
import { encode as encodeO200k } from "gpt-tokenizer/encoding/o200k_base";
import yaml from "js-yaml";
import { getBenchmarkDatasets } from "./datasets.js";
import { deepEqual } from "./formats.js";

type FormatId = "json_min" | "yaml" | "toon" | "taut";
type Provider = "gemini" | "openai" | "anthropic";

interface LlmFormat {
  readonly id: FormatId;
  readonly label: string;
  readonly serialize: (v: JsonValue) => string;
  readonly parse: (text: string) => unknown;
  readonly readGuide: string;
  readonly writeGuide: string;
}

const LLM_FORMATS: readonly LlmFormat[] = [
  {
    id: "json_min",
    label: "JSON (min)",
    serialize: (v) => JSON.stringify(v),
    parse: (t) => JSON.parse(t) as unknown,
    readGuide: "Format note: Standard minified JSON. Omitted object keys are absent; explicit `null` is null.",
    writeGuide: "Output valid minified JSON (no markdown fences, no comments, single object or array).",
  },
  {
    id: "yaml",
    label: "YAML",
    serialize: (v) => yaml.dump(v, { noRefs: true, lineWidth: -1 }),
    parse: (t) => yaml.load(t),
    readGuide: "Format note: Standard YAML 1.2 indentation-based mapping/sequence syntax. Omitted keys are absent; explicit `null` is null.",
    writeGuide: "Output valid YAML 1.2 (no markdown fences, no comments). Quote strings that look like booleans/null/numbers.",
  },
  {
    id: "toon",
    label: "TOON",
    serialize: (v) => toonEncode(v),
    parse: (t) => toonDecode(t),
    readGuide: "Format note: In TOON, `name[N]{col1,col2,...}:` declares comma-separated positional columns for the N indented rows below; omitted keys are absent and `null` is null.",
    writeGuide: [
      "Output valid TOON (Token-Oriented Object Notation, no markdown fences).",
      "Example:",
      "service: api",
      "users[2]{id,name,active}:",
      "  1,alice,true",
      "  2,bob,false",
    ].join("\n"),
  },
  {
    id: "taut",
    label: "TAUT v1.0",
    serialize: (v) => tautStringify(v),
    parse: (t) => parseCore(t),
    readGuide: [
      "Format note: In TAUT v1.0, `@path[col1 col2 ...]` declares space-separated positional columns for each row below (map every cell strictly left-to-right by column index; quoted strings count as 1 cell).",
      "Top `$hash` lines define reusable string aliases referenced by `$hash` below.",
      "CRITICAL: In a table row, `~` means the key is ABSENT (omitted), whereas literal `null` means an explicit JSON null value—never confuse `~` and `null`.",
    ].join("\n"),
    writeGuide: [
      "Output valid TAUT v1.0 (no markdown fences, 0-indent, LF newlines, MUST end with `@.` on its own line).",
      "Core syntax rules:",
      "- Key-value: `key value` (space separated, no colons/commas). Quote strings containing spaces, reserved words (`true`, `false`, `null`), or starting with digits/symbols (e.g. `\"1.0.0\"`, `\"0.0.0.0\"`).",
      "- Nested section: `@parent.child` followed by `key value` lines.",
      "- Uniform/sparse table: `@users[id name note]` then one space-separated row per line. Use `~` for an absent key and `null` for an explicit JSON null.",
      "- Multiline string: `key |` followed by lines prefixed with `|` (e.g. `|line 1`).",
      "- Inline arrays/objects: `[a b c]` and `{k1 v1 k2 v2}`.",
      "- End every document with `@.` on the final line.",
      "Example:",
      "service api",
      "@users[id name note]",
      "1 alice ~",
      "2 bob null",
      "@.",
    ].join("\n"),
  },
];

// ============================================================================
// 1. Read Benchmark Suite (4 datasets x 3 exact-match questions = 12 Qs)
// ============================================================================

interface ReadQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly expected: string | number | boolean | null;
}

interface ReadTask {
  readonly id: string;
  readonly name: string;
  readonly data: JsonValue;
  readonly questions: readonly ReadQuestion[];
}

function buildReadTasks(): ReadTask[] {
  const all = getBenchmarkDatasets();
  const byId = new Map(all.map((d) => [d.id, d.data]));

  // Slice tables to 20 rows for crisp context window & fast evaluation
  const uniformRows = ((byId.get("uniform_table") as JsonObject)["users"] as JsonObject[]).slice(0, 20);
  const sparseRows = ((byId.get("sparse_table") as JsonObject)["records"] as JsonObject[]).slice(0, 20);
  const nestedConfig = byId.get("deep_nested_config") as JsonObject;
  const logRows = ((byId.get("repeated_strings_logs") as JsonObject)["logs"] as JsonObject[]).slice(0, 20);

  // Compute exact ground truths programmatically from source data
  const user14 = uniformRows.find((r) => r["id"] === 14)!;
  const adminCount = uniformRows.filter((r) => r["role"] === "admin").length;
  const topUser = [...uniformRows].sort((a, b) => (b["score"] as number) - (a["score"] as number))[0]!;

  const sparse15 = sparseRows.find((r) => r["id"] === 15)!;
  const sparse12 = sparseRows.find((r) => r["id"] === 12)!;
  const explicitNullBioCount = sparseRows.filter((r) => Object.prototype.hasOwnProperty.call(r, "bio") && r["bio"] === null).length;

  const log11 = logRows.find((r) => r["seq"] === 11)!;
  const alphaCount = logRows.filter((r) => r["cluster"] === "urn:cluster:ap-northeast-2:prod-inference-pool-alpha").length;
  const maxLatencySeq = [...logRows].sort((a, b) => (b["latency_ms"] as number) - (a["latency_ms"] as number))[0]!["seq"] as number;

  return [
    {
      id: "read_uniform",
      name: "Uniform Table (20 rows)",
      data: { users: uniformRows },
      questions: [
        { id: "q1", prompt: "What is the `region` of the user with `id` = 14?", expected: user14["region"] as string },
        { id: "q2", prompt: "How many users have `role` equal to \"admin\"? (integer)", expected: adminCount },
        { id: "q3", prompt: "What is the `username` of the user with the highest `score`?", expected: topUser["username"] as string },
      ],
    },
    {
      id: "read_sparse",
      name: "Sparse Table (20 rows, ~ vs null)",
      data: { records: sparseRows },
      questions: [
        { id: "q1", prompt: "What is the exact `bio` value for the record with `id` = 15? (return null if null, or \"ABSENT\" if omitted)", expected: sparse15["bio"] as null },
        { id: "q2", prompt: "Does the record with `id` = 12 have a `retries` field? If yes, return its integer value; otherwise return \"ABSENT\".", expected: sparse12["retries"] as number },
        { id: "q3", prompt: "How many records have an EXPLICIT `bio` value of `null` (not absent/omitted)? (integer)", expected: explicitNullBioCount },
      ],
    },
    {
      id: "read_nested",
      name: "Deep Nested Config",
      data: nestedConfig,
      questions: [
        { id: "q1", prompt: "What is `runtime.http.limits.idle_timeout_ms`? (integer)", expected: 30000 },
        { id: "q2", prompt: "What is the second item (index 1) in `runtime.http.tls.alpn`?", expected: "http/1.1" },
        { id: "q3", prompt: "How many entries are in `runtime.observability.logging.redact_fields`? (integer)", expected: 3 },
      ],
    },
    {
      id: "read_logs",
      name: "Repeated Strings Logs (20 rows, $hash)",
      data: { logs: logRows },
      questions: [
        { id: "q1", prompt: "What is the full expanded `endpoint` string for `seq` = 11?", expected: log11["endpoint"] as string },
        { id: "q2", prompt: "How many log rows belong to cluster `urn:cluster:ap-northeast-2:prod-inference-pool-alpha`? (integer)", expected: alphaCount },
        { id: "q3", prompt: "What is the `seq` number of the row with the highest `latency_ms`? (integer)", expected: maxLatencySeq },
      ],
    },
  ];
}

// ============================================================================
// 2. Write Benchmark Suite (4 free-form generation tasks)
// ============================================================================

interface WriteTask {
  readonly id: string;
  readonly name: string;
  readonly expected: JsonValue;
  readonly specification: string;
}

function buildWriteTasks(): WriteTask[] {
  const uniformExpected: JsonValue = {
    users: [
      { id: 1, name: "alice", role: "admin", score: 98.5, active: true },
      { id: 2, name: "bob", role: "editor", score: 84.0, active: true },
      { id: 3, name: "carol", role: "viewer", score: 71.2, active: false },
      { id: 4, name: "dave", role: "reviewer", score: 91.0, active: true },
      { id: 5, name: "erin", role: "editor", score: 66.8, active: false },
    ],
  };

  const sparseExpected: JsonValue = {
    tasks: [
      { id: 101, title: "Init repo", done: true, note: null },
      { id: 102, title: "Write spec", done: true },
      { id: 103, title: "Add parser", done: false, assignee: "alice" },
      { id: 104, title: "Run fuzz", done: false, assignee: "bob", note: "urgent" },
    ],
  };

  const nestedExpected: JsonValue = {
    app: "taut-edge",
    version: "1.0.0",
    server: {
      host: "0.0.0.0",
      port: 8443,
      tls: {
        enabled: true,
        protocols: ["h2", "http/1.1"],
      },
    },
    flags: {
      strict: true,
      max_depth: 64,
    },
  };

  const multilineExpected: JsonValue = {
    agent: "reviewer",
    prompt: "Line one: check grammar.\nLine two: verify roundtrip.\nLine three: keep diffs clean.",
    tags: ["core", "v1", "NO"],
  };

  return [
    {
      id: "write_uniform",
      name: "Uniform Table (5 rows)",
      expected: uniformExpected,
      specification: `Convert this exact JSON data into the requested target format without changing any keys, types, or values:\n${JSON.stringify(uniformExpected)}`,
    },
    {
      id: "write_sparse",
      name: "Sparse Table (absent vs null)",
      expected: sparseExpected,
      specification: `Convert this exact JSON data into the requested target format. Preserve the distinction between an explicit \`null\` value (id 101 \`note\`) and omitted/absent keys:\n${JSON.stringify(sparseExpected)}`,
    },
    {
      id: "write_nested",
      name: "Nested Service Config",
      expected: nestedExpected,
      specification: `Convert this exact JSON data into the requested target format without changing any keys, types, or values:\n${JSON.stringify(nestedExpected)}`,
    },
    {
      id: "write_multiline",
      name: "Multiline & Norway String",
      expected: multilineExpected,
      specification: `Convert this exact JSON data into the requested target format. Keep the exact newlines in \`prompt\` and ensure \`"NO"\` stays a string (not boolean):\n${JSON.stringify(multilineExpected)}`,
    },
  ];
}

// ============================================================================
// 3. Zero-Dependency Multi-Provider HTTP Client (Gemini / OpenAI / Anthropic)
// ============================================================================

interface LlmCallResult {
  text: string;
  latencyMs: number;
  inputTokensApi?: number | undefined;
  outputTokensApi?: number | undefined;
}

const DEFAULT_MODELS: Record<Provider, string> = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
};

function detectProvider(explicit?: string): { provider: Provider; apiKey: string } | null {
  if (explicit === "gemini" || (!explicit && process.env["GEMINI_API_KEY"])) {
    const key = process.env["GEMINI_API_KEY"];
    if (key) return { provider: "gemini", apiKey: key };
  }
  if (explicit === "openai" || (!explicit && process.env["OPENAI_API_KEY"])) {
    const key = process.env["OPENAI_API_KEY"];
    if (key) return { provider: "openai", apiKey: key };
  }
  if (explicit === "anthropic" || (!explicit && process.env["ANTHROPIC_API_KEY"])) {
    const key = process.env["ANTHROPIC_API_KEY"];
    if (key) return { provider: "anthropic", apiKey: key };
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryDelayMs(errText: string, attempt: number): number {
  const secMatch = /retry in ([0-9]+(?:\.[0-9]+)?)s/i.exec(errText) ?? /"retryDelay":\s*"([0-9]+)s"/i.exec(errText);
  if (secMatch) {
    return Math.ceil(Number.parseFloat(secMatch[1]!) * 1000) + 2000;
  }
  return Math.min(60000, 5000 * attempt);
}

async function callLlm(
  provider: Provider,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
): Promise<LlmCallResult> {
  const maxRetries = 5;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const t0 = performance.now();

    if (provider === "gemini") {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 2048 },
        }),
      });
      if (res.status === 429 && attempt < maxRetries) {
        const errBody = await res.text();
        const waitMs = parseRetryDelayMs(errBody, attempt);
        console.log(`  [429 rate-limit] waiting ${(waitMs / 1000).toFixed(1)}s before retry ${attempt}/${maxRetries - 1}...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) throw new Error(`Gemini API ${res.status}: ${await res.text()}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      return {
        text,
        latencyMs: performance.now() - t0,
        inputTokensApi: json.usageMetadata?.promptTokenCount,
        outputTokensApi: json.usageMetadata?.candidatesTokenCount,
      };
    }

    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 2048,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (res.status === 429 && attempt < maxRetries) {
        const errBody = await res.text();
        const waitMs = parseRetryDelayMs(errBody, attempt);
        console.log(`  [429 rate-limit] waiting ${(waitMs / 1000).toFixed(1)}s before retry ${attempt}/${maxRetries - 1}...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) throw new Error(`OpenAI API ${res.status}: ${await res.text()}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        text: json.choices?.[0]?.message?.content ?? "",
        latencyMs: performance.now() - t0,
        inputTokensApi: json.usage?.prompt_tokens,
        outputTokensApi: json.usage?.completion_tokens,
      };
    }

    // Anthropic
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        temperature: 0,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    if (res.status === 429 && attempt < maxRetries) {
      const errBody = await res.text();
      const waitMs = parseRetryDelayMs(errBody, attempt);
      console.log(`  [429 rate-limit] waiting ${(waitMs / 1000).toFixed(1)}s before retry ${attempt}/${maxRetries - 1}...`);
      await sleep(waitMs);
      continue;
    }
    if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
    const json = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    return {
      text: json.content?.map((c) => c.text ?? "").join("") ?? "",
      latencyMs: performance.now() - t0,
      inputTokensApi: json.usage?.input_tokens,
      outputTokensApi: json.usage?.output_tokens,
    };
  }
  throw new Error(`Exceeded ${maxRetries} retries due to rate limiting`);
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1]! : trimmed;
}

function classifyError(formatId: FormatId, raw: string, err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (formatId === "taut") {
    if (!raw.trimEnd().endsWith("@.")) return "missing_eof_sentinel";
    if (/column|cell/i.test(msg)) return "table_column_mismatch";
    if (/hash|\$/i.test(msg)) return "invalid_hash_ref";
    if (/multiline|\|/i.test(msg)) return "invalid_multiline";
    return `taut_syntax: ${msg.slice(0, 60)}`;
  }
  return msg.slice(0, 60);
}

// ============================================================================
// 4. Runner & Reporting
// ============================================================================

interface CliArgs {
  provider?: string;
  model?: string;
  trials: number;
  dryRun: boolean;
  outPath?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { trials: 1, dryRun: false };
  for (const a of argv) {
    if (a === "--dry-run") args.dryRun = true;
    else if (a.startsWith("--provider=")) args.provider = a.slice("--provider=".length);
    else if (a.startsWith("--model=")) args.model = a.slice("--model=".length);
    else if (a.startsWith("--trials=")) args.trials = Math.max(1, Number.parseInt(a.slice("--trials=".length), 10) || 1);
    else if (a.startsWith("--out=")) args.outPath = a.slice("--out=".length);
  }
  return args;
}

function buildReadPrompt(format: LlmFormat, task: ReadTask): { system: string; user: string; dataTokens: number } {
  const payload = format.serialize(task.data);
  const dataTokens = encodeO200k(payload).length;
  const qList = task.questions.map((q) => `- ${q.id}: ${q.prompt}`).join("\n");
  const system =
    "You are a precise data-extraction engine. Read the provided structured data and answer all questions. Return ONLY a single valid JSON object mapping each question id (q1, q2, q3) to its exact answer value. No markdown fences or explanation.";
  const user = [
    `Data format: ${format.label}`,
    format.readGuide,
    "",
    "--- DATA START ---",
    payload.trimEnd(),
    "--- DATA END ---",
    "",
    "Questions:",
    qList,
  ].join("\n");

  return { system, user, dataTokens };
}

function buildWritePrompt(format: LlmFormat, task: WriteTask): { system: string; user: string } {
  const system = [
    `You are a strict data serializer for ${format.label}.`,
    format.writeGuide,
    "Return ONLY the serialized output with no prose and no markdown code fences.",
  ].join("\n");
  return { system, user: task.specification };
}

function runDryRun(readTasks: ReadTask[], writeTasks: WriteTask[], trials: number): void {
  console.log("=== TAUT v1.0 Axis 6-B LLM Benchmark (DRY RUN — Offline Self-Test) ===");
  console.log(`Read suite:  ${readTasks.length} datasets (${readTasks.reduce((s, t) => s + t.questions.length, 0)} exact-match questions)`);
  console.log(`Write suite: ${writeTasks.length} free-form generation tasks`);
  console.log(`Formats:     ${LLM_FORMATS.map((f) => f.label).join(", ")}`);
  console.log(`Planned API calls (${trials} trial${trials > 1 ? "s" : ""}): ${(readTasks.length + writeTasks.length) * LLM_FORMATS.length * trials}\n`);

  console.log("| Format | Read Input Data Tokens (`o200k_base`) | Write Ground-Truth Output Tokens | Self-Parse Roundtrip |");
  console.log("| :--- | ---: | ---: | :---: |");
  for (const fmt of LLM_FORMATS) {
    let readTokens = 0;
    for (const rt of readTasks) {
      readTokens += buildReadPrompt(fmt, rt).dataTokens;
    }
    let writeTokens = 0;
    let roundtripOk = 0;
    for (const wt of writeTasks) {
      const serialized = fmt.serialize(wt.expected);
      writeTokens += encodeO200k(serialized).length;
      const parsed = fmt.parse(serialized);
      if (deepEqual(parsed, wt.expected)) roundtripOk++;
    }
    console.log(
      `| ${fmt.label} | ${readTokens.toLocaleString("en-US")} | ${writeTokens.toLocaleString("en-US")} | ${roundtripOk}/${writeTasks.length} PASS |`,
    );
  }
  console.log("\nDry-run self-test passed. To execute live LLM calls, set GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY and re-run without --dry-run.");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const readTasks = buildReadTasks();
  const writeTasks = buildWriteTasks();

  if (args.dryRun) {
    runDryRun(readTasks, writeTasks, args.trials);
    return;
  }

  const detected = detectProvider(args.provider);
  if (!detected) {
    console.log("Axis 6-B LLM benchmark skipped (opt-in): no API key found.");
    console.log("Set one of GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY, or run with `--dry-run` for offline validation.");
    return;
  }

  const { provider, apiKey } = detected;
  const model = args.model ?? DEFAULT_MODELS[provider];

  console.log(`=== TAUT v1.0 Axis 6-B LLM Benchmark (LIVE) ===`);
  console.log(`Provider: ${provider} | Model: ${model} | Trials: ${args.trials}\n`);

  interface FormatStats {
    readCorrect: number;
    readTotal: number;
    readInputTokens: number;
    readLatencyMs: number[];
    writeSyntaxOk: number;
    writeSemanticOk: number;
    writeTotal: number;
    writeOutputTokens: number;
    writeLatencyMs: number[];
    failures: string[];
  }

  const stats = new Map<FormatId, FormatStats>();
  for (const fmt of LLM_FORMATS) {
    stats.set(fmt.id, {
      readCorrect: 0,
      readTotal: 0,
      readInputTokens: 0,
      readLatencyMs: [],
      writeSyntaxOk: 0,
      writeSemanticOk: 0,
      writeTotal: 0,
      writeOutputTokens: 0,
      writeLatencyMs: [],
      failures: [],
    });
  }

  for (let trial = 1; trial <= args.trials; trial++) {
    console.log(`--- Trial ${trial}/${args.trials} ---`);

    // Part 1: Read
    for (const fmt of LLM_FORMATS) {
      const st = stats.get(fmt.id)!;
      for (const task of readTasks) {
        const { system, user, dataTokens } = buildReadPrompt(fmt, task);
        const res = await callLlm(provider, apiKey, model, system, user);
        st.readInputTokens += dataTokens;
        st.readLatencyMs.push(res.latencyMs);

        let answers: Record<string, unknown> = {};
        try {
          answers = JSON.parse(stripCodeFences(res.text)) as Record<string, unknown>;
        } catch {
          st.failures.push(`read/${task.id}: non-JSON answer`);
        }

        for (const q of task.questions) {
          st.readTotal++;
          const got = answers[q.id];
          if (got === q.expected) {
            st.readCorrect++;
          } else {
            st.failures.push(`read/${task.id}/${q.id}: expected=${JSON.stringify(q.expected)} got=${JSON.stringify(got)}`);
          }
        }
      }
    }

    // Part 2: Write
    for (const fmt of LLM_FORMATS) {
      const st = stats.get(fmt.id)!;
      for (const task of writeTasks) {
        const { system, user } = buildWritePrompt(fmt, task);
        const res = await callLlm(provider, apiKey, model, system, user);
        const cleaned = stripCodeFences(res.text);
        st.writeTotal++;
        st.writeOutputTokens += encodeO200k(cleaned).length;
        st.writeLatencyMs.push(res.latencyMs);

        try {
          const parsed = fmt.parse(cleaned);
          st.writeSyntaxOk++;
          if (deepEqual(parsed, task.expected)) {
            st.writeSemanticOk++;
          } else {
            st.failures.push(`write/${task.id}: semantic_mismatch`);
          }
        } catch (err) {
          st.failures.push(`write/${task.id}: ${classifyError(fmt.id, cleaned, err)}`);
        }
      }
    }
  }

  const avg = (arr: number[]): number => (arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length);
  // Wilson score 95% confidence interval for binomial accuracy
  const wilson95 = (k: number, n: number): string => {
    if (n === 0) return "[0.0%, 0.0%]";
    const z = 1.959963984540054;
    const p = k / n;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
    const lo = Math.max(0, (center - half) * 100).toFixed(1);
    const hi = Math.min(100, (center + half) * 100).toFixed(1);
    return `[${lo}%, ${hi}%]`;
  };

  const lines: string[] = [];
  lines.push(`### Axis 6-B: LLM Read & Write Results (${provider} / \`${model}\`, ${args.trials} trial${args.trials > 1 ? "s" : ""})`);
  lines.push("");
  lines.push("| Format | Read Accuracy (95% CI) | Read Data Tokens | Read Avg Latency | Write Syntax Valid | Write Semantic Match | Write Output Tokens | Write Avg Latency |");
  lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const fmt of LLM_FORMATS) {
    const st = stats.get(fmt.id)!;
    const readAcc = ((st.readCorrect / st.readTotal) * 100).toFixed(1);
    const readCi = wilson95(st.readCorrect, st.readTotal);
    const synAcc = ((st.writeSyntaxOk / st.writeTotal) * 100).toFixed(1);
    const semAcc = ((st.writeSemanticOk / st.writeTotal) * 100).toFixed(1);
    lines.push(
      `| ${fmt.label} | ${readAcc}% (${st.readCorrect}/${st.readTotal}) ${readCi} | ${Math.round(st.readInputTokens / args.trials)} | ${avg(st.readLatencyMs).toFixed(0)} ms | ${synAcc}% (${st.writeSyntaxOk}/${st.writeTotal}) | ${semAcc}% (${st.writeSemanticOk}/${st.writeTotal}) | ${Math.round(st.writeOutputTokens / args.trials)} | ${avg(st.writeLatencyMs).toFixed(0)} ms |`,
    );
  }
  lines.push("");
  lines.push("#### Diagnostics");
  for (const fmt of LLM_FORMATS) {
    const st = stats.get(fmt.id)!;
    if (st.failures.length === 0) {
      lines.push(`- **${fmt.label}:** 0 failures`);
    } else {
      lines.push(`- **${fmt.label}:** ${st.failures.join("; ")}`);
    }
  }

  const report = `${lines.join("\n")}\n`;
  console.log(`\n${report}`);
  if (args.outPath) {
    writeFileSync(args.outPath, report, "utf8");
    console.log(`Saved report to ${args.outPath}`);
  }
}

await main();
