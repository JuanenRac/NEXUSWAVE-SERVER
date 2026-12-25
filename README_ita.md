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
  <a href="README.md">English</a> |
  <a href="README_spa.md">Español</a> |
  <a href="README_deu.md">Deutsch</a> |
  <a href="README_fra.md">Français</a> |
  <b>Italiano</b> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### Server API di NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.8-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**A che punto è:** versione 0.0.8. Finora ci sono i primi pezzi della catena audio, account facoltativi e aggiornamenti disattivati per impostazione predefinita, provati solo con test automatici e in simulazione; le altre funzioni qui sotto sono previste. Nulla è stato provato su hardware reale.

| | |
|---|---|
| Test | 271 (`node --test`) |

## Panoramica

NEXUSWAVE è una piattaforma modulare di nodi, sottosistemi e strumenti per generare, elaborare, distribuire, sorvegliare e controllare la radiodiffusione FM analogica. Lavora con MPX in banda base; non genera né amplifica RF.

Il punto che espone l'API, mantiene lo stato dei nodi e coordina i client via HTTP, WebSocket e MQTT. Non è un punto singolo di guasto della trasmissione: ogni nodo continua da solo. Oggi ha rotte di stato e informazioni, un registro dei nodi, la validazione dei messaggi, account facoltativi e aggiornamenti disattivati per impostazione predefinita. Serve anche GET /api/v1/chain, lo stato della catena audio di ogni nodo, alimentato da ciò che i nodi pubblicano via MQTT o, su richiesta, da nodi simulati; non è stato misurato su apparecchi reali. Con una cartella dati conserva l'elenco dei nodi tra i riavvii e può avere account (amministratore, tecnico, operatore e osservatore), sessioni, un secondo fattore disattivato per impostazione predefinita, un registro di audit e backup e ripristino cifrati; il token di lettura e l'accesso per leggere sono facoltativi e disattivati per impostazione predefinita nel server; il programma di installazione attiva l'accesso per leggere. Può aggiornare se stesso e Studio dalle release di GitHub o da un pacchetto firmato: entrambe le vie sono disattivate per impostazione predefinita e riservate all'amministratore. Nulla di ciò è stato eseguito su una macchina reale; vedi docs/ACCOUNTS.md, docs/UPDATES.md e CHANGELOG.md. Conserva gli allarmi inviati da nodi e servizi, con riconoscimento, e può inviare comandi a un nodo via MQTT attendendo ACK o NACK entro limiti di tempo (l'accensione della RF richiede conferma); e le impostazioni RDS di un'emittente a un nodo RDS; provato solo con sostituti, nessun comando ha raggiunto un nodo reale. Conserva uno storico delle letture dei nodi (minimo, media e massimo di ogni intervallo) e lo fornisce; attivo per impostazione predefinita per 24 ore, con le letture simulate contrassegnate; provato solo con letture inventate e simulate. Risponde anche alle rotte delle catene principale e di riserva, solo su una catena simulata; un comando sceglie solo un ramo e non accende mai la RF. In simulazione ha anche i testi in diretta dell'RDS di un nodo (nomi dell'emittente e RadioText a turno, dati da fonti esterne e un orario settimanale), un orario di potenza di un trasmettitore e un registro di emissione con la sorgente e il profilo scelti e il perché; la durata dello storico si può cambiare mentre è in funzione, fino a 720 ore. I testi in diretta e l'orario di potenza sono spenti finché non vengono attivati, l'invio del livello a un nodo è un interruttore a parte, spento per impostazione predefinita, e nulla di ciò accende la RF. Non è stato provato alcun nodo o ricevitore reale. Un guasto, un interblocco aperto o il mute tengono il livello di potenza a zero; il server riceve inoltre le letture di un nodo trasmettitore e registra i silenzi segnalati dai nodi. Provato solo con un nodo simulato. Può abbinare un telefono tramite QR (un codice monouso valido cinque minuti, creato da un amministratore, senza password né token) e rispondere alle app che lo cercano sulla rete locale (UDP 18545, solo indirizzi locali), entrambi disattivati di fabbrica; su un'installazione fatta prima che l'unità del server ricevesse il certificato occorre eseguire di nuovo deploy/install.sh perché il QR ne contenga l'impronta. Registra inoltre i silenzi segnalati da un nodo reale. Ha i messaggi sul traffico (TMC) e gli avvisi di emergenza (EWS) dell'RDS, disattivati di fabbrica: un allarme o una prova richiede un amministratore o un tecnico e una conferma, è scritto nel registro di emissione e termina dopo 30 minuti salvo diversa impostazione. Provato solo con test automatici e un nodo simulato, non con un telefono né un ricevitore. Qualsiasi operatore può terminare un avviso; lo avvia un amministratore o un tecnico, e anche un operatore finché l'amministratore tiene acceso quell'interruttore del server (spento di fabbrica); il limite si configura da 1 a 1440 minuti, oppure nessuno.

## Schermate

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Risposte reali del server, rese come immagine. Dati simulati: la sua catena simulata e gli heartbeat di NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Risposte reali del server, rese come immagine. Dati simulati: la sua catena simulata e gli heartbeat di NEXUSWAVE-TEST.</em></p>

## Stato del progetto

🟢 Fatto e verificato · 🟡 Funziona con limiti noti · 🟠 Parziale o non verificato · 🔴 Non fatto

| Area | Stato | Cosa significa |
|---|---|---|
| Software | 🟠 | Scritto in parte: lo stato della catena audio, gli allarmi, il token di lettura, gli account e gli aggiornamenti sono scritti e provati solo con test e in simulazione; altre funzioni previste non sono scritte. |
| Test | 🟠 | Test automatici con dati sintetici e sostituti; nessun apparecchio reale, nessun broker reale e nessun browser. |
| Hardware | 🔴 | Nulla è stato eseguito su hardware reale. |
| Documentazione | 🟠 | Otto README e prime note; crescerà con il codice. |

## Ambito previsto

- Registro e stato dei nodi via HTTP e MQTT
- Eventi in tempo reale via WebSocket
- Account facoltativi con ruoli, secondo fattore, registro di audit e backup cifrato

## Architettura

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Architettura" width="100%">
</p>

Parti principali: Contract validation, Node registry, Live events.

## Struttura del repository

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Struttura del repository" width="100%">
</p>

## Per iniziare

Clona il repository ed esegui il controllo e i test (Python 3.11 o superiore; gli altri strumenti dipendono dal linguaggio del repository):

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Regole di base

- Qui nulla è validato su hardware reale; i risultati vengono da documenti, test o simulatori.
- Le protezioni critiche sono fisiche o in un controllore indipendente; nessun ruolo o comando le esclude e ogni nodo resta autonomo.
- Al banco usa un carico fittizio o nessuno stadio RF e rispetta la legge del tuo paese.

## Repository collegati

**NEXUSWAVE** è formato da repository indipendenti. Ognuno ha la sua versione, i suoi test e il suo README; questa è l'intera famiglia:

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Documentazione, marchio e generatore di README di NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Contratti, modelli e schemi condivisi di NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Contratto HTTP, WebSocket e MQTT versionato di NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Librerie client dell'API di NEXUSWAVE
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simulatori, vettori di conformità e banchi di NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Algoritmi DSP riutilizzabili e motori MPX e RDS
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Software embedded comune dei nodi NEXUSWAVE
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - Audio IP in MPX stereo e RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - Nodo di generazione RDS
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Nodo di elaborazione audio e ridondanza delle sorgenti
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Monitor e analizzatore di audio, MPX e RDS
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Telemetria, allarmi e controllo autorizzato dei trasmettitori
* **NEXUSWAVE-SERVER** (questo repository) - Server API di NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Trasporto, rilevamento e comunicazione sicura
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Servizio di telemetria e allarmi del server
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Componenti web condivisi e regole di design
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Console web di NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Schermo tattile locale di esercizio
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Elettronica, meccanica e catena MPX analogica
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Utilità di prova, diagnostica e manutenzione
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Installa e aggiorna NEXUSWAVE su un computer
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Controllo remoto e supervisione su Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Gestione e monitoraggio remoti su iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Stato e allarmi su un orologio Wear OS

## 👤 Autore

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## Licenza

GPL-3.0-or-later. Vedi [LICENSE](LICENSE). Controlla le licenze del codice di terzi prima di riutilizzarlo.
