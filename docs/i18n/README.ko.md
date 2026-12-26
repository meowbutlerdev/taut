<div align="center">

  <h1>TAUT</h1>

  <p>Token-Aligned Unified Text (<code>.taut</code>) — LLM 에이전트, 제약 디코딩, 스트리밍 파이프라인, Zero-Noise Git Diff를 위한 AI-네이티브 데이터 직렬화 포맷입니다.</p>

  <p>
    <a href="https://www.npmjs.com/package/@taut-format/core"><img src="https://img.shields.io/npm/v/@taut-format/core?style=flat" alt="npm" /></a>
    <a href="https://pypi.org/project/taut-format/"><img src="https://img.shields.io/pypi/v/taut-format?style=flat" alt="PyPI" /></a>
    <a href="https://crates.io/crates/taut-format"><img src="https://img.shields.io/crates/v/taut-format?style=flat" alt="crates.io" /></a>
    <br />
    <a href="https://github.com/meowbutlerdev/taut/actions"><img src="https://img.shields.io/github/actions/workflow/status/meowbutlerdev/taut/ci.yml?style=flat" alt="Build Status" /></a>
    <a href="https://github.com/meowbutlerdev/taut/blob/main/LICENSE"><img src="https://img.shields.io/github/license/meowbutlerdev/taut?style=flat" alt="License" /></a>
  </p>

  <p>
    <a href="https://taut-playground.meowbutlerdev.workers.dev"><strong>Playground ↗</strong></a> ·
    <a href="https://open-vsx.org/extension/meowbutlerdev/taut-format-vscode">Open VSX ↗</a> ·
    <a href="https://github.com/meowbutlerdev/taut/blob/main/docs/i18n/README.ko.md#빠른-시작">빠른 시작</a> ·
    <a href="https://github.com/meowbutlerdev/taut/blob/main/docs/i18n/README.ko.md#사용법">사용법</a> ·
    <a href="https://github.com/meowbutlerdev/taut/blob/main/docs/i18n/README.ko.md#벤치마크">벤치마크</a> ·
    <a href="https://github.com/meowbutlerdev/taut/issues">Issues</a> ·
    <a href="https://github.com/meowbutlerdev/taut/releases">Changelog</a>
  </p>

  <p>
    <a href="https://github.com/meowbutlerdev/taut/blob/main/README.md">English</a> ·
    <strong>한국어</strong>
  </p>

</div>

---

