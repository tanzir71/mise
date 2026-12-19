# Prompt 2 — Continue feature development

Continue building Mise. Read `AGENTS.md` and the current delivery plan in `handover/docs/03-roadmap.md`.

1. Take the next missing user action from the feature queue. Read the relevant phase’s Build requirements, current code, latest delivery notes and supplied design exports. Skip work already implemented even when the acceptance box is open.
2. Implement the complete user path. Keep unfinished UI behind default-off flags. Preserve offline operation, permissions, accurate money records, manual fallback and the shared HandOff pattern. Leave all service connections and phone numbers for each installation to configure.
3. Record what is implemented, what remains and the deferred checks in the roadmap. Update documentation and the changelog. Commit and push directly to `main` with credential guards enabled. No PR, sign-off, workflows, deployment or release.
4. Continue through the feature queue. Defer hardening, test writing, test runs, verification builds, lint, type checks and visual QA until all applicable features are implemented. If a feature is blocked, record the missing dependency, continue independent work and return to it before hardening.
5. Once the feature queue is complete, follow `handover/docs/06-release-process.md` for hardening and then integrated testing. Keep publication stopped.

Report the features implemented, anything still missing, the next user action to build and the commit on `main`. Distinguish source changes from verified or published work.
