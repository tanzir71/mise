# Prompt 3 — Integrated review after feature development and hardening

Use this prompt during the testing stage in `handover/docs/06-release-process.md`. Review the complete product against all applicable phase specs and the feature queue in `handover/docs/03-roadmap.md`. Keep workflows and publication stopped.

- **Specs:** check every acceptance criterion in the phase file. Mark each one pass or fail, with evidence (test name, screenshot, URL).
- **Design:** at 360, 390, 768, 1024 and 1440 px, check that:
  - cards in a row are equal height and nothing overflows
  - arrows aren't stretched and shadows are soft
  - status colour appears only as a line or a word
  - Bangla and ৳ render correctly
- **Data:** check that totals equal the sums of their records, undo works, and offline behaviour holds (Phases 1–2).
- **Security:** no secrets in the client; public tokens only reveal their own record; customer content is never treated as instructions.
- **Performance:** landing Lighthouse targets; app first load under 200 KB gzipped for the shell.

Record failures and unavailable checks under the affected milestones. Fix failures, rerun affected checks and link the evidence. Leave outstanding acceptance criteria open.
