import type { JsonValue } from "@taut-format/core";

export interface PlaygroundPreset {
  id: string;
  label: string;
  data: JsonValue;
}

export const PRESETS: PlaygroundPreset[] = [
  {
    id: "interned-logs",
    label: "Repeated Logs ($hash Interning + ~ Sparse)",
    data: {
      service: "taut-gateway",
      logs: [
        {
          id: 1,
          endpoint: "internal/v1/workspaces/production/agents/orchestrator/dispatch",
          cluster: "urn:cluster:ap-northeast-2:prod-inference-pool",
          ok: true,
          note: null,
        },
        {
          id: 2,
          endpoint: "internal/v1/workspaces/production/agents/orchestrator/dispatch",
          cluster: "urn:cluster:ap-northeast-2:prod-inference-pool",
          ok: true,
        },
        {
          id: 3,
          endpoint: "internal/v1/workspaces/production/memory/vector-index/query",
          cluster: "urn:cluster:ap-northeast-2:prod-inference-pool",
          ok: false,
          note: "timeout",
        },
        {
          id: 4,
          endpoint: "internal/v1/workspaces/production/memory/vector-index/query",
          cluster: "urn:cluster:ap-northeast-2:prod-inference-pool",
          ok: true,
        },
      ],
    },
  },
  {
    id: "nested-orders",
    label: "Nested Orders (@orders[] Cursor + Sub-Tables)",
    data: {
      http: {
        tls: {
          enabled: true,
          min_version: "1.3",
          alpn: ["h2", "http/1.1"],
        },
      },
      orders: [
        {
          id: "ord_101",
          total: 49.5,
          items: [
            { sku: "A1", qty: 2 },
            { sku: "B4", qty: 1 },
          ],
        },
        {
          id: "ord_102",
          total: 12.0,
          items: [
            { sku: "C9", qty: 1 },
            { sku: "D2", qty: 3 },
          ],
        },
      ],
    },
  },
  {
    id: "multiline-prompts",
    label: "Agent Prompts (| Zero-Escape Multiline)",
    data: {
      agent: "code-reviewer",
      prompts: {
        system: [
          "You are a precise code reviewer.",
          "Always return minimal zero-noise diffs.",
          "Never fabricate APIs or test outputs.",
        ].join("\n"),
        snippet: [
          "function greet(name: string): string {",
          "  return `Hello, \"${name}\"!`;",
          "}",
        ].join("\n"),
      },
    },
  },
  {
    id: "norway-config",
    label: "Config & Norway Edge Cases",
    data: {
      app: "taut-gateway",
      countries: ["US", "KR", "NO", "JP"],
      flags: {
        strict: true,
        legacy: false,
        override: null,
      },
      literal_strings: ["true", "false", "null", "0123", "v1.0.0", "한국어 🚀"],
      empty_obj: {},
      empty_arr: [],
    },
  },
];
