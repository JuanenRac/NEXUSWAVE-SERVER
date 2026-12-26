# Live texts of the RDS

The server composes the settings of an RDS node and sends them with the order `rds.apply` (`docs/contract/`, `POST /api/v1/nodes/{node_id}/rds`) when they change, not more often than every five seconds. It is off for every node until `enabled` is true. Nothing here switches RF on. Clients (Studio, apps, panels) use the API; nodes receive the settings text only.

## The programme

One JSON object for each node, read and written whole (`GET` and `PUT /api/v1/nodes/{node_id}/rds-live`; schema `RdsProgramme`).

| Part | Field | What it does |
|---|---|---|
| Base | `settings` | The settings in the text form of the RDS editor. Only the name, the RadioText and its tags are replaced; a time slot may also set PTY, TP and TA. |
| Names (PS) | `ps` | Names of up to eight characters in turn, each with its seconds and alignment. |
| RadioText | `radiotext` | A list in turn: by `time` (seconds) or by `count` (complete transmissions; their time is estimated), `every` N rounds, with dates and hours. |
| Data | `sources`, `text_case`, `replace`, `delay_s` | Where texts come from and how they are cleaned. |
| Timetable | `slots`, `override` | A slot replaces names, RadioTexts and sources at its days and hours. |
| Messages | `interrupts` | A name or a RadioText by the clock; before everything else. |
| Switches | `enabled`, `off`, each `enabled` | `off` switches off a whole part (`ps`, `radiotext`, `sources`, `interrupts`, `slots`, `replace`, `clock`, `frequency`) and keeps what it holds. |

Order of precedence for a text: a message by the clock, then the list (of the slot that rules, or the default one), then the sources by priority (a lower number first), then their fallback, then the settings as written.

## Inputs and timetable of the node

The settings text may also carry what the node itself does while on air: its timetable (`schedule`, `slot.*`), free groups and open data applications (`free_group`, `oda`) and the "now playing" and UECP inputs (`now_playing*`, `uecp*`); the keys are those of `docs/LIVE.md` of NEXUSWAVE-AUDIO-DSP. The server passes them on as written, both here and in `POST /api/v1/nodes/{node_id}/rds`; the node checks them. On the node, its timetable, "now playing" and UECP rule over the texts the server composes.

The "now playing" and UECP inputs have **no password** and are off unless the settings turn them on. Set the allowed address (`now_playing_allow`, `uecp_allow`) or keep their ports inside a trusted network. Who may send settings may turn them on.

## Placeholders

| Placeholder | Value |
|---|---|
| `{name}` | the long name of the settings, or the eight characters |
| `{artist}`, `{title}`, `{text}` | of the source |
| `{now}` | in a list: what the sources give; the item is skipped when they give nothing |
| `{hhmm}` or `{time}`, `{date}` | `09:05`, `24/12/2026` |
| `{weekday}`, `{wd}`, `{daymonth}` | in the `language` of the programme, one of the station languages of NEXUSWAVE-CORE (`en`, `es`, `de`, `fr`, `it`, `pt-PT`, `ca`, `eu`, `gl`, `nl`, `da`, `sv`, `nb`, `fi`, `et`, `lv`, `lt`, `pl`, `cs`, `sk`, `sl`, `hr`, `hu`, `ro`, `ja`, `zh`; `ja` and `zh` in English) |
| `{freq}`, `{freq_fm}`, `{fm_freq}`, `{freqfm}`, `{freq_mhz}` | `101.5`, `101.5 FM`, `FM 101.5`, `101.5FM`, `101.5MHZ`, with the decimal mark of the language |

The time is the clock and time zone of the server, with its summer time. While the clock is not set (`clock_ok` false) what names it is left out. The frequency is `frequency_mhz`, typed by a person: no node reports it, so it does not follow a change of the transmitter; without it what names it is left out. This is apart from the clock time of group 4A.

A name is cut to eight characters and a RadioText to 64. Characters outside the RDS table are replaced by the plain letter or left out.

## Sources

| `type` | Reads |
|---|---|
| `mqtt` | the messages of a `topic` of the broker of the server (no wildcards, nothing under `nexuswave/`) |
| `http` | an address: JSON (`artist`, `title`, `text`, or the `field` named), XML (the element named by `field`, also the first item of a feed) or a line of text |
| `icy` | the `StreamTitle` of an Icecast stream |
| `file` | a file inside `NEXUSWAVE_RDS_SOURCE_DIR` (never a link) |
| `webhook` | `POST /api/v1/nodes/{node_id}/rds-live/sources/{source_id}/value` with `artist`, `title` or `text`, signed in |

What comes from outside is data. It is limited to 64 KiB (MQTT 4 KiB), never run, and a redirection is not followed. Addresses must use TLS, and addresses inside the network of the server (loopback, private, link local) are refused, unless the host is in `NEXUSWAVE_RDS_ALLOWED_HOSTS` (names or addresses separated by commas). Addresses with a user or a password are not accepted, and sources that need a secret are not supported. No source changes TA, TP or PTY.

Not supported: HLS timed metadata, raw TCP or UDP feeds of a playout, station sensors, and Shoutcast servers that answer `ICY 200 OK`.

## Files

The programmes are kept in `rds-live.json` of the data folder. The backup of the installation takes the folder; the encrypted backup of the API does not.
