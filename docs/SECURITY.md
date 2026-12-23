# Security

The full picture of each mechanism is where it is documented: [ACCOUNTS.md](ACCOUNTS.md), [ENVIRONMENT.md](ENVIRONMENT.md), [ROUTES.md](ROUTES.md), [UPDATES.md](UPDATES.md) and [DEPLOY.md](DEPLOY.md).

## Defaults of the server program

| Point | Default |
|---|---|
| Listening address | loopback |
| Reading | open on loopback; on another address the server does not start without a read token, a required login or an explicit choice |
| Messages over HTTP | refused without an ingest token |
| Administration | closed without an administrator token or account |
| Login for reading, second factor, updates, restart | off |
| MQTT, simulation | off |

An installation made with `deploy/install.sh` turns the login for reading on and puts HTTPS in front.

## Limits

* Each address is limited to 300 requests a minute (`NEXUSWAVE_RATE_LIMIT_PER_MINUTE`, `0` switches it off), apart from the limit of wrong tokens, passwords and codes. Clients behind one proxy that the server does not trust share that count.
* The server speaks plain HTTP. Reach it over a network only through HTTPS.
* It signs in to the MQTT broker with a user and password and can use TLS ([ENVIRONMENT.md](ENVIRONMENT.md)), but it cannot tell who published a message: whoever can publish to the broker can publish a chain status. Give the broker users and access lists ([DEPLOY.md](DEPLOY.md)).
* Messages of nodes carry no identity of their own: whoever has the ingest token can speak for any node.
* The key that encrypts the second factor secrets is in the data folder, next to them.
* It has not been run on a real machine and has had no outside review.

To report a problem see `SECURITY.md` at the top of the repository.
