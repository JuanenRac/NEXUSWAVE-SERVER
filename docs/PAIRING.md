# Pairing by QR and discovery on the network

Two switches, both **off from the factory**. An administrator changes them in Studio (or with `PUT /api/v1/pairing-settings`); the choice is kept in the data folder. `NEXUSWAVE_PAIRING=1` and `NEXUSWAVE_DISCOVERY=1` set what is in place until somebody chooses. Neither gives anybody access: signing in (or the read token) is still needed, and nothing here touches the transmitter.

## Pairing by QR

1. An administrator switches pairing on and asks Studio for a code: `POST /api/v1/pairing/code`, with the `origin` (`https://host:port`) the phones are to use.
2. Studio shows the QR. Its text, keys in alphabetical order:

```
nexuswave-pair:{"cert":"<64 hex or empty>","code":"<base64url>","origin":"https://host:port","v":1}
```

3. The app scans it and reads `GET /api/v1/pairing/{code}` over HTTPS, pinned to `cert` when it has one. The answer is `{"origin":..., "cert_fingerprint":...}` and must agree with the QR.
4. The app saves the address and the fingerprint. The person signs in as always.

A code works once and lives five minutes; at most 20 live at once; switching pairing off forgets them. A used, ended or wrong code and the switch off answer the same `404`. No password or token is in the QR or in the answer.

`cert` is the SHA-256 of the certificate of the HTTPS port. The server reads it from `NEXUSWAVE_CERT_FILE`, or from the copy the service manager hands over (the unit of an installation does). Without it the field is empty and the app connects only if the phone already trusts the certificate.

## Discovery

While the switch is on the server listens on UDP `NEXUSWAVE_DISCOVERY_PORT` (18545). An app broadcasts

```
{"service":"nexuswave","v":1,"discover":"<16 to 32 lower-case hex digits>"}
```

and the server answers to the sender

```
{"service":"nexuswave","v":1,"reply":"<the same digits>","name":"<machine name>","port":18543,"version":"X.Y.Z","cert":"<64 hex or empty>"}
```

The address of the server is the one the answer comes from. Only private, link-local and loopback addresses are answered, at most 20 answers a second. An answer on a network proves nothing about who sent it: the app shows the fingerprint and the person compares it with the one Studio shows before using it. Networks that block broadcast between their clients will not find the server; the address can always be typed.