> **현재 상태:** `v1.1` 공식 명세(ADR 0001–0012, EBNF, GBNF), 레퍼런스 구현(`@taut-format/core`), 스키마 컴파일 GBNF 생성기(`@taut-format/schema-gbnf`), CLI(`@taut-format/cli`), MCP 서버·미들웨어(`@taut-format/mcp`), AI/LLM 어댑터(`@taut-format/ai`), 공용 LSP 서버(`@taut-format/lsp`), Python(`taut-format`), Swift SPM(`TautFormat`), Rust(`taut-format`), Go(`taut-format`), VS Code / Cursor 확장(`editors/vscode/`), Zed 확장(`editors/zed/`), Tree-sitter 문법(`editors/tree-sitter-taut/`), 언어 중립적 Conformance 스위트(**115개 테스트 벡터**), 6대 축 벤치마크, [**Live Web Playground**](https://taut-playground.meowbutlerdev.workers.dev) (`@taut-format/playground`)가 공개되었습니다.

## 미리보기

```taut
%v 1
%count users=2
$a9f2 "engineering/platform/infrastructure"

@http.tls
enabled true
min_version "1.3"
alpn [h2 http/1.1]

@prompts.system
text |
|You are a precise code reviewer.
|Always return minimal diffs.
|Never fabricate APIs.

@users[id!:i name:s dept:s? bio:s?]
1 Alice $a9f2 null
2 Bob ~ "Lead dev"

@orders[]
id ord_101
total 49.5
@orders[].items[sku:s qty:i]
A1 2
B4 1
@.
```

- **Layer 1 (Core):** `@path`, `@path[cols]`, 하이브리드 테이블(`@path[.]` Tail Sub-Section & `@path[+]` Table Append), `@path[]`, `@=` 루트 값, `$hash` 사전 압축, `|` 무이스케이프 멀티라인, `~` 키 부재, `@.` EOF Sentinel — **100% 순수 JSON 1:1 무손실 왕복**.
- **Layer 2 (Envelope · Patch · Blob):** `%` 메타데이터 헤더(`%v`, `%count`, `%schema`), 네이티브 증분 패치 모드(`%mode patch`: `~key`, `@path ~`, PK 테이블 행 업서트/삭제), Base64 토큰 폭탄을 피하는 `&sha256:...` 외부 블롭 참조.

### 네이티브 증분 패치 (`%mode patch`)

에이전트가 500줄짜리 상태 문서를 다시 출력할 필요 없이, 동일한 문법으로 바뀐 줄만 출력해 병합할 수 있습니다:

```taut
%v 1
%mode patch

@http.tls
min_version "1.4"
~deprecated_cipher

@users[id!:i active:b]
2 true
~1
@.
```

## 주요 기능

기존 포맷은 사람이 직접 손으로 작성하던 시대에 설계되었습니다. JSON은 따옴표·괄호·반복 키로 토큰을 낭비하고 스트림이 중간에 끊기면 파싱 전체가 실패하며, YAML은 들여쓰기 의존성으로 제약 디코딩에 부적합하고 연쇄 Diff를 유발합니다. TAUT는 AI 에이전트에 최적화된 구조를 제공하는 동시에 사람에게는 인터랙티브 뷰어와 편집 경험을 제공합니다.

- **극단적인 토큰 효율성:** 닫는 괄호 없는 경로 섹션(`@http.tls`), 하이브리드 테이블(`@users[cols]`, `@path[.]`, `@path[+]`), 배열 추가 커서(`@orders[]`), FNV-1a 64-bit 해시 기반 값 사전 압축(`$k9x2`)으로 합성 8종 워크로드 `o200k_base` 기준 **JSON(min) 대비 `-44.7%`**(**TOON 대비 `-39.7%`**, **CSV/TSV 대비 `-33~35%`**)를 절감하며, 실세계 오픈소스 픽스처 4종에서도 **JSON(min) 대비 `-4.6%`**, **TOON 대비 `-15.3%`**, **YAML 대비 `-17.0%`**, **JSON(pretty) 대비 `-30.7%`**를 달성합니다.
- **휴리스틱 없는 결정론적 스트리밍 복구:** 모든 문서는 명시적 2바이트 EOF Sentinel(`@.`)로 종료합니다. `@.` 이전의 모든 절단을 **휴리스틱 0%로 `truncated: true` 판정**하며, 직전까지 커밋된 모든 유효 데이터를 **크래시율 0%**로 복구합니다.
- **Zero-Noise Git Diff:** 0-indent, 닫는 괄호·쉼표 제거, 코드포인트 순 정렬, 해시 별칭(`$k9x2`), 배열 커서(`@orders[]`), Zig 스타일 `|` 멀티라인으로 불필요한 연쇄 Diff를 원천 차단합니다.
- **JSON 1:1 무손실 왕복 변환:** 순수 JSON 6타입(`null`, `boolean`, `number`, `string`, `array`, `object`), `~`(키 부재) vs. `null` 엄격 구분, 노르웨이 문제 원천 차단(`"NO"`, `"yes"`, `"0123"`, `"true"` 무손실 왕복).
- **Constrained Decoding 네이티브:** 들여쓰기에 의존하지 않는 순수 CFG로, `llama.cpp` · `xgrammar` · `Outlines`에 즉시 적용 가능한 35개 규칙 [`spec/taut.gbnf`](https://github.com/meowbutlerdev/taut/blob/main/spec/taut.gbnf)(2,525바이트) 제공.
- **선형 $O(N)$ 단일 패스 고속 파싱:** 역추적 없는 1바이트 LL(1) 줄·값 분기(무의존성 순수 TypeScript 기준 **72–87 MB/s**).

## 벤치마크

[`benchmarks/RESULTS.md`](https://github.com/meowbutlerdev/taut/blob/main/benchmarks/RESULTS.md) *(Node v26.13.1, darwin arm64, Apple M1)*에서 **총 12종 데이터셋**(합성 8종 + 실세계 오픈소스 픽스처 4종: `SchemaStore/schemastore` `dependabot-2.0.json`, `simdjson/simdjson` `twitter.json` 10건 슬라이스, `swagger-api/swagger-petstore` OpenAPI 3.0.4, `simdjson/simdjson-data` `github_events.json` 15건 슬라이스)을 실측한 결과입니다:

### 1. 토큰 & 바이트 효율성 (`o200k_base`)

| 포맷 | 합성 8종 소계 (`o200k_base`) | 실세계 4종 소계 (`o200k_base`) | 전체 12종 합계 (`o200k_base`) | 전체 12종 UTF-8 바이트 |
| :--- | ---: | ---: | ---: | ---: |
| **TAUT** | **4,210** | **30,715** | **34,925** | **120,605 B** |
| JSON (min) | 7,615 (**-44.7%**) | 32,202 (**-4.6%**) | 39,817 (**-12.3%**) | 140,729 B (**-14.3%**) |
| TOON | 6,980 (**-39.7%**) | 36,271 (**-15.3%**) | 43,251 (**-19.3%**) | 153,381 B (**-21.4%**) |
| YAML (`js-yaml`) | 9,705 (**-56.6%**) | 37,017 (**-17.0%**) | 46,722 (**-25.2%**) | 166,678 B (**-27.6%**) |
| XML (min, `fast-xml-parser`) | 11,316 (**-62.8%**) | 41,754 (**-26.4%**) | 53,070 (**-34.2%**) | 184,066 B (**-34.5%**) |
| JSON (pretty) | 11,668 (**-63.9%**) | 44,326 (**-30.7%**) | 55,994 (**-37.6%**) | 209,623 B (**-42.5%**) |

> **평탄 테이블(1·2·4) 합계 (`o200k_base`):** TAUT **2,721** vs. JSONL 6,313 (**-56.9%**) · CSV 4,184 (**-35.0%**) · TSV 4,081 (**-33.3%**)
> **다중 토크나이저 일관성 (전체 12종, JSON min / TOON 대비):** `cl100k_base` **-11.4% / -19.0%** · Meta Llama 3 128k BPE **-11.6% / -19.3%** · Mistral SentencePiece BPE **-10.6% / -15.5%**

### 2. 스트리밍 · Git Diff · 처리 속도 · 무손실성 요약

- **스트리밍 & 절단 복구:** **크래시율 0%**, 줄 경계 절단 감지 **PASS**(`@.`), 중간 구문 오류 감지 **PASS**(비교군 중 유일), 10,000행 스트림 중앙값 TTFR `2.7 µs` (4 KB 청크).
- **Zero-Noise Git Diff:** 중첩 설정 블록 1단계 이동 시 TAUT **`2L / 32c`** vs. JSON(pretty) `16L / 269c`, YAML `13L / 182c`, TOON `11L / 172c`, XML(pretty) `14L / 303c`.
- **파싱 성능 (동일 1,500행, 워밍업 중앙값):** **TAUT `0.66 ms` (`86.8 MB/s`)** — V8 C++ 네이티브 `JSON.parse()`(`0.43 ms`, `305.7 MB/s`)의 ~1.5배 이내이며 순수 JS/TS 파서 비교군 1위 (TOON `1.03 ms`, `smol-toml` `2.12 ms`, `js-yaml` `4.60 ms`, `fast-xml-parser` `9.43 ms`), `$hash` 사전 압축 워크로드 `0.62 ms` 파싱 / `0.75 ms` 직렬화, 200,000행(~10 MB)도 **`116.72 ms` (`72.2 MB/s`)**로 완벽한 $O(N)$ 선형 확장(스트리밍 힙 증가 `6.37 MB`, `--expose-gc`).
- **무손실성 매트릭스:** **9/9 전항목 PASS** (`null` vs. `~`, 노르웨이 문제, 예약어 문자열, `"0123"`, `-0`, 유니코드/이모지, 6단계 중첩, `__proto__` 안전성, 키 순서 정규화 결정론성) + 전체 12종 데이터셋 100% 무손실 왕복 검증 완료.
- **Constrained Decoding & 실전 LLM 검증 (축 6-B):** `spec/taut.gbnf`(35개 규칙, 2,525 B)가 오프라인 Earley CFG 검증(모호성 0, `verify:gbnf`)을 통과했습니다(`v1.0` 베이스는 원조 `llama.cpp` `b12977` `63.4 t/s` 검증 완료). 단일 경량 모델(`gemini-3.5-flash-lite`) 5회 반복 초기 실측(`bench:llm -- --trials=5`, 읽기 `n=60` / 쓰기 `n=20`)에서는 자유 생성 **구문 100.0% · 의미 일치 100.0% (20/20)**(TOON 의미 일치 `50.0%`)와 **쓰기 출력 토큰 -31.4%**(201 vs 293)를 기록했고, 읽기 입력 토큰은 **-46.7%** 절감(전체 정확도 `81.7% [70.1%, 89.4%]` vs. JSON min `91.7%` — 비-`$hash` 3종은 `44/45 = 97.8%`로 JSON min `88.9%` 상회, 오답 10건 전부가 `$hash` 밀집 테이블에서 발생하므로 경량 모델 읽기 정확도가 최우선이면 `stringify(data, { intern: false })`로 비활성화 가능)했습니다.

## 설치

### 패키지 매니저

```bash
# Node.js / TypeScript
npm install @taut-format/core
npm install -g @taut-format/cli

# Python
pip install taut-format

# Rust
cargo add taut-format
```

### 소스에서 빌드

```bash
git clone https://github.com/meowbutlerdev/taut.git
cd taut
pnpm install
pnpm build && pnpm test
```

## 빠른 시작

```bash
npx @taut-format/cli encode data.json -o data.taut
npx @taut-format/cli stats data.json
npx @taut-format/cli decode data.taut --pretty
```

## 사용법

### CLI

```bash
taut <command> [file] [options]
```

| 명령어 | 설명 | 예시 |
| :--- | :--- | :--- |
| `encode` | JSON(또는 `--from jsonl`)을 Canonical TAUT로 변환 | `taut encode data.json -o data.taut` |
| `decode` | TAUT를 무손실 JSON으로 복원 (`--pretty` 선택) | `taut decode data.taut --pretty` |
| `stats` | UTF-8 바이트 및 추정 토큰 비교 (`--tokenizer o200k`) | `taut stats data.json` |
| `format` | Canonical Form 정규화 (CI용 `--check` 지원) | `taut format data.taut --check` |
| `validate` | Spec v1.1 엄격 문법 검증 (CI용 `--quiet` 지원) | `taut validate data.taut --quiet` |
| `patch` | Layer 2 `%mode patch` 증분 패치를 기준 문서에 적용 | `taut patch base.taut delta.taut` |
| `recover` | 중간에 절단된 `.taut` 스트림에서 유효 레코드 복구 | `taut recover partial.taut` |
| `gbnf` | JSON Schema를 전용 TAUT GBNF로 컴파일 | `taut gbnf schema.json -o schema.gbnf` |

### 라이브러리 / API

#### TypeScript / JavaScript (`@taut-format/core`)

```ts
import {
  applyPatch,
  format,
  parse,
  parseCore,
  recover,
  stringify,
} from "@taut-format/core";

const taut = stringify({
  users: [
    { id: 1, name: "Alice", role: "admin" },
    { id: 2, name: "Bob" },
  ],
});

// 엄격한 Layer 1 Core (순수 JSON 1:1)
const data = parseCore(taut);

// 휴리스틱 없는 절단 복구 ("@." 없이 줄바꿈 직후 끊겨도 정확히 감지)
const recovered = recover("@users[id name]\n1 Alice\n2 Bob\n");

// Layer 2 네이티브 증분 패치
const patched = applyPatch(
  { users: [{ id: 1, name: "Alice", active: false }] },
  "%v 1\n%mode patch\n@users[id!:i active:b]\n1 true\n@.\n",
);
```

#### AI / LLM 어댑터 (`@taut-format/ai`)

```ts
import { createStructuredOutputSpec, decodeTautStream, toPromptContext } from "@taut-format/ai";

const ctx = toPromptContext(rows, { minBytes: 256, minSavingsPct: 10, formatHint: "inline" });
const spec = createStructuredOutputSpec(userListSchema);
const parsed = spec.parse(modelOutputText);
```

#### MCP 서버 (`@taut-format/mcp`)

Cursor, Claude Desktop, Cline 등의 `mcp.json`에 추가하면 무코드로 TAUT 압축·복구·패치·검증·Schema → GBNF 도구를 사용할 수 있습니다:

```json
{
  "mcpServers": {
    "taut": {
      "command": "npx",
      "args": ["-y", "@taut-format/mcp"]
    }
  }
}
```

[Glama](https://glama.ai/mcp/servers/meowbutlerdev/taut)에서 7개 MCP 도구 목록과 품질 점수를 확인하거나 브라우저에서 MCP Inspector로 바로 테스트할 수 있습니다.

#### Python (`taut-format`)

```python
import taut_format as taut

text = taut.stringify({"users": [{"id": 1, "name": "Alice"}, {"id": 2, "name": "Bob"}]})
data = taut.parse_core(text)
rec = taut.recover("@users[id name]\n1 Alice\n")
```

#### Rust (`packages/rust/`) & Go (`packages/go/`)

```rust
use taut_format::{from_json, parse_core, recover, ParseOptions, StringifyOptions};

let taut = from_json(r#"{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}"#, &StringifyOptions::default())?;
let data = parse_core(&taut)?;
let rec = recover("@users[id name]\n1 Alice\n", ParseOptions::default());
```

```go
text, _ := taut.FromJSON(`{"users":[{"id":1,"name":"Alice"},{"id":2,"name":"Bob"}]}`, nil)
data, _ := taut.ParseCore(text)
rec := taut.Recover("@users[id name]\n1 Alice\n", nil)
```

### 모노레포 개발

```bash
pnpm install
pnpm build && pnpm test                                      # 빌드 + 115개 Conformance 벡터 + CLI + GBNF + 3,000건 퍼징
pnpm --filter @taut-format/benchmarks bench                  # 오프라인 6대 축 벤치마크 재현 및 RESULTS.md 갱신
pnpm --filter @taut-format/benchmarks verify:gbnf            # spec/taut.gbnf 정적 + Earley CFG 동적 검증
pnpm --filter @taut-format/benchmarks bench:llm -- --dry-run # Opt-in LLM 읽기·쓰기 벤치마크
pnpm --filter @taut-format/playground dev                    # 3단 인터랙티브 웹 플레이그라운드 실행
```

## 저장소 구조

- `spec/` — 공식 EBNF(`grammar.ebnf`), 제약 디코딩(`taut.gbnf`), 엣지 케이스(`EDGE_CASES.md`), 언어 중립적 Conformance 스위트(`spec/conformance/`, 5개 카테고리 115개 벡터)
- `packages/core/` — 런타임 의존성 0개 `@taut-format/core` (Spec v1.1) 파서, Canonical 직렬화기, 스트리밍 복구 엔진, 증분 패치 병합기
- `packages/schema-gbnf/` — 런타임 의존성 0개 `@taut-format/schema-gbnf` JSON Schema → 전용 TAUT GBNF 컴파일러 (`llama.cpp`, `xgrammar`, `Outlines`)
- `packages/cli/` — 런타임 의존성 0개 `@taut-format/cli` (`taut` 바이너리: `encode`, `decode`, `format`, `validate`, `patch`, `recover`, `stats`, `gbnf`)
- `packages/mcp/` — 런타임 의존성 0개 `@taut-format/mcp` (`taut-mcp` stdio MCP 서버: 7개 도구, 2개 프롬프트, Savings Guard `compressToolResult` / `wrapMcpTool` 미들웨어)
- `packages/ai/` — 런타임 의존성 0개 `@taut-format/ai` 프레임워크 무관 AI/LLM 어댑터 (`toPromptContext`, `parseModelOutput`, `createStructuredOutputSpec`, `decodeTautStream`, `wrapToolExecute`)
- `packages/lsp/` — 런타임 의존성 0개 `@taut-format/lsp` (`taut-lsp` stdio LSP 3.17 서버: 진단, Canonical 포매팅, `$hash` Hover·정의 이동, 아웃라인, 자동 완성 — Zed·Neovim·Helix·Emacs·Sublime Text 지원)
- `packages/python/` — 런타임 의존성 0개 Python 3.10+ 패키지 `taut-format` (115개 Conformance 벡터, 스트리밍 파서, 1,700건 퍼징, PEP 561 타입 지원)
- `packages/swift/` — 런타임 의존성 0개 Swift 5.9+ SPM 패키지 `TautFormat` (115개 Conformance 벡터 + RFC 8259 JSON 브릿지·Dual-Read)
- `packages/rust/` — 런타임 의존성 0개 Rust 크레이트 `taut-format` (115개 Conformance 벡터, 스트리밍 파서, 1,500건 퍼징, RFC 8259 JSON 브릿지)
- `packages/go/` — 런타임 의존성 0개 Go 모듈 `taut-format` (115개 Conformance 벡터, 스트리밍 파서, 1,500건 퍼징, RFC 8259 JSON 브릿지)
- `apps/playground/` — 정적 웹 플레이그라운드(`JSON` · `TAUT Canonical` · `Interactive View` + `@.` 절단 복구 시뮬레이터 + `Schema → GBNF` 스튜디오)
- `editors/vscode/` — VS Code / Cursor / Windsurf 확장 (`taut-format-vscode`, [Open VSX](https://open-vsx.org/extension/meowbutlerdev/taut-format-vscode) 및 GitHub Releases `.vsix` 배포: v1.1 TextMate 문법, 실시간 진단, 저장 시 자동 정규화, Hover·정의 이동·아웃라인·자동 완성, `JSON ↔ TAUT` 변환, Interactive Preview)
- `editors/zed/` — Zed 에디터 확장 (`zed-taut`: `@taut-format/lsp` 연동 네이티브 `zed_extension_api` 확장, `.taut` 언어 설정, `tree-sitter-taut` 구문 강조·아웃라인 쿼리)
- `editors/tree-sitter-taut/` — 무충돌 Spec v1.1 Tree-sitter 문법 (`grammar.js`, 생성된 C 파서, 16건 코퍼스 테스트 스위트, 하이라이트·아웃라인·괄호 쿼리)
- `benchmarks/` — 4개 그룹 × 6대 축 재현형 벤치마크 스위트 및 `RESULTS.md`
- `docs/adr/` — 영문 설계 결정 기록(`ADR-0001`–`ADR-0012`)
- `docs/i18n/` — 다국어 README 번역본(`README.ko.md`)

### 뷰어 생태계 로드맵

- [x] **웹 플레이그라운드 Interactive View:** 표·계층 렌더링, 클릭 인라인 편집(Canonical 자동 동기화), `@.` 절단 복구 시뮬레이터
- [x] **IDE 확장 (VS Code / Cursor / Windsurf):** TextMate v1.1 문법, 실시간 진단, 저장 시 Canonical 자동 정규화, Hover·정의 이동·아웃라인·자동 완성, `JSON ↔ TAUT` 변환 및 사이드 패널 Interactive Preview (`editors/vscode/`, [Open VSX](https://open-vsx.org/extension/meowbutlerdev/taut-format-vscode))
- [x] **공용 LSP & Zed 확장:** Zero-Dep `@taut-format/lsp` (`taut-lsp`) + 네이티브 Zed 확장(`editors/zed/`) — Zed, Neovim, Helix, Emacs, Sublime Text 전 에디터 지원
- [ ] **OS 네이티브 프리뷰 (macOS Quick Look):** Finder에서 `.taut` 파일 즉시 읽기

## 라이선스

[MIT 라이선스](https://github.com/meowbutlerdev/taut/blob/main/LICENSE)로 배포됩니다.

기여 가이드, 행동 강령, 보안 정책은 [CONTRIBUTING.md](https://github.com/meowbutlerdev/taut/blob/main/CONTRIBUTING.md), [CODE_OF_CONDUCT.md](https://github.com/meowbutlerdev/taut/blob/main/CODE_OF_CONDUCT.md), [SECURITY.md](https://github.com/meowbutlerdev/taut/blob/main/SECURITY.md)를 참고해 주세요. 벤치마크용 제3자 오픈소스 픽스처의 저작권 고지 및 라이선스 전문은 [`benchmarks/fixtures/THIRD_PARTY_NOTICES.md`](https://github.com/meowbutlerdev/taut/blob/main/benchmarks/fixtures/THIRD_PARTY_NOTICES.md)에 있습니다.
