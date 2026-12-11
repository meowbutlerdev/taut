import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JsonObject, JsonValue } from "@taut-format/core";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "../fixtures");

export interface BenchmarkDataset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: "synthetic" | "real-world";
  /** True when the payload is a flat array of objects (or single top-level key holding one) representable in CSV/TSV/JSONL. */
  readonly isFlatTable: boolean;
  /** Optional key holding the flat row array when the root is an object wrapper. */
  readonly flatArrayKey?: string;
  /** True when the payload contains null values or root arrays that TOML cannot represent natively. */
  readonly hasNullOrRootArray: boolean;
  readonly data: JsonValue;
}

function containsNull(v: JsonValue): boolean {
  if (v === null) return true;
  if (Array.isArray(v)) return v.some(containsNull);
  if (typeof v === "object") return Object.values(v).some(containsNull);
  return false;
}

function loadJsonFixture(filename: string): JsonValue {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, filename), "utf8")) as JsonValue;
}

function buildUniformTable(): JsonValue {
  const roles = ["admin", "editor", "viewer", "reviewer"];
  const regions = ["ap-northeast-2", "us-west-2", "eu-central-1"];
  const rows: JsonObject[] = [];
  for (let i = 1; i <= 50; i++) {
    rows.push({
      id: i,
      username: `user_${String(i).padStart(3, "0")}`,
      role: roles[i % roles.length]!,
      region: regions[i % regions.length]!,
      score: Number((50 + ((i * 17) % 50) + (i % 10) * 0.1).toFixed(1)),
      active: i % 5 !== 0,
    });
  }
  return { users: rows };
}

function buildSparseTable(): JsonValue {
  const rows: JsonObject[] = [];
  for (let i = 1; i <= 50; i++) {
    const row: JsonObject = {
      id: i,
      name: `agent_${i}`,
      active: i % 3 !== 0,
    };
    if (i % 2 === 0) row["team"] = i % 4 === 0 ? "platform" : "ml-infra";
    if (i % 3 === 0) row["bio"] = null;
    else if (i % 5 === 0) row["bio"] = `Maintainer #${i}`;
    if (i % 4 === 0) row["retries"] = i % 7;
    if (i % 6 === 0) row["note"] = "flagged";
    rows.push(row);
  }
  return { records: rows };
}

function buildDeepNestedConfig(): JsonValue {
  return {
    service: "taut-gateway",
    version: "1.0.0",
    runtime: {
      cluster: {
        name: "prod-seoul-01",
        region: "ap-northeast-2",
        autoscaling: {
          min_replicas: 4,
          max_replicas: 32,
          target_cpu_pct: 70,
        },
      },
      http: {
        port: 8443,
        tls: {
          enabled: true,
          min_version: "1.3",
          alpn: ["h2", "http/1.1"],
          cipher_suites: ["TLS_AES_256_GCM_SHA384", "TLS_CHACHA20_POLY1305_SHA256"],
        },
        limits: {
          max_conns: 10000,
          idle_timeout_ms: 30000,
          header_bytes: 16384,
        },
      },
      observability: {
        logging: {
          level: "info",
          format: "structured",
          redact_fields: ["authorization", "cookie", "x-api-key"],
        },
        metrics: {
          enabled: true,
          interval_ms: 5000,
          namespace: "gateway_edge",
        },
      },
    },
  };
}

function buildRepeatedStringsLogs(): JsonValue {
  const endpoints = [
    "internal/v1/workspaces/production/agents/orchestrator/dispatch",
    "internal/v1/workspaces/production/memory/vector-index/query",
    "internal/v1/workspaces/production/telemetry/trace-collector/ingest",
  ];
  const clusters = [
    "urn:cluster:ap-northeast-2:prod-inference-pool-alpha",
    "urn:cluster:us-west-2:prod-inference-pool-beta",
  ];
  const statuses = ["OK_COMPLETED_DETERMINISTIC", "OK_CACHED_RESPONSE"];
  const rows: JsonObject[] = [];
  for (let i = 1; i <= 60; i++) {
    rows.push({
      seq: i,
      endpoint: endpoints[i % endpoints.length]!,
      cluster: clusters[i % clusters.length]!,
      status: statuses[i % statuses.length]!,
      latency_ms: 12 + ((i * 23) % 180),
      ok: true,
    });
  }
  return { logs: rows };
}

function buildHeterogeneousArray(): JsonValue {
  return [
    1,
    "NO",
    true,
    null,
    "007",
    [10, 20, [30, 40]],
    { kind: "event", code: "2026-12-10", tags: ["core", "v1"] },
    { kind: "metric", value: 99.95, ok: false },
    "true",
    [],
    {},
  ];
}

function buildMultilinePrompts(): JsonValue {
  return {
    agent: "code-reviewer",
    model: "gemini-pro",
    prompts: {
      system: [
        "You are a strict, deterministic code reviewer.",
        "Follow these rules:",
        "1. Verify 1-byte LL(1) grammar invariants.",
        "2. Check for zero-noise Git diffs.",
        "3. Never fabricate file paths or test results.",
        "4. Return concise, actionable patches.",
      ].join("\n"),
      review_template: [
        "function review(diff: string): Verdict {",
        "  if (diff.length === 0) return { ok: true, notes: [] };",
        "  const issues = scanInvariants(diff);",
        "  return { ok: issues.length === 0, notes: issues };",
        "}",
      ].join("\n"),
      sql_audit: [
        "SELECT tenant_id, COUNT(*) AS active_sessions",
        "FROM agent_sessions",
        "WHERE status = 'active'",
        "GROUP BY tenant_id",
        "ORDER BY active_sessions DESC;",
      ].join("\n"),
    },
  };
}

