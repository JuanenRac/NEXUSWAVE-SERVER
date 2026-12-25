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
  <b>Deutsch</b> |
  <a href="README_fra.md">Français</a> |
  <a href="README_ita.md">Italiano</a> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### API-Server von NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.8-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**Stand:** Version 0.0.8. Bisher gibt es die ersten Teile der Audiokette, optionale Konten und standardmäßig ausgeschaltete Aktualisierungen, nur mit automatischen Tests und in der Simulation erprobt; die übrigen unten genannten Funktionen sind geplant. Auf echter Hardware wurde nichts erprobt.

| | |
|---|---|
| Tests | 271 (`node --test`) |

## Überblick

NEXUSWAVE ist eine modulare Plattform aus Knoten, Teilsystemen und Werkzeugen, um analogen UKW-Rundfunk zu erzeugen, zu verarbeiten, zu verteilen, zu überwachen und zu steuern. Sie arbeitet mit MPX im Basisband; sie erzeugt und verstärkt kein HF-Signal.

Die Stelle, die die API bereitstellt, den Zustand der Knoten hält und Clients über HTTP, WebSocket und MQTT koordiniert. Sie ist kein einzelner Ausfallpunkt der Ausstrahlung: Jeder Knoten arbeitet selbstständig weiter. Heute gibt es Zustands- und Info-Routen, ein Knotenregister, Nachrichtenprüfung, optionale Konten und standardmäßig ausgeschaltete Aktualisierungen. Außerdem liefert er GET /api/v1/chain, den Zustand der Audiokette jedes Knotens, gespeist von dem, was die Knoten über MQTT veröffentlichen, oder auf Wunsch von simulierten Knoten; an echten Geräten wurde nichts gemessen. Mit einem Datenordner behält er die Knotenliste über Neustarts und kann Konten (Administrator, Techniker, Bediener und Beobachter), Sitzungen, einen standardmäßig ausgeschalteten zweiten Faktor, ein Protokoll sowie verschlüsselte Sicherung und Wiederherstellung haben; Lese-Token und Anmeldung zum Lesen sind optional und im Server standardmäßig aus; das Installationsprogramm schaltet die Anmeldung zum Lesen ein. Er kann sich selbst und Studio aus GitHub-Releases oder aus einem signierten Paket aktualisieren: beide Wege sind standardmäßig aus und nur für den Administrator. Nichts davon lief auf einer echten Maschine; siehe docs/ACCOUNTS.md, docs/UPDATES.md und CHANGELOG.md. Er speichert die Alarme von Knoten und Diensten mit Quittierung und kann über MQTT Befehle an einen Knoten senden, mit Zeitgrenzen für ACK oder NACK (das Einschalten von HF verlangt eine Bestätigung); und die RDS-Einstellungen eines Senders an einen RDS-Knoten; nur mit Ersatzobjekten erprobt, noch kein Befehl hat einen echten Knoten erreicht. Er speichert einen Verlauf der Messwerte der Knoten (Minimum, Mittelwert und Maximum je Schritt) und liefert ihn aus; standardmäßig für 24 Stunden eingeschaltet, simulierte Werte sind gekennzeichnet; nur mit erfundenen und simulierten Werten erprobt. Er beantwortet auch die Routen der Haupt- und Reservekette, nur für eine simulierte Kette; ein Befehl wählt nur einen Zweig und schaltet nie HF ein. In der Simulation gibt es außerdem die laufenden RDS-Texte eines Knotens (Sendernamen und RadioTexte im Wechsel, Daten aus externen Quellen und ein Wochenzeitplan), einen Leistungszeitplan eines Senders und ein Sendeprotokoll, welche Quelle und welches Profil gewählt waren und warum; die Aufbewahrungsdauer des Verlaufs lässt sich im laufenden Betrieb ändern, bis 720 Stunden. Die laufenden Texte und der Leistungszeitplan sind aus, bis man sie einschaltet, das Senden des Pegels an einen Knoten ist ein eigener Schalter, ab Werk aus, und nichts davon schaltet HF ein. Mit keinem echten Knoten oder Empfänger erprobt. Ein Fehler, eine offene Verriegelung oder Stummschaltung halten den Leistungspegel auf null; der Server nimmt außerdem die Messwerte eines Senderknotens an und hält die von Knoten gemeldeten Stillen fest. Nur mit einem simulierten Knoten erprobt. Er kann ein Telefon per QR-Code koppeln (ein von einem Administrator erzeugter Einmalcode, fünf Minuten gültig, ohne Kennwort oder Token) und Apps antworten, die ihn im lokalen Netzwerk suchen (UDP 18545, nur lokale Adressen), beides ab Werk ausgeschaltet; bei einer Installation, die vor der Übergabe des Zertifikats an die Server-Unit erfolgte, muss deploy/install.sh erneut ausgeführt werden, damit der QR-Code den Fingerabdruck enthält. Außerdem protokolliert er die Stille, die ein echter Knoten meldet. Er bietet die Verkehrsmeldungen (TMC) und Notfallwarnungen (EWS) des RDS, ab Werk ausgeschaltet: Ein Alarm oder Test braucht einen Administrator oder Techniker und eine Bestätigung, steht im Sendeprotokoll und endet nach 30 Minuten, wenn die Einstellungen nichts anderes sagen. Nur mit automatischen Tests und einem simulierten Knoten erprobt, nicht mit einem Telefon oder Empfänger. Jeder Operator kann eine Warnung beenden; starten kann sie ein Administrator oder Techniker, und auch ein Operator, solange der Administrator diesen Schalter des Servers eingeschaltet hat (ab Werk aus); ihre Höchstdauer ist von 1 bis 1440 Minuten einstellbar oder unbegrenzt.

