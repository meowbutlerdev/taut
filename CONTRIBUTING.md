# Contributing to TAUT

Thank you for your interest in contributing to **TAUT (Token-Aligned Unified Text)**! This document outlines our branching model, commit conventions, specification-first workflow, architecture invariants, and pull request checklist.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

## 1. Branching Strategy & Merge Flow

- `main`: Release-only branch containing stable, tagged releases. Do not commit directly to `main` or open PRs directly against `main`.
- `dev`: Default integration branch. Do not work directly on `dev` — always branch off `dev` for every change.
- Task branches (created from `dev`, lowercase `kebab-case`):
  - `spec/<name>` — Grammar, ADR, or conformance vector updates
  - `feat/<name>` — New features or package implementations
  - `fix/<name>` — Bug fixes
  - `test/<name>` — Test suite or fuzzing improvements
  - `bench/<name>` — Token or throughput benchmark additions
  - `docs/<name>` — Documentation and translations
  - `refactor/<name>` — Code refactoring without behavior changes
  - `chore/<name>` — Tooling, dependencies, and repository maintenance

### Merge Direction & Strategy

- **Task branch → `dev`:** All work branches merge exclusively into `dev` via pull request (**Squash and Merge** by default to keep `dev` history clean; regular merge is reserved for multi-commit PRs where each commit is an independent logical unit). Delete the task branch after merging.
- **`dev` → `main`:** Reserved strictly for releases. Before merging `dev` into `main`, update `CHANGELOG.md`, verify all CI checks (`typecheck`, `test`, `conformance`), merge into `main`, and publish an annotated SemVer tag (e.g., `v1.0.0`).

## 2. Commit Message Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/) in **English**:

```text
<type>(<optional-scope>): <short imperative summary>
```

**Allowed types:** `spec`, `feat`, `fix`, `test`, `bench`, `docs`, `refactor`, `chore`, `perf`

**Formatting Rules:**

- Keep the subject line under **72 characters**, start with a lowercase imperative verb, and omit a trailing period.
- Mark breaking changes with `!` after `<type>(<scope>)` (e.g., `spec(grammar)!: ...`) or include a `BREAKING CHANGE: <description>` footer.
- Keep each commit focused on a single logical change and stage specific files rather than blanket-staging unrelated changes.

**Examples:**

```text
spec(grammar): allow optional leading horizontal whitespace in parser
feat(core): implement 1-byte LL(1) scanner and tabular array parser
fix(core): preserve absent sigil distinction from null in sparse tables
test(core): add JSON lossless round-trip fuzzing suite
bench(tokens): compare o200k_base counts against JSON, YAML, and TOON
docs(i18n): update Korean README translation
```

## 3. Language & Documentation Policy

- **Canonical Single Source of Truth:** English is the sole canonical language for specifications (`spec/`), ADRs (`docs/adr/`), code comments, issues, PRs, and commit messages to prevent cross-language drift and PR overhead.
- **Localized READMEs:** Translations of `README.md` live in `docs/i18n/` (e.g., `docs/i18n/README.ko.md`) with a top-of-file middot-separated language switcher where the current language is bold (e.g., `**English** · [한국어](./docs/i18n/README.ko.md)`).

## 4. Issues vs. Discussions

Use the right channel so everyone can find answers easily:

- **GitHub Discussions:** General Q&A, early syntax or token-efficiency brainstorming, tokenizer benchmark observations, inference-engine integration tips (`llama.cpp`, `xgrammar`, `Outlines`), and sharing community implementations in other languages (Rust, Python, Go, etc.).
- **GitHub Issues:** Reproducible bugs ([Bug Report](.github/ISSUE_TEMPLATE/bug_report.md)) and concrete, structured specification proposals ([Spec Proposal](.github/ISSUE_TEMPLATE/spec_proposal.md)).

## 5. Specification-First & Core Invariants

All syntax and implementation changes must preserve TAUT's six engineering invariants:

1. **Spec-First:** Update the relevant ADR (`docs/adr/`), formal grammar (`spec/grammar.ebnf` and `spec/taut.gbnf`), edge-case specification (`spec/EDGE_CASES.md`), and conformance vectors (`spec/conformance/`) before changing implementation behavior.
2. **1-Byte LL(1) & Zero Backtracking:** Lexing and parsing must operate in $O(N)$ linear time with 1-byte lookahead dispatch and zero backtracking regular expressions (ReDoS prevention).
3. **Pure Indentation-Free CFG:** Syntax must remain expressible in GBNF/xgrammar/Outlines without indentation sensitivity.
4. **Lossless JSON 1:1 Round-Trip:** `parseCore(stringify(value))` must deep-equal `value` across all valid JSON values (`-0` normalized to `0`).
5. **Zero Runtime Dependencies (`@taut-format/core`):** `packages/core` must remain pure strict TypeScript (`strict: true`) with zero external runtime dependencies and no DOM/Node-only APIs.
6. **Streaming & Truncation Recovery:** Partial/truncated streams must recover all completed prior records cleanly without crashing.

## 6. Specification Proposals

Before submitting a PR that alters TAUT's syntax, canonical form, or data model:

1. Review existing ADRs in `docs/adr/`.
2. Share early ideas in **GitHub Discussions** or open a [Spec Proposal](.github/ISSUE_TEMPLATE/spec_proposal.md) issue with:
   - 1-byte LL(1) dispatch analysis,
   - GBNF compatibility impact,
   - JSON 1:1 round-trip and 1-line Git diff examples.

## 7. Pull Request Checklist

- [ ] Targets the `dev` branch.
- [ ] Follows Conventional Commits and stays focused on a single logical change.
- [ ] Updates ADRs (`docs/adr/`), `spec/grammar.ebnf`, `spec/taut.gbnf`, and conformance vectors if syntax or semantics changed.
- [ ] Passes all typecheck, unit, conformance, and round-trip fuzz tests (`pnpm typecheck && pnpm build && pnpm test`).
