# Contributing to TAUT

First off, thank you for considering contributing to **TAUT (Token-Aligned Unified Text)**! Contributions of all kinds help make this project better for everyone.

Following these guidelines helps communicate that you respect the time of the maintainers managing this project. In return, we will reciprocate that respect when reviewing your issues, discussing ideas, and helping finalize your pull requests.

> **Before making a major change**—especially anything affecting TAUT's syntax, canonical form, or data model—please open an issue or start a discussion first to align on the scope and approach. This saves you time and ensures your work fits the project's direction.

## Code of Conduct

This project and everyone participating in it are governed by our [Code of Conduct](https://github.com/meowbutlerdev/taut/blob/main/CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to `meowbutlerdev@gmail.com`.

## Ways to Contribute

We welcome many forms of contribution—not just code:

- Reporting bugs and triaging existing issues
- Improving documentation, examples, or translations (`docs/i18n/`)
- Suggesting enhancements, specification proposals, and benchmark observations
- Submitting code fixes, conformance vectors, and language implementations

### What Doesn't Belong in the Issue Tracker

Please do **not** use GitHub Issues for general support, Q&A, early syntax brainstorming, or inference-engine integration tips. Instead, use [GitHub Discussions](https://github.com/meowbutlerdev/taut/discussions).

## Security Vulnerabilities

**Please do not report security vulnerabilities through public GitHub Issues or Pull Requests.**

If you discover a security issue, follow the private reporting instructions in our [Security Policy](https://github.com/meowbutlerdev/taut/blob/main/SECURITY.md).

## Reporting a Bug

Before creating a bug report, please search existing issues to avoid duplicates. When filing a new report, use our **Bug Report** issue form and include:

1. **Version:** Which version and package(s) of TAUT are you using?
2. **Environment:** Operating system, runtime version (Node.js, Python, Rust, Go, Swift, or editor), and relevant setup details.
3. **Steps to reproduce:** Minimal, clear steps and `.taut` or JSON input to trigger the issue.
4. **Expected behavior:** What you expected to happen.
5. **Actual behavior:** What actually happened (include error messages, logs, or screenshots).

## Suggesting an Enhancement

> **Project Philosophy:** Keep the core lightweight, zero-dependency, and specification-first. All syntax and implementation changes must preserve TAUT's six engineering invariants:
> 1. **Spec-First:** Update the relevant ADR (`docs/adr/`), formal grammar (`spec/grammar.ebnf` and `spec/taut.gbnf`), edge cases (`spec/EDGE_CASES.md`), and conformance vectors (`spec/conformance/`) before changing implementation behavior.
> 2. **1-Byte LL(1) & Zero Backtracking:** Lexing and parsing must operate in $O(N)$ linear time with 1-byte lookahead dispatch and zero backtracking regular expressions (ReDoS prevention).
> 3. **Pure Indentation-Free CFG:** Syntax must remain expressible in GBNF, `xgrammar`, and `Outlines` without indentation sensitivity.
> 4. **Lossless JSON 1:1 Round-Trip:** `parseCore(stringify(value))` must deep-equal `value` across all valid JSON values (`-0` normalized to `0`).
> 5. **Zero Runtime Dependencies (`@taut-format/core`):** `packages/core` must remain pure strict TypeScript with zero external runtime dependencies and no DOM/Node-only APIs.
> 6. **Streaming & Truncation Recovery:** Partial or truncated streams must recover all completed prior records cleanly without crashing.

When proposing a new feature or specification change, review existing ADRs in `docs/adr/` and open an issue using our **Feature Request** form (or the **Spec Proposal** template for grammar or data-model changes) describing:

- **The problem or use case:** Why is this change needed?
- **Proposed solution:** How should it work from a user's perspective, including 1-byte LL(1) dispatch analysis, GBNF compatibility impact, and JSON 1:1 round-trip / 1-line Git diff examples for spec proposals?
- **Alternatives considered:** Any workarounds or other approaches you explored.

## Your First Contribution

Unsure where to start? Look for issues labeled:

- `good first issue` — Self-contained tasks suited for newcomers.
- `help wanted` — Issues that need extra attention and community help.

### Small & Obvious Fixes

For minor changes that do not alter functionality—such as fixing typos, grammar, broken links, formatting, or comments—you do not need to open an issue first. Feel free to submit a Pull Request directly against `main`.

## Pull Request Process

### Branching Model

This repository uses a **single-branch (`main`) workflow**:

- `main` is both the latest integration branch and the release branch—it must remain releasable at all times.
- **`main` is protected:** direct pushes and force pushes are disabled. Every change—including maintainer changes—must be made on a separate short-lived branch cut from `main` and merged via a Pull Request.
- Task branch naming (lowercase `kebab-case`): `spec/<name>`, `feat/<name>`, `fix/<name>`, `test/<name>`, `bench/<name>`, `docs/<name>`, `refactor/<name>`, or `chore/<name>`.

### Step-by-Step Workflow

1. **Fork & Clone** the repository, sync with the latest `main`, and create a dedicated branch off `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feat/short-description
   ```
2. **Set up & Make your changes** following the project's coding style and spec-first workflow:
   ```bash
   pnpm install
   ```
3. **Write & Run tests** to ensure typecheck, build, unit tests, 115 conformance vectors, GBNF verification, and fuzz tests pass:
   ```bash
   pnpm typecheck && pnpm build && pnpm test
   ```
4. **Update documentation** ([README.md](https://github.com/meowbutlerdev/taut/blob/main/README.md), `docs/i18n/`, `skills/taut-format/SKILL.md`, ADRs, or spec files) if your change affects syntax, public APIs, CLI flags, or configuration. Do **not** manually edit version numbers or `CHANGELOG.md`—they are managed automatically by Release Please.
5. **Submit a Pull Request** targeting `main` using the PR template, with a Conventional Commit title, a summary of what changed and why, and a link to any related issue (e.g., `Closes #123`).

### PR Checklist

Before requesting a review, please confirm that:

- [ ] Your branch was created from an up-to-date `main` and targets `main`.
- [ ] Your PR focuses on a single, well-scoped change.
- [ ] Your PR title / commits follow [Conventional Commits](https://www.conventionalcommits.org/).
- [ ] No unnecessary build artifacts, debug logs, or unused dependencies are left behind.
- [ ] Relevant ADRs (`docs/adr/`), `spec/grammar.ebnf`, `spec/taut.gbnf`, and conformance vectors are updated if syntax or semantics changed.
- [ ] All typecheck, build, unit, conformance, and fuzz tests pass locally (`pnpm typecheck && pnpm build && pnpm test`).
- [ ] Relevant documentation has been updated (leave `CHANGELOG.md` and version numbers to Release Please).

### Code Review & Merge Policy

- The maintainer typically reviews new Pull Requests within **5 business days**.
- Because `main` is protected, every PR must pass all required CI status checks (`verify`) and maintainer review before merging (`Required approvals: 0` for the solo-maintainer workflow).
- PRs are merged into `main` via **Squash and merge**—ensure the PR title follows Conventional Commits so Release Please generates accurate release notes and SemVer bumps.
- If feedback is requested and there is no response for **14 days**, we may close the PR as stale (you are always welcome to reopen it when ready).
- Versioning follows [SemVer](https://semver.org/) and both version numbers and `CHANGELOG.md` are managed automatically by **Release Please** on `main`—do not edit them manually in your PR.

## Commits & Releases

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) in English (`feat:`, `spec:`, `fix:`, `perf:`, `deprecated:`, `removed:`, `security:`, `docs:`, `refactor:`, `test:`, `bench:`, `chore:`, `ci:`, `build:`). Keep the subject line under 72 characters, start with a lowercase imperative verb, omit a trailing period, and mark breaking changes with `!` or a `BREAKING CHANGE:` footer (e.g., `feat(core): implement 1-byte LL(1) scanner`, `fix(core): preserve absent sigil distinction from null`).
- Package versions (across all 18 Lockstep manifests/constants) and `CHANGELOG.md` are automatically managed by **Release Please**—do not edit them manually.

## Conventions

- **Code Style:** Follow strict TypeScript (`strict: true`) across packages and run `pnpm typecheck` before committing.
- **Documentation Language:** English is the canonical language for specifications (`spec/`), ADRs (`docs/adr/`), code comments, issues, PRs, and commit messages. Localized READMEs live under `docs/i18n/`.
- **Legal:** By submitting a contribution, you agree that your work will be licensed under the project's [MIT License](https://github.com/meowbutlerdev/taut/blob/main/LICENSE).

## Community

Have questions, token-efficiency ideas, or want to share implementations in other languages? Join us in [GitHub Discussions](https://github.com/meowbutlerdev/taut/discussions).