## Bildschirmfotos

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Echte Antworten des Servers, als Bild dargestellt. Simulierte Daten: seine simulierte Kette und Heartbeats von NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Echte Antworten des Servers, als Bild dargestellt. Simulierte Daten: seine simulierte Kette und Heartbeats von NEXUSWAVE-TEST.</em></p>

## Projektstatus

🟢 Fertig und geprüft · 🟡 Funktioniert mit bekannten Grenzen · 🟠 Teilweise oder ungeprüft · 🔴 Nicht vorhanden

| Bereich | Stand | Bedeutung |
|---|---|---|
| Software | 🟠 | Teilweise geschrieben: Zustand der Audiokette, Alarme, Lese-Token, Konten und Aktualisierungen sind geschrieben und nur mit Tests und in der Simulation erprobt; andere geplante Funktionen fehlen. |
| Tests | 🟠 | Automatische Tests mit synthetischen Daten und Ersatzobjekten; keine echten Geräte, kein echter Broker und kein Browser. |
| Hardware | 🔴 | Nichts lief auf echter Hardware. |
| Dokumentation | 🟠 | Acht README und erste Notizen; wächst mit dem Code. |

## Geplanter Umfang

- Knotenregister und Zustand über HTTP und MQTT
- Live-Ereignisse über WebSocket
- Optionale Konten mit Rollen, zweitem Faktor, Protokoll und verschlüsselter Sicherung

## Architektur

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Architektur" width="100%">
</p>

Hauptbestandteile: Contract validation, Node registry, Live events.

## Aufbau des Repositorys

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Aufbau des Repositorys" width="100%">
</p>

## Erste Schritte

Repository klonen, dann Prüfung und Tests ausführen (Python 3.11 oder neuer; die übrigen Werkzeuge hängen von der Sprache des Repositorys ab):

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Grundregeln

- Nichts hier ist auf echter Hardware validiert; Ergebnisse stammen aus Dokumenten, Tests oder Simulatoren.
- Kritische Schutzfunktionen sind physisch oder in einer unabhängigen Steuerung; keine Rolle und kein Befehl setzt sie außer Kraft, und jeder Knoten bleibt eigenständig.
- Am Prüfstand mit Kunstlast oder ohne HF-Stufe arbeiten und die Gesetze des Landes einhalten.

## Verwandte Repositorys

**NEXUSWAVE** besteht aus unabhängigen Repositorys. Jedes hat seine eigene Version, eigene Tests und ein eigenes README; das ist die ganze Familie:

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Dokumentation, Marke und README-Generator von NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Gemeinsame Verträge, Modelle und Schemata von NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Versionierter HTTP-, WebSocket- und MQTT-Vertrag von NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Client-Bibliotheken der NEXUSWAVE-API
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simulatoren, Konformitätsvektoren und Prüfstände von NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Wiederverwendbare DSP-Algorithmen sowie MPX- und RDS-Engine
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Gemeinsame Embedded-Software der NEXUSWAVE-Knoten
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - IP-Audio zu Stereo-MPX und RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - Knoten für die RDS-Erzeugung
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Knoten für Audioverarbeitung und Quellenredundanz
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Monitor und Analysator für Audio, MPX und RDS
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Telemetrie, Alarme und autorisierte Steuerung von Sendern
* **NEXUSWAVE-SERVER** (dieses Repository) - API-Server von NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Transport, Erkennung und sichere Kommunikation
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Telemetrie- und Alarmdienst des Servers
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Gemeinsame Web-Komponenten und Designregeln
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Webkonsole von NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Lokaler Touchscreen zur Bedienung
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Elektronik, Mechanik und analoge MPX-Kette
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Werkzeuge für Test, Diagnose und Wartung
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Installiert und aktualisiert NEXUSWAVE auf einem Rechner
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Fernbedienung und Überwachung auf Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Fernbedienung und Überwachung auf dem iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Zustand und Alarme auf einer Wear-OS-Uhr

## 👤 Autor

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## Lizenz

GPL-3.0-or-later. Siehe [LICENSE](LICENSE). Lizenzen von Drittcode vor der Wiederverwendung prüfen.
