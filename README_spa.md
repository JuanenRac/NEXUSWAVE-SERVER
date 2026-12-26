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
  <b>Español</b> |
  <a href="README_deu.md">Deutsch</a> |
  <a href="README_fra.md">Français</a> |
  <a href="README_ita.md">Italiano</a> |
  <a href="README_jpn.md">日本語</a> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### Servidor del API de NEXUSWAVE

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.9-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**Dónde está:** versión 0.0.9. Por ahora hay las primeras piezas de la cadena de audio, cuentas opcionales y actualizaciones apagadas por defecto, probadas solo con pruebas automáticas y en simulación; el resto de las funciones de abajo está previsto. Nada se ha probado en hardware real.

| | |
|---|---|
| Pruebas | 271 (`node --test`) |

## Resumen

NEXUSWAVE es una plataforma modular de nodos, subsistemas y herramientas para generar, procesar, distribuir, supervisar y controlar radiodifusión FM analógica. Trabaja con MPX en banda base; no genera ni amplifica RF.

El punto que expone la API, guarda el estado de los nodos y coordina clientes por HTTP, WebSocket y MQTT. No es un punto único de fallo de la emisión: cada nodo sigue funcionando solo. Hoy tiene rutas de salud e información, un registro de nodos, validación de mensajes, cuentas opcionales y actualizaciones apagadas por defecto. También sirve GET /api/v1/chain, el estado de la cadena de audio de cada nodo, alimentado por lo que publican los nodos por MQTT o, a petición, por nodos simulados; no se ha medido en equipos reales. Con una carpeta de datos conserva la lista de nodos entre reinicios y puede tener cuentas (administrador, técnico, operador y observador), sesiones, un segundo factor apagado por defecto, un registro de auditoría y copia y restauración cifradas; el token de lectura y el inicio de sesión para leer son opcionales y están apagados por defecto en el servidor; el instalador enciende el inicio de sesión para leer. Puede actualizarse a sí mismo y a Studio desde las releases de GitHub o desde un paquete firmado: las dos vías están apagadas por defecto y son solo para el administrador. Nada de esto se ha ejecutado en una máquina real; ver docs/ACCOUNTS.md, docs/UPDATES.md y CHANGELOG.md. Guarda las alarmas que envían los nodos y servicios, con reconocimiento, y puede enviar órdenes a un nodo por MQTT, esperando ACK o NACK con plazos (encender la RF exige confirmación); y los ajustes RDS de una emisora a un nodo RDS; probado solo con dobles, ninguna orden ha llegado a un nodo real. Guarda un histórico de las lecturas de los nodos (mínimo, media y máximo de cada intervalo) y lo sirve; activado de fábrica durante 24 horas, con las lecturas simuladas marcadas; probado solo con lecturas inventadas y simuladas. Responde además a las rutas de las cadenas principal y de reserva, solo sobre una cadena simulada; una orden solo elige una rama y nunca enciende la RF. En simulación tiene además los textos en directo del RDS de un nodo (nombres de emisora y RadioText por turnos, datos de fuentes externas y un horario semanal), un horario de potencia de un transmisor y un registro de emisión con la fuente y el perfil elegidos y por qué; el tiempo que se guarda el histórico se puede cambiar en marcha, hasta 720 horas. Los textos en directo y el horario de potencia están apagados hasta que se encienden, el envío del nivel a un nodo es un interruptor aparte, apagado por defecto, y nada de esto enciende la RF. No se ha probado con ningún nodo ni receptor real. Un fallo, un enclavamiento abierto o el silenciado dejan el nivel de potencia en cero; el servidor recibe además las lecturas de un nodo de transmisor y anota los silencios que informan los nodos. Probado solo con un nodo simulado. Puede emparejar un teléfono por QR (un código de un solo uso y cinco minutos, creado por un administrador, sin contraseña ni token) y responder a las apps que lo buscan en la red local (UDP 18545, solo direcciones locales), ambos apagados de fábrica; en una instalación hecha antes de que la unidad del servidor recibiera el certificado, hay que ejecutar otra vez deploy/install.sh para que el QR lleve su huella. Registra además los silencios que informa un nodo real. Tiene los mensajes de tráfico (TMC) y avisos de emergencia (EWS) del RDS, apagados de fábrica: una alarma o una prueba exige un administrador o un técnico y una confirmación, queda en el registro de emisión y termina a los 30 minutos salvo que los ajustes digan otra cosa. Probado solo con pruebas automáticas y un nodo simulado, no con un teléfono ni un receptor. Cualquier operador puede terminar un aviso; lo inicia un administrador o un técnico, y también un operador mientras el administrador tenga encendido ese interruptor del servidor (apagado de fábrica); su límite se configura de 1 a 1440 minutos, o sin límite.

