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
  <a href="README_ita.md">Italiano</a> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <b>Português</b>
</p>

### Servidor de API do NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.8-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**Ponto da situação:** versão 0.0.8. Por agora há as primeiras peças da cadeia de áudio, contas opcionais e atualizações desligadas por predefinição, experimentadas apenas com testes automáticos e em simulação; as restantes funções abaixo estão previstas. Nada foi experimentado em hardware real.

| | |
|---|---|
| Testes | 271 (`node --test`) |

## Resumo

O NEXUSWAVE é uma plataforma modular de nós, subsistemas e ferramentas para gerar, processar, distribuir, supervisionar e controlar a radiodifusão FM analógica. Trabalha com MPX em banda base; não gera nem amplifica RF.

O ponto que expõe a API, guarda o estado dos nós e coordena clientes por HTTP, WebSocket e MQTT. Não é um ponto único de falha da emissão: cada nó continua a funcionar sozinho. Hoje tem rotas de saúde e informação, um registo de nós, validação de mensagens, contas opcionais e atualizações desligadas por predefinição. Serve também GET /api/v1/chain, o estado da cadeia de áudio de cada nó, alimentado pelo que os nós publicam por MQTT ou, a pedido, por nós simulados; não foi medido em equipamento real. Com uma pasta de dados conserva a lista de nós entre reinícios e pode ter contas (administrador, técnico, operador e observador), sessões, um segundo fator desligado por predefinição, um registo de auditoria e cópia e reposição cifradas; o token de leitura e o início de sessão para ler são opcionais e estão desligados por predefinição no servidor; o instalador liga o início de sessão para ler. Pode atualizar-se a si próprio e ao Studio a partir das releases do GitHub ou de um pacote assinado: as duas vias estão desligadas por predefinição e são só para o administrador. Nada disto foi executado numa máquina real; ver docs/ACCOUNTS.md, docs/UPDATES.md e CHANGELOG.md. Guarda os alarmes enviados por nós e serviços, com confirmação, e pode enviar ordens a um nó por MQTT, aguardando ACK ou NACK dentro de prazos (ligar a RF exige confirmação); e as definições RDS de uma estação a um nó RDS; experimentado apenas com dobles, nenhuma ordem chegou a um nó real. Guarda um histórico das leituras dos nós (mínimo, média e máximo de cada intervalo) e disponibiliza-o; ligado de origem durante 24 horas, com as leituras simuladas marcadas; experimentado apenas com leituras inventadas e simuladas. Responde também às rotas das cadeias principal e de reserva, apenas sobre uma cadeia simulada; uma ordem só escolhe um ramo e nunca liga a RF. Em simulação tem também os textos em direto do RDS de um nó (nomes da estação e RadioText à vez, dados de fontes externas e um horário semanal), um horário de potência de um emissor e um registo de emissão com a fonte e o perfil escolhidos e porquê; o tempo de conservação do histórico pode ser alterado em funcionamento, até 720 horas. Os textos em direto e o horário de potência estão desligados até serem ligados, o envio do nível a um nó é um interruptor à parte, desligado por predefinição, e nada disto liga a RF. Não foi experimentado com nenhum nó nem recetor real. Uma falha, um encravamento aberto ou o silenciamento mantêm o nível de potência em zero; o servidor recebe ainda as leituras de um nó de emissor e regista os silêncios comunicados pelos nós. Experimentado apenas com um nó simulado. Pode emparelhar um telemóvel por QR (um código de uma única utilização e cinco minutos, criado por um administrador, sem palavra-passe nem token) e responder às aplicações que o procuram na rede local (UDP 18545, apenas endereços locais), ambos desligados de fábrica; numa instalação feita antes de a unidade do servidor receber o certificado, é preciso executar novamente deploy/install.sh para que o QR leve a sua impressão digital. Regista ainda os silêncios que um nó real comunica. Tem as mensagens de trânsito (TMC) e avisos de emergência (EWS) do RDS, desligados de fábrica: um alarme ou um teste exige um administrador ou um técnico e uma confirmação, fica no registo de emissão e termina ao fim de 30 minutos salvo indicação em contrário nas definições. Experimentado apenas com testes automáticos e um nó simulado, não com um telemóvel nem um recetor. Qualquer operador pode terminar um aviso; inicia-o um administrador ou um técnico, e também um operador enquanto o administrador tiver ligado esse interruptor do servidor (desligado de fábrica); o limite configura-se de 1 a 1440 minutos, ou sem limite.

