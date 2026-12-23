# Tests

```bash
npm ci
npm run typecheck
npm test
npm run build
```

The tests use loopback servers, temporary folders, doubles of the MQTT client and throwaway keys. They compare the routes and the answers with the contract copy in `docs/contract/`. `tests/conformance.test.ts` starts the server on loopback with accounts, a simulated update machine and a recorded publisher in place of the broker, and calls every operation of the contract as nobody, with each token and with an account of each role. No broker, real machine or arm64 hardware is involved. NEXUSWAVE-TEST checks a built server from outside.
