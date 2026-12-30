<!--
  PR title should follow Conventional Commits (e.g., `feat(core): add --json flag`, `fix(core): handle empty table`).
  Target branch must be `main`.
-->

## Summary

<!-- Briefly explain what this PR changes and why. -->

## Related Issues

<!-- Link related issues, e.g., `Closes #123` or `Refs #456`. Remove if not applicable. -->

- Closes #

## Type of Change

- [ ] Specification (`spec:` — TAUT grammar, ADR, or conformance vector update)
- [ ] Bug fix (`fix:`)
- [ ] New feature (`feat:`)
- [ ] Performance improvement (`perf:`)
- [ ] Tests / Benchmarks (`test:` / `bench:`)
- [ ] Refactoring / Maintenance (`refactor:` / `chore:`)
- [ ] Documentation (`docs:`)
- [ ] Breaking change (add `!` to PR title or include `BREAKING CHANGE:` footer)

## Breaking Changes & Migration Notes

<!-- If this introduces a breaking change, describe the impact and how users should migrate. Otherwise leave blank or remove. -->

## How Has This Been Tested?

<!-- Describe the tests you ran and how reviewers can verify your changes. -->

- [ ] Unit / Conformance / Fuzz tests (`pnpm test` and affected polyglot suites)
- [ ] Typecheck & Build (`pnpm typecheck && pnpm build`)
- [ ] Manual verification (describe steps below)

## Checklist

- [ ] Branch is cut from up-to-date `main` and targets `main`.
- [ ] PR is focused on a single, well-scoped change and follows Conventional Commits.
- [ ] Preserves 1-byte LL(1), pure CFG, and JSON 1:1 lossless round-trip invariants.
- [ ] Updated `spec/` and `docs/adr/` if syntax or semantics changed.
- [ ] All tests, typechecks, and build checks pass locally.
- [ ] Public docs ([README.md](https://github.com/meowbutlerdev/taut/blob/main/README.md), all localized `docs/i18n/README.*.md` if present, and `skills/taut-format/SKILL.md` as applicable) are kept in sync if public behavior changed.
- [ ] I did **not** manually edit version numbers or `CHANGELOG.md` (handled by Release Please).
