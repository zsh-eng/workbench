# Reviewing Workbench changes

Review the diff against the requested behavior. Cite the file and line,
the trigger and its consequence. Separate pre-existing issues from regressions.

## Important

- A change can lose or corrupt notes, highlights, reading progress, cards or
  review history.
- Clients and servers disagree on a payload, or existing storage cannot
  migrate safely.
- A refactor changes deployment targets, exposes secrets or private data,
  or writes to production. For auth, migrations, sync, Worker configuration
  and deployment scripts, state the production effect.
- A behavior claim lacks a check that exercises the changed mechanism.
  Look for browser or device evidence for interactions and traces for speed.

Check package boundaries and [dependency ownership](docs/DEPENDENCIES.md).
Use the [architecture](docs/ARCHITECTURE.md) to check data and cache invariants.
Check that the tests can detect the failure they cover.

Keep style suggestions secondary. Skip diagnostics already covered by the
automated checks. On re-review, verify the fixes and inspect new changes.
