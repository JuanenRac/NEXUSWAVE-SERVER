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
  <b>Français</b> |
  <a href="README_ita.md">Italiano</a> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### Serveur d'API de NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.9-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**Où en est le projet :** version 0.0.9. Au-delà du squelette, il y a les premiers éléments de la chaîne audio, des comptes facultatifs et des mises à jour désactivées par défaut, essayés seulement avec des tests automatiques et en simulation ; les autres fonctions ci-dessous sont prévues. Rien n'a été essayé sur du matériel réel.

| | |
|---|---|
| Tests | 271 (`node --test`) |

## Vue d'ensemble

NEXUSWAVE est une plateforme modulaire de nœuds, de sous-systèmes et d'outils pour générer, traiter, distribuer, surveiller et contrôler la radiodiffusion FM analogique. Elle travaille en MPX bande de base ; elle ne génère ni n'amplifie de RF.

Le point qui expose l'API, conserve l'état des nœuds et coordonne les clients par HTTP, WebSocket et MQTT. Il n'est pas un point de défaillance unique de la diffusion : chaque nœud continue seul. Aujourd'hui : routes de santé et d'information, registre des nœuds, validation des messages, comptes facultatifs et mises à jour désactivées par défaut. Il sert aussi GET /api/v1/chain, l'état de la chaîne audio de chaque nœud, alimenté par ce que les nœuds publient par MQTT ou, sur demande, par des nœuds simulés ; rien n'a été mesuré sur du matériel réel. Avec un dossier de données, il conserve la liste des nœuds d'un redémarrage à l'autre et peut avoir des comptes (administrateur, technicien, opérateur et observateur), des sessions, un second facteur désactivé par défaut, un journal d'audit ainsi que la sauvegarde et la restauration chiffrées ; le jeton de lecture et la connexion pour lire sont facultatifs et désactivés par défaut dans le serveur ; l'installateur active la connexion pour lire. Il peut se mettre à jour, ainsi que Studio, depuis les releases GitHub ou depuis un paquet signé : les deux voies sont désactivées par défaut et réservées à l'administrateur. Rien de cela n'a été exécuté sur une machine réelle ; voir docs/ACCOUNTS.md, docs/UPDATES.md et CHANGELOG.md. Il conserve les alarmes envoyées par les nœuds et les services, avec acquittement, et peut envoyer des ordres à un nœud par MQTT en attendant ACK ou NACK dans des délais (la mise en marche de la RF exige une confirmation) ; ainsi que les réglages RDS d'une station à un nœud RDS ; essayé seulement avec des doublures, aucun ordre n'a atteint un nœud réel. Il conserve un historique des mesures des nœuds (minimum, moyenne et maximum de chaque intervalle) et le sert ; activé par défaut sur 24 heures, les mesures simulées étant marquées ; essayé uniquement avec des mesures inventées et simulées. Il répond aussi aux routes des chaînes principale et de secours, sur une chaîne simulée seulement ; un ordre choisit seulement une branche et ne met jamais la RF en marche. En simulation, il a aussi les textes en direct du RDS d'un nœud (noms de station et RadioText à tour de rôle, données de sources extérieures et un horaire hebdomadaire), un horaire de puissance d'un émetteur et un journal d'émission indiquant la source et le profil choisis et pourquoi ; la durée de conservation de l'historique se change en marche, jusqu'à 720 heures. Les textes en direct et l'horaire de puissance sont désactivés tant qu'on ne les active pas, l'envoi du niveau à un nœud est un interrupteur à part, désactivé par défaut, et rien de cela ne met la RF en marche. Aucun nœud ni récepteur réel n'a été essayé. Un défaut, un verrouillage ouvert ou la coupure maintiennent le niveau de puissance à zéro ; le serveur reçoit aussi les mesures d'un nœud d'émetteur et consigne les silences signalés par les nœuds. Essayé uniquement avec un nœud simulé. Il peut appairer un téléphone par QR code (un code à usage unique valable cinq minutes, créé par un administrateur, sans mot de passe ni jeton) et répondre aux applications qui le cherchent sur le réseau local (UDP 18545, adresses locales uniquement), les deux désactivés d'usine ; sur une installation faite avant que l'unité du serveur ne reçoive le certificat, il faut relancer deploy/install.sh pour que le QR porte son empreinte. Il enregistre aussi les silences signalés par un nœud réel. Il propose les messages de trafic (TMC) et les alertes d'urgence (EWS) du RDS, désactivés d'usine : une alarme ou un test exige un administrateur ou un technicien et une confirmation, est inscrit au journal d'émission et se termine au bout de 30 minutes sauf réglage contraire. Essayé uniquement avec des tests automatiques et un nœud simulé, ni avec un téléphone ni avec un récepteur. Tout opérateur peut mettre fin à une alerte ; un administrateur ou un technicien en lance une, et aussi un opérateur tant que l'administrateur a activé cet interrupteur du serveur (désactivé d'usine) ; sa limite se règle de 1 à 1440 minutes, ou sans limite.

## Captures d'écran

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Réponses réelles du serveur, mises en image. Données simulées : sa chaîne simulée et les battements de NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Réponses réelles du serveur, mises en image. Données simulées : sa chaîne simulée et les battements de NEXUSWAVE-TEST.</em></p>

## État du projet

🟢 Fait et vérifié · 🟡 Fonctionne avec des limites connues · 🟠 Partiel ou non vérifié · 🔴 Pas fait

| Domaine | État | Signification |
|---|---|---|
| Logiciel | 🟠 | Écrit en partie : l'état de la chaîne audio, les alarmes, le jeton de lecture, les comptes et les mises à jour sont écrits et essayés seulement avec des tests et en simulation ; d'autres fonctions prévues ne sont pas écrites. |
| Tests | 🟠 | Tests automatiques avec des données synthétiques et des doublures ; ni matériel réel, ni vrai broker, ni navigateur. |
| Matériel | 🔴 | Rien n'a tourné sur du matériel réel. |
| Documentation | 🟠 | Huit README et premières notes ; elle grandira avec le code. |

## Périmètre prévu

- Registre et état des nœuds par HTTP et MQTT
- Événements en direct par WebSocket
- Comptes facultatifs avec rôles, second facteur, journal d'audit et sauvegarde chiffrée

## Architecture

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Architecture" width="100%">
</p>

Parties principales: Contract validation, Node registry, Live events.

## Structure du dépôt

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Structure du dépôt" width="100%">
</p>

## Démarrage

Clonez le dépôt puis lancez le contrôle et les tests (Python 3.11 ou plus récent ; les autres outils dépendent du langage du dépôt) :

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Règles de base

- Rien ici n'est validé sur du matériel réel ; les résultats viennent de documents, de tests ou de simulateurs.
- Les protections critiques sont physiques ou dans un contrôleur indépendant ; aucun rôle ni commande ne les annule, et chaque nœud reste autonome.
- Au banc, utilisez une charge fictive ou aucun étage RF et respectez la loi de votre pays.

## Dépôts liés

**NEXUSWAVE** est composé de dépôts indépendants. Chacun a sa version, ses tests et son README ; voici toute la famille :

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Documentation, marque et générateur de README de NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Contrats, modèles et schémas partagés de NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Contrat HTTP, WebSocket et MQTT versionné de NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Bibliothèques clientes de l'API NEXUSWAVE
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simulateurs, vecteurs de conformité et bancs de NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Algorithmes DSP réutilisables et moteurs MPX et RDS
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Logiciel embarqué commun des nœuds NEXUSWAVE
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - Audio IP vers MPX stéréo et RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - Nœud de génération RDS
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Nœud de traitement audio et de redondance des sources
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Moniteur et analyseur audio, MPX et RDS
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Télémétrie, alarmes et contrôle autorisé d'émetteurs
* **NEXUSWAVE-SERVER** (ce dépôt) - Serveur d'API de NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Transport, découverte et communication sécurisée
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Service de télémétrie et d'alarmes du serveur
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Composants web partagés et règles de design
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Console web de NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Écran tactile local d'exploitation
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Électronique, mécanique et chaîne MPX analogique
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Utilitaires de test, de diagnostic et de maintenance
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Installe et met à jour NEXUSWAVE sur un ordinateur
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Exploitation et supervision à distance sur Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Exploitation et supervision à distance sur iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - État et alarmes sur une montre Wear OS

## 👤 Auteur

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## Licence

GPL-3.0-or-later. Voir [LICENSE](LICENSE). Vérifiez les licences du code tiers avant de le réutiliser.
