---
name: expression-lab-ops
description: Operate, test, and diagnose the local Expression Lab pipeline, source ingestion, evaluation, experiments, and Gold candidates without automatic publication.
---

# Expression Lab operations

1. Confirm the requested operation, dedicated external workspace, permission for any network activity, and whether data is synthetic or real.
2. Read docs/dashboard.md. Inspect source and artifact manifests; never display private text or secrets in logs or a public PR.
3. For collection, use the approved registry and pipeline.collect_cycle; never infer processing rights from RSS or a public URL.
4. Review extracted candidates and use pipeline.mining promote only after explicit human selection. Run existing cleaning against the resulting Bronze snapshot.
5. For language evaluation, use existing offline JSON handoff or explicitly authorized official ChatGPT direct inference. Never submit private text without consent. Local Ollama is optional.
6. For comparison, freeze labels before inspecting test predictions. Compare the same input hashes and report coverage, precision, recall, F1, and error cases. Use validation for threshold selection.
7. Human review is mandatory. Preserve original data; do not manufacture approvals or rights declarations.
8. Generate Gold locally only from verified approvals and an explicitly selected current base. Review the diff before any separately authorized publication.
9. If a job fails, inspect sanitized events and reproduce with a synthetic fixture. Change code in a separate branch, run both suites, and report findings. Do not silently retry paid/quota-consuming operations.
10. Report artifacts, tests, unresolved problems, and any manual action required. Do not claim live integration from mocks.
