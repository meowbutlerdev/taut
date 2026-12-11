# Security Policy

## Scope

Security issues relevant to **TAUT** include, but are not limited to:

- **Parser Denial of Service (ReDoS, Infinite Loops, Unbounded Memory Growth, or Stack Overflow)** triggered by crafted `.taut` documents or streaming chunks.
- **Prototype Pollution** during object or tabular row reconstruction (e.g., crafted `__proto__`, `constructor`, or `prototype` keys).
- **Cross-Site Scripting (XSS)** or unsafe client-side handling in `@taut-format/playground`.

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use **GitHub Private Vulnerability Reporting** under the repository's **Security** tab. Include:

1. A clear description of the vulnerability and its potential impact.
2. Minimal reproduction `.taut` or JSON input and steps.
3. Affected package(s) and version(s).

We will acknowledge receipt and coordinate a fix before public disclosure.
