# Changelog

## [Unreleased]

- `GET /api/v1/chain` gives the status of the audio chain of each node (level, clock drift, RTP received, lost and reordered counters, peak limiter enabled and active, RDS PI and PS) as described in the contract. Without a source it answers with no nodes; with `NEXUSWAVE_SIMULATE_CHAIN=1` it answers with two simulated nodes whose values are a pure function of time and are marked `simulated`. The tests check every answer against the schemas of the contract copy. Nothing here was measured on real equipment.
- Route contract tests (`tests/routes.test.ts`): the routes the express app really registers must equal the table in `docs/ROUTES.md` and, when NEXUSWAVE-API is next to the repository, the paths and methods of its OpenAPI file; the statuses the message route answers (202, 400, 401, 503) must all be declared there. A route added, removed or renamed without updating the documentation or the contract fails the test.
- The OpenAPI contract is kept in `docs/contract/` with a digest in `SOURCE.json`, so the contract tests always run, also in CI, and no longer depend on NEXUSWAVE-API being next to the repository. `tools/sync_contracts.py` copies it from NEXUSWAVE-API (`--check` compares with it, `--verify` compares the copy with its recorded digest); a test fails when the copy was edited by hand.
- The project manifest states its level of evidence (`evidence`: `none`, nothing has been shown to work on a bench or in use) and whether the repository depends on hardware (`hardware_bound`: `false`).

### Changed

- The banner has the same composition as in the sister ecosystem: the emblem on the left, the name, the group and the technologies.
- The name and e-mail of the author are now in the file headers and in an author section of the README in the eight languages.
- The shared validator requires `evidence` and `hardware_bound` in the project manifest.
- The workflows use the newer pinned versions of the actions they call.

## [0.0.1]

- Repository skeleton: manifest, documentation in eight languages, shared checks and CI.
- API server: state, coordination of nodes and clients: first minimal structure with its tests.
