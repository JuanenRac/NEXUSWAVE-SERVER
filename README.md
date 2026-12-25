<!-- =============================================================================
NEXUSWAVE-SERVER
Copyright (C) JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>
GPL-3.0-or-later - see LICENSE
============================================================================= -->

<p align="center">
  <img src="images/NEXUSWAVE_BANNER.svg" alt="NEXUSWAVE-SERVER banner" width="100%">
</p>

# NEXUSWAVE-SERVER

<p align="center">
  <b>English</b> |
  <a href="README_spa.md">Español</a> |
  <a href="README_deu.md">Deutsch</a> |
  <a href="README_fra.md">Français</a> |
  <a href="README_ita.md">Italiano</a> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### API server of NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.8-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**Where it stands:** version 0.0.8. So far there are the first pieces of the audio chain, optional accounts and updates that are off by default, tried only with automated tests and in simulation; the rest of the features below are planned. Nothing has been tried on real hardware.

| | |
|---|---|
| Tests | 271 (`node --test`) |

## Overview

NEXUSWAVE is a modular platform of nodes, subsystems and tools to generate, process, distribute, monitor and control analog FM broadcast. It works with MPX baseband; it does not generate or amplify RF.

The point that exposes the API, keeps the state of the nodes and coordinates clients over HTTP, WebSocket and MQTT. It is not a single point of failure for the broadcast: each node keeps working on its own. Today it has health and information routes, a node registry, message validation, optional accounts and updates that are off by default. It also serves GET /api/v1/chain, the status of the audio chain of each node, fed by what the nodes publish over MQTT or, on request, by simulated nodes; it was not measured on real equipment. With a data folder it keeps the node list across restarts and can have accounts (administrator, technician, operator and observer), sessions, a second factor that is off by default, an audit log and encrypted backup and restore; a read token and a login for reading are optional and off by default in the server; the installer turns the login for reading on. It can update itself and Studio from GitHub releases or from a signed package: both ways are off by default and only for the administrator. None of this has been run on a real machine; see docs/ACCOUNTS.md, docs/UPDATES.md and CHANGELOG.md. It keeps the alarms that nodes and services send, with acknowledgement, and can send orders to a node over MQTT, waiting for ACK or NACK with time limits (switching RF on needs a confirmation); and the RDS settings of a station to an RDS node; tried with stand-ins only, no order has reached a real node. It keeps a history of the readings of the nodes (lowest, mean and highest value of each step) and serves it; on by default for 24 hours, with simulated readings marked; tried with made-up and simulated readings only. It also answers the routes of the main and backup chains, on a simulated chain only; an order only selects a leg and never switches RF on. In simulation it also has the live texts of the RDS of a node (station names and RadioTexts in turn, data from outside sources and a weekly timetable), a power timetable of a transmitter and an emission log of which source and profile were selected and why; how long the history is kept can be changed while it runs, up to 720 hours. The live texts and the power timetable are off until turned on, sending the level to a node is a separate switch, off by default, and nothing here switches RF on. No real node or receiver has been tried. A fault, an open interlock or mute hold the power level at zero; the server also takes the readings of a transmitter node and records the silences that nodes report. Tried with a simulated node only. It can pair a phone by QR (a code of one use and five minutes, made by an administrator, with no password or token in it) and answer the apps that look for it on the local network (UDP 18545, local addresses only), both off from the factory; on an installation made before the server unit received the certificate, run deploy/install.sh once more so that the QR carries its fingerprint. It also records the silences a real node reports. It has the traffic messages (TMC) and emergency warnings (EWS) of RDS, off from the factory: an alarm or a test needs an administrator or a technician and a confirmation, is written to the emission log and ends after 30 minutes unless the settings say otherwise. Tried with automated tests and a simulated node only, not with a phone or a receiver. Any operator may end a warning; an administrator or a technician starts one, and an operator too while the administrator has that server switch on (off from the factory); its limit is configurable from 1 to 1440 minutes, or none.

## Screenshots

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Real answers of the server, rendered as an image. Simulated data: its simulated chain and heartbeats from NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Real answers of the server, rendered as an image. Simulated data: its simulated chain and heartbeats from NEXUSWAVE-TEST.</em></p>

## Project status

🟢 Done and verified · 🟡 Works, with known limits · 🟠 Partly done or not verified yet · 🔴 Not done

| Area | State | What it means here |
|---|---|---|
| Software | 🟠 | Partly written: the audio chain status, alarms, the read token, accounts and updates are written and tried only with tests and in simulation; other planned features are not written. |
| Tests | 🟠 | Automated tests with synthetic data and stand-ins; no real equipment, no real broker and no browser. |
| Hardware | 🔴 | Nothing has run on real hardware. |
| Documentation | 🟠 | Eight READMEs and first notes; it will grow with the code. |

## Planned scope

- Node registry and state from HTTP and MQTT
- Live events over WebSocket
- Optional accounts with roles, second factor, audit log and encrypted backup

## Architecture

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Architecture" width="100%">
</p>

Main parts: Contract validation, Node registry, Live events.

## Repository structure

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Repository structure" width="100%">
</p>

## Getting started

Clone the repository and run the check and the tests (Python 3.11 or newer; the other tools depend on the language of the repository):

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Ground rules

- Nothing here is validated on real hardware; results come from documents, tests or simulators.
- Critical protections are physical or in an independent controller; no role or command overrides them, and every node keeps local autonomy.
- Use a dummy load or no RF stage on the bench and follow the law of your country.

## Related repositories

**NEXUSWAVE** is made of independent repositories. Each one has its own version, its own tests and its own README; this is the whole family:

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Documentation, brand and README generator of NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Shared contracts, models and schemas of NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Versioned HTTP, WebSocket and MQTT contract of NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Client libraries of the NEXUSWAVE API
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simulators, conformance vectors and benches of NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Reusable DSP algorithms and the MPX and RDS engines
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Common embedded software of the NEXUSWAVE nodes
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - IP audio to stereo MPX and RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - RDS generation node
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Audio processing and source redundancy node
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Audio, MPX and RDS monitor and analyser
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Transmitter telemetry, alarms and authorised control
* **NEXUSWAVE-SERVER** (this repository) - API server of NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Transport, discovery and secure communication
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Telemetry and alarm service of the server
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Shared web components and design rules
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Web console of NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Local touch screen of operation
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Electronics, mechanics and analog MPX chain
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Test, diagnosis and maintenance utilities
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Installs and updates NEXUSWAVE on a computer
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Remote operation and monitoring on Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Remote operation and monitoring on iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - State and alarms on a Wear OS watch

## 👤 Author

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## License

GPL-3.0-or-later. See [LICENSE](LICENSE). Check the licences of third-party code before reusing it.
