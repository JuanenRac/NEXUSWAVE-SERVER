# Changelog

## [Unreleased]

- The envelope check (`parseEnvelope`) now follows the envelope schema of the contract: a message with a key the schema does not list (`additionalProperties: false`) is refused, and the optional `destination` (node id), `correlation_id` (text), `expires_ms` (whole number, zero or more) and `result` (`ack`, `nack`, `done` or `failed`) are accepted when valid and refused when they have a wrong type or value. A message that follows the contract is unaffected. Still open, because they change the contract copy owned by NEXUSWAVE-API: declaring the 413 (body over 64 KiB) and the 400 for a body that is not JSON in the OpenAPI file, and giving them a typed error code.

- Limit tests (`tests/limits.test.ts`), deterministic and on loopback only: every read route answers 200 with JSON and the contract declares nothing else for it; an unknown path or a method a route does not have is 404; each error of the message route carries its typed code (`ingest_disabled`, `unauthorized`, `rejected`); a body over 64 KiB is 413 and one that is not JSON is 400, and neither registers a node; the registry limit (256 nodes) and the 30 s online boundary; each channel and the bounds of every envelope field (source of 63 and 64 characters, negative and fractional timestamps, wrong schema version, payload that is not an object); the bounds of every setting (port, token length, stale time, loopback host); the contract copy folder holds exactly the files its record lists. Known gaps, not changed here: the 413 and the 400 for a body that is not JSON are not declared in the OpenAPI contract and carry no typed code, and the envelope check ignores `additionalProperties: false` and the optional fields (`destination`, `correlation_id`, `expires_ms`, `result`) of the envelope schema.
- READMEs regenerated from the shared source: the description now also mentions the audio chain status that the server answers and reads from the nodes.
- `GET /api/v1/chain` is fed by what the nodes publish over MQTT when `NEXUSWAVE_SIMULATE_CHAIN` is not `1` and `NEXUSWAVE_MQTT_URL` is set (`ChainFeed` in `src/chain.ts`): the server subscribes to `nexuswave/+/chain` with QoS 1, keeps the last valid status of each node (payload checked against `ChainNode` of the contract, `node_id` equal to the one of the topic, an older status does not replace a newer one, an empty retained payload removes the node, at most 256 nodes) and leaves out a node older than `NEXUSWAVE_CHAIN_STALE_MS` (10000 by default). The answer has the same contract as the simulation and is never marked as simulated. Tried only with doubles of the MQTT client (`tests/chain_feed.test.ts`); no broker and no node was used.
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
