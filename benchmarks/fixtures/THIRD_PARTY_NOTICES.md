# Third-Party Notices (`benchmarks/fixtures/`)

The JSON fixtures in this directory are redistributed from open-source projects solely for reproducible, offline benchmarking of TAUT. They are not bundled into `@taut-format/core` or `@taut-format/playground`.

## 1. `schemastore-dependabot.json`

- **Source:** [`SchemaStore/schemastore`](https://github.com/SchemaStore/schemastore) — `src/schemas/json/dependabot-2.0.json`
- **License:** Apache License 2.0
- **Copyright:** Copyright SchemaStore Contributors
- **Modifications:** None (unmodified copy)

## 2. `simdjson-twitter-10.json`

- **Source:** [`simdjson/simdjson-data`](https://github.com/simdjson/simdjson-data) — `jsonexamples/twitter.json`
- **License:** Dual-licensed under Apache License 2.0 or MIT License (redistributed here under the MIT License; Apache-2.0 text also included below)
- **Copyright:** Copyright (c) simdjson authors (Daniel Lemire, Geoff Langdale, John Keiser, et al.)
- **Modifications:** Extracted a deterministic subset containing the first 10 entries of `statuses` and the original `search_metadata` object to keep repository fixture size compact.

## 3. `openapi-petstore3.json`

- **Source:** [`swagger-api/swagger-petstore`](https://github.com/swagger-api/swagger-petstore) — Swagger Petstore OpenAPI 3.0.4 JSON (`https://petstore3.swagger.io/api/v3/openapi.json`, v1.0.27)
- **License:** Apache License 2.0
- **Copyright:** Copyright Swagger / SmartBear Software Contributors
- **Modifications:** None (unmodified copy)

## 4. `simdjson-github-events-15.json`

- **Source:** [`simdjson/simdjson-data`](https://github.com/simdjson/simdjson-data) — `jsonexamples/github_events.json`
- **License:** Dual-licensed under Apache License 2.0 or MIT License (redistributed here under the MIT License; Apache-2.0 text also included below)
- **Copyright:** Copyright (c) simdjson authors (Daniel Lemire, Geoff Langdale, John Keiser, et al.)
- **Modifications:** Extracted a deterministic subset containing the first 15 event entries from the root array to keep repository fixture size compact.

---

## Apache License, Version 2.0

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices are normally displayed. The
          contents of the NOTICE file are for informational purposes only
          and do not modify the License. You may add Your own copyright
          notice to Your own Derivative Works and may provide additional
          terms and conditions for use, or additional licensing details,
          for Your own Derivative Works, provided Your use, reproduction,
          and distribution of the Work otherwise complies with the
          conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, or service names of the Licensor, except as required
      for reasonable and customary purposes in describing the origin of the
      Work and reproducing the copyright notice in Section 4(c).

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contribution) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your use of the Work.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law or agreed to in writing, shall
      any Contributor be liable to You for any third-party rights or
      claim, damages or other liability, whether in an action of contract,
      tort or otherwise, arising from, out of or in connection with the
      Work or the use or rights in the Work.

   9. Accepting Warranty or Additional Liability. While accepting
      redistribution of the Work or Derivative Works thereof, You may
      choose to offer, and charge a fee for, acceptance of support,
      warranty, indemnity, or other liability obligations and/or rights
      consistent with this License. However, in accepting such obligations,
      You may act only on Your own behalf and on Your own responsibility,
      and not on behalf of any other Contributor, and only if You agree
      to indemnify, defend, and hold each Contributor and Your own
      liability, for any third-party rights or claims arising from,
      out of or in connection with the Work or the use or rights in the Work.

   END OF TERMS AND CONDITIONS
```

## MIT License (simdjson)

```text
MIT License

Copyright (c) simdjson authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
