---
name: Spec Proposal
about: Propose a change to the TAUT grammar, canonical form, or data model
title: "[Spec]: "
labels: spec
---

## Summary

<!-- Describe the proposed specification change and the problem it solves. -->

## Invariant Impact Analysis

- **1-Byte LL(1) & Zero Backtracking:** Does this preserve disjoint 1-byte first-character dispatch?
- **Constrained Decoding (GBNF):** How does this affect `spec/taut.gbnf`?
- **JSON 1:1 Round-Trip:** Are all JSON values still 100% lossless?
- **1-Line Git Diff & Token Efficiency:** How does this affect canonical output and token counts?

## Example (Before vs. After)

```text
Show concrete TAUT and equivalent JSON examples here
```