function buildTinyObject(): JsonValue {
  return {
    id: 42,
    name: "taut",
    stable: true,
    ratio: 0.98,
    tag: "v1",
  };
}

function buildDenseNumericMatrix(): JsonValue {
  const points: JsonValue[] = [];
  for (let i = 0; i < 60; i++) {
    const t = 1700000000 + i * 60;
    const x = Number((Math.sin(i * 0.3) * 100).toFixed(3));
    const y = Number((Math.cos(i * 0.3) * 100).toFixed(3));
    const z = Number(((i % 11) * 1.25).toFixed(2));
    points.push([t, x, y, z]);
  }
  return {
    sensor: "imu_01",
    unit: "deg_s",
    samples: points,
  };
}

export function getBenchmarkDatasets(): BenchmarkDataset[] {
  const dependabotSchema = loadJsonFixture("schemastore-dependabot.json");
  const twitterSlice = loadJsonFixture("simdjson-twitter-10.json");

  const datasets: BenchmarkDataset[] = [
    {
      id: "uniform_table",
      name: "1. Uniform Table (50 rows)",
      description: "Homogeneous 50-row user table",
      category: "synthetic",
      isFlatTable: true,
      flatArrayKey: "users",
      hasNullOrRootArray: false,
      data: buildUniformTable(),
    },
    {
      id: "sparse_table",
      name: "2. Sparse Table (50 rows, ~65% density)",
      description: "Sparse records mixing absent keys (~) and explicit null",
      category: "synthetic",
      isFlatTable: true,
      flatArrayKey: "records",
      hasNullOrRootArray: true,
      data: buildSparseTable(),
    },
    {
      id: "deep_nested_config",
      name: "3. Deep Nested Config",
      description: "4-level nested gateway/TLS/observability config",
      category: "synthetic",
      isFlatTable: false,
      hasNullOrRootArray: false,
      data: buildDeepNestedConfig(),
    },
    {
      id: "repeated_strings_logs",
      name: "4. Repeated Strings Logs (60 rows)",
      description: "API/log rows with long repeated paths & URNs ($hash interning)",
      category: "synthetic",
      isFlatTable: true,
      flatArrayKey: "logs",
      hasNullOrRootArray: false,
      data: buildRepeatedStringsLogs(),
    },
    {
      id: "heterogeneous_array",
      name: "5. Heterogeneous Mixed Array",
      description: "Root mixed array with primitives, nested arrays, objects & Norway strings",
      category: "synthetic",
      isFlatTable: false,
      hasNullOrRootArray: true,
      data: buildHeterogeneousArray(),
    },
    {
      id: "multiline_prompts",
      name: "6. Multiline Prompts & Code",
      description: "Agent system prompts, TypeScript & SQL multiline blocks (| syntax)",
      category: "synthetic",
      isFlatTable: false,
      hasNullOrRootArray: false,
      data: buildMultilinePrompts(),
    },
    {
      id: "tiny_object",
      name: "7. Tiny Object (Break-Even Control)",
      description: "Small 5-key non-repetitive object (honest overhead check)",
      category: "synthetic",
      isFlatTable: false,
      hasNullOrRootArray: false,
      data: buildTinyObject(),
    },
    {
      id: "dense_numeric_matrix",
      name: "8. Dense Numeric Matrix (60×4 floats)",
      description: "Non-tabular 2D sensor float matrix (honest numeric-array comparison)",
      category: "synthetic",
      isFlatTable: false,
      hasNullOrRootArray: false,
      data: buildDenseNumericMatrix(),
    },
    {
      id: "realworld_schemastore_dependabot",
      name: "9. Real-World: SchemaStore Dependabot Schema",
      description: "Apache-2.0 deeply nested unstructured JSON Schema (SchemaStore/schemastore)",
      category: "real-world",
      isFlatTable: false,
      hasNullOrRootArray: containsNull(dependabotSchema) || Array.isArray(dependabotSchema),
      data: dependabotSchema,
    },
    {
      id: "realworld_simdjson_twitter",
      name: "10. Real-World: simdjson Twitter API (10 tweets)",
      description: "Apache-2.0/MIT nested REST API corpus slice (simdjson/simdjson twitter.json)",
      category: "real-world",
      isFlatTable: false,
      hasNullOrRootArray: containsNull(twitterSlice) || Array.isArray(twitterSlice),
      data: twitterSlice,
    },
  ];

  const optionalFixtures: Array<{
    file: string;
    id: string;
    name: string;
    description: string;
  }> = [
    {
      file: "openapi-petstore3.json",
      id: "realworld_openapi_petstore3",
      name: "11. Real-World: Swagger Petstore OpenAPI 3.0",
      description: "Apache-2.0 OpenAPI 3.0.4 specification (swagger-api/swagger-petstore)",
    },
    {
      file: "simdjson-github-events-15.json",
      id: "realworld_github_events",
      name: "12. Real-World: simdjson GitHub Events (15 events)",
      description: "Apache-2.0/MIT GitHub Events API stream (simdjson/simdjson-data github_events.json)",
    },
    {
      file: "k8s-statefulset.json",
      id: "realworld_k8s_statefulset",
      name: "13. Real-World: Kubernetes StatefulSet Manifest",
      description: "Apache-2.0 Kubernetes StatefulSet/Service manifest (kubernetes/kubernetes)",
    },
  ];

  for (const opt of optionalFixtures) {
    const fullPath = join(FIXTURES_DIR, opt.file);
    if (existsSync(fullPath)) {
      const data = loadJsonFixture(opt.file);
      datasets.push({
        id: opt.id,
        name: opt.name,
        description: opt.description,
        category: "real-world",
        isFlatTable: false,
        hasNullOrRootArray: containsNull(data) || Array.isArray(data),
        data,
      });
    }
  }

  return datasets;
}
