# Data, accounts, audit and backup

## Data folder

`NEXUSWAVE_DATA_DIR` names the folder where the server keeps its data; without it, the `STATE_DIRECTORY` that systemd sets for a unit with `StateDirectory=`; without both, nothing is kept, there are no accounts and the audit log holds only the last 500 entries in memory. In a container, mount a volume there.

| File | Content |
|---|---|
| `nodes.json` | the nodes seen, written every `NEXUSWAVE_SAVE_INTERVAL_MS` and at a normal stop |
| `users.json` | name, role, scrypt hash of the password and the encrypted secret of the second factor and the digests of the recovery codes |
| `secret.key` | the key that encrypts those secrets |
| `audit.jsonl`, `audit.jsonl.1` | the audit log and its previous file |

The files are readable by the user of the server only. The key is next to the data: whoever can read the whole folder can read the secrets of the second factor. The status of the audio chain is not kept, it is what the nodes publish now.

A file that cannot be read stops the server at start, so that it does not pass for an empty one.

## The first account

Set `NEXUSWAVE_ADMIN_TOKEN`, open the accounts panel of NEXUSWAVE-STUDIO (or call `POST /api/v1/users` with the token) and create an administrator. There is no default account and no default password. The token keeps working afterwards and is the way back in when a password or a second factor is lost; remove it from the settings to close that way.

Passwords have 12 to 128 characters. Names use lower case letters, digits, `.`, `_` and `-`.

## Roles

| Role | Reads | Audit log, look for updates | Accounts, install updates, backup, restore |
|---|---|---|---|
| administrator | yes | yes | yes |
| technician | yes | yes | no |
| operator | yes | no | no |
| observer | yes | no | no |

The server has no operating actions yet, so operator and observer may do the same.

## Sessions

`POST /api/v1/login` answers a token that goes in `Authorization: Bearer`. An account holds up to `NEXUSWAVE_SESSIONS_PER_ACCOUNT` of them. A token ends after `NEXUSWAVE_SESSION_IDLE_MINUTES` unused, after `NEXUSWAVE_SESSION_MAX_MINUTES` in any case, at a restart of the server and when the role, password or second factor of the account changes. Studio keeps it in memory only. Without HTTPS, passwords and tokens travel in clear: use a TLS proxy before reaching the server over a network. Behind a proxy, the failed attempts and the audit log see the address of the proxy, unless it is the one of `NEXUSWAVE_TRUSTED_PROXY` ([ENVIRONMENT.md](ENVIRONMENT.md)), as in an installation.

## Second factor

Off by default, turned on by each person for their own account: the server gives a secret for an authenticator application and it takes effect once a code from it is confirmed. Codes are good for thirty seconds, one step early or late is accepted, and a code is not accepted twice. The clock of the server has to be right.

### Recovery codes

Turning the second factor on answers ten recovery codes (`XXXX-XXXX-XXXX-XXXX`). Each one signs in once, sent as `code` to `POST /api/v1/login`, when the authenticator application is lost; capitals, spaces and hyphens do not matter. The server keeps only their SHA-256 digests. A wrong one counts against the same limit of attempts as a wrong password. The answer to a login made with one, and `GET /api/v1/me`, say how many are left (`recovery_codes_left`). Using one and making new ones are written to the audit log. Turning the second factor off, or an administrator resetting it, removes them. A backup carries the digests, so a restore brings back the codes that were good when it was made, the used ones included: make new codes after a restore. An account that had the second factor on before there were recovery codes has none until it makes them.

## Audit log

Sign-ins and their failures, changes of accounts, updates, backups and restores, with the time, the account (or `admin-token`), the address and the answer. No password, code or token is written.

## Backup and restore

A backup holds the accounts, the node list and the schedule, override and history of the audio automation when there are any, encrypted (AES-256-GCM) with a passphrase of 12 characters or more that the server does not keep. Without the passphrase it cannot be opened. A restore replaces the accounts, the node list and that automation data (a backup made before it was included leaves the automation as it is), signs everybody out and works on another machine. It does not replace the audit log, and it does not hold the settings of the server (`server.env`): copy those apart.