## Capturas de ecrã

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Respostas reais do servidor, apresentadas como imagem. Dados simulados: a sua cadeia simulada e sinais de vida do NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Respostas reais do servidor, apresentadas como imagem. Dados simulados: a sua cadeia simulada e sinais de vida do NEXUSWAVE-TEST.</em></p>

## Estado do projeto

🟢 Feito e verificado · 🟡 Funciona, com limites conhecidos · 🟠 Feito em parte ou por verificar · 🔴 Por fazer

| Área | Estado | O que significa aqui |
|---|---|---|
| Software | 🟠 | Escrito em parte: o estado da cadeia de áudio, os alarmes, o token de leitura, as contas e as atualizações estão escritos e experimentados apenas com testes e em simulação; outras funções previstas não estão escritas. |
| Testes | 🟠 | Testes automáticos com dados sintéticos e dobles; sem equipamento real, sem broker real e sem navegador. |
| Hardware | 🔴 | Nada correu em hardware real. |
| Documentação | 🟠 | Oito README e primeiras notas; crescerá com o código. |

## Âmbito previsto

- Registo e estado dos nós por HTTP e MQTT
- Eventos em direto por WebSocket
- Contas opcionais com funções, segundo fator, registo de auditoria e cópia de segurança cifrada

## Arquitetura

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Arquitetura" width="100%">
</p>

Partes principais: Contract validation, Node registry, Live events.

## Estrutura do repositório

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Estrutura do repositório" width="100%">
</p>

## Primeiros passos

Clone o repositório e execute a verificação e os testes (Python 3.11 ou superior; as restantes ferramentas dependem da linguagem do repositório):

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Regras básicas

- Nada aqui está validado em hardware real; os resultados vêm de documentos, testes ou simuladores.
- As proteções críticas são físicas ou de um controlador independente; nenhuma função ou comando as anula e cada nó mantém autonomia local.
- Na bancada, use carga fictícia ou nenhum andar de RF e cumpra a lei do seu país.

## Repositórios relacionados

**NEXUSWAVE** é composto por repositórios independentes. Cada um tem a sua versão, os seus testes e o seu README; esta é a família completa:

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Documentação, marca e gerador de README do NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Contratos, modelos e esquemas partilhados do NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Contrato HTTP, WebSocket e MQTT com versão do NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Bibliotecas cliente da API do NEXUSWAVE
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simuladores, vetores de conformidade e bancadas do NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Algoritmos DSP reutilizáveis e motores MPX e RDS
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Software embebido comum dos nós NEXUSWAVE
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - Áudio IP para MPX estéreo e RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - Nó de geração RDS
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Nó de processamento de áudio e redundância de fontes
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Monitor e analisador de áudio, MPX e RDS
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Telemetria, alarmes e controlo autorizado de transmissores
* **NEXUSWAVE-SERVER** (este repositório) - Servidor de API do NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Transporte, descoberta e comunicação segura
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Serviço de telemetria e alarmes do servidor
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Componentes web partilhados e regras de design
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Consola web do NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Ecrã tátil local de operação
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Eletrónica, mecânica e cadeia MPX analógica
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Utilitários de teste, diagnóstico e manutenção
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Instala e atualiza o NEXUSWAVE num computador
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Operação remota e supervisão em Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Operação e supervisão remotas no iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Estado e alarmes num relógio Wear OS

## 👤 Autor

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## Licença

GPL-3.0-or-later. Ver [LICENSE](LICENSE). Verifique as licenças do código de terceiros antes de o reutilizar.