## Capturas de pantalla

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="Respuestas reales del servidor, pasadas a imagen. Datos simulados: su cadena simulada y latidos de NEXUSWAVE-TEST." width="100%">
</p>

<p align="center"><em>Respuestas reales del servidor, pasadas a imagen. Datos simulados: su cadena simulada y latidos de NEXUSWAVE-TEST.</em></p>

## Estado del proyecto

🟢 Hecho y verificado · 🟡 Funciona, con límites conocidos · 🟠 Hecho en parte o sin verificar · 🔴 Sin hacer

| Área | Estado | Qué significa aquí |
|---|---|---|
| Software | 🟠 | Escrito en parte: el estado de la cadena de audio, las alarmas, el token de lectura, las cuentas y las actualizaciones están escritos y probados solo con pruebas y en simulación; otras funciones previstas no están escritas. |
| Pruebas | 🟠 | Pruebas automáticas con datos sintéticos y dobles; sin equipos reales, sin broker real y sin navegador. |
| Hardware | 🔴 | Nada ha funcionado en hardware real. |
| Documentación | 🟠 | Ocho README y primeras notas; crecerá con el código. |

## Alcance previsto

- Registro y estado de nodos por HTTP y MQTT
- Eventos en vivo por WebSocket
- Cuentas opcionales con roles, segundo factor, registro de auditoría y copia de seguridad cifrada

## Arquitectura

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - Arquitectura" width="100%">
</p>

Partes principales: Contract validation, Node registry, Live events.

## Estructura del repositorio

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - Estructura del repositorio" width="100%">
</p>

## Primeros pasos

Clona el repositorio y ejecuta la comprobación y las pruebas (Python 3.11 o superior; el resto de herramientas depende del lenguaje del repositorio):

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## Reglas básicas

- Nada de aquí está validado en hardware real; los resultados proceden de documentos, pruebas o simuladores.
- Las protecciones críticas son físicas o de un controlador independiente; ningún rol ni comando las anula y cada nodo conserva autonomía local.
- En el banco, usa carga ficticia o ninguna etapa de RF y cumple la ley de tu país.

## Repositorios relacionados

**NEXUSWAVE** está formado por repositorios independientes. Cada uno tiene su versión, sus pruebas y su README; esta es la familia completa:

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - Documentación, marca y generador de README de NEXUSWAVE
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - Contratos, modelos y esquemas compartidos de NEXUSWAVE
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - Contrato HTTP, WebSocket y MQTT versionado de NEXUSWAVE
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - Librerías cliente del API de NEXUSWAVE
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - Simuladores, vectores de conformidad y bancos de NEXUSWAVE
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - Algoritmos DSP reutilizables y motores MPX y RDS
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - Software embebido común de los nodos NEXUSWAVE
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - Audio IP a MPX estéreo y RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - Nodo de generación RDS
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - Nodo de procesado de audio y redundancia de fuentes
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - Monitor y analizador de audio, MPX y RDS
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - Telemetría, alarmas y control autorizado de transmisores
* **NEXUSWAVE-SERVER** (este repositorio) - Servidor del API de NEXUSWAVE
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - Transporte, descubrimiento y comunicación segura
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - Servicio de telemetría y alarmas del servidor
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - Componentes web compartidos y reglas de diseño
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - Consola web de NEXUSWAVE
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - Pantalla táctil local de operación
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - Electrónica, mecánica y cadena MPX analógica
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - Utilidades de prueba, diagnóstico y mantenimiento
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - Instala y actualiza NEXUSWAVE en un ordenador
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Operación remota y supervisión en Android
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - Operación remota y supervisión en iPhone
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Estado y alarmas en un reloj Wear OS

## 👤 Autor

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## Licencia

GPL-3.0-or-later. Ver [LICENSE](LICENSE). Revisa las licencias del código de terceros antes de reutilizarlo.
