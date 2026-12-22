# Environment

See `.env.example`. The server listens on loopback unless told otherwise, and then needs `NEXUSWAVE_ALLOW_OPEN_READ=1` because reading has no login yet.

## Failed attempts

The message route counts the failed tokens of each client address. At `NEXUSWAVE_AUTH_MAX_FAILURES` (10) within `NEXUSWAVE_AUTH_WINDOW_MS` (60000) that address gets `429` until the window ends, with a right token too; `0` switches the limit off. Clients behind one proxy or one address translator share the count. The count is kept in memory.
