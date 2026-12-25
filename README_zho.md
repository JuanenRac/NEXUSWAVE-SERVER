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
  <b>简体中文</b> |
  <a href="README_por.md">Português</a>
</p>

### NEXUSWAVE 的 API 服务器

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.7-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**现状：** 版本 0.0.7。目前已有音频链的首批部分、可选账户和默认关闭的更新功能，仅经过自动化测试和仿真验证；下列其余功能为计划内容。尚未在真实硬件上进行任何测试。

| | |
|---|---|
| 测试 | 271 (`node --test`) |

## 概述

NEXUSWAVE 是用于生成、处理、分发、监测和控制模拟调频广播的模块化平台，由节点、子系统和工具组成。它处理 MPX 基带信号，不产生也不放大射频。

对外提供 API、保存节点状态，并通过 HTTP、WebSocket 和 MQTT 协调客户端。它不是播出的单点故障：每个节点都能独立运行。目前具备健康与信息路由、节点登记、消息校验、可选的账户以及默认关闭的更新功能。 还提供 GET /api/v1/chain，返回各节点的音频链状态，数据来自节点通过 MQTT 发布的内容，或在需要时来自模拟节点；尚未在真实设备上测量。指定数据目录后，节点列表在重启后保留，并可使用账户（管理员、技术员、操作员和观察员）、会话、默认关闭的双重验证、审计日志以及加密的备份与恢复；读取令牌和读取时登录为可选功能，服务器本身默认关闭；安装程序会开启读取时登录。它可以从 GitHub 发布版本或签名软件包更新自身和 Studio：两种方式均默认关闭，且仅限管理员。以上功能尚未在真实机器上运行；参见 docs/ACCOUNTS.md、docs/UPDATES.md 和 CHANGELOG.md。保存节点和服务发来的告警（支持确认），并可通过 MQTT 向节点发送命令，在时限内等待 ACK 或 NACK（开启射频需要确认）；也可将电台的 RDS 设置发送到 RDS 节点；仅用替身验证过，尚无命令到达真实节点。它保存节点读数历史（每个时间步的最小值、平均值和最大值）并对外提供；默认开启，保留 24 小时，模拟读数带标记；仅用虚构和模拟读数试过。它还响应主备链路的路由，但仅针对仿真链路；命令只选择支路，从不开启射频。在仿真中还提供节点的 RDS 实时文本（台名与 RadioText 轮换、来自外部数据源的数据和每周时间表）、发射机的功率时间表，以及记录所选音源和配置及其原因的播出日志；历史保留时长可在运行中更改，最长 720 小时。实时文本和功率时间表在开启前保持关闭，向节点发送功率值是一个单独的开关，默认关闭，且不会开启射频。尚未在任何真实节点或接收机上试过。出现故障、联锁断开或静音时，功率值保持为零；服务器还接收发射机节点的读数，并记录节点上报的静音。仅用模拟节点验证过。可以通过二维码配对手机（由管理员生成的一次性代码，五分钟有效，不含密码或令牌），并回应在局域网中查找它的应用（UDP 18545，仅限本地地址），两者出厂均关闭；如果安装早于服务器单元获得证书，需要再运行一次 deploy/install.sh，二维码才会带有证书指纹。它还记录真实节点报告的静音。它提供 RDS 的交通信息（TMC）和紧急警报（EWS），出厂关闭：发布警报或测试需要管理员或技术员并经确认，会写入播出日志，除非设置另有规定，30 分钟后结束。仅用自动化测试和模拟节点试过，未用手机或接收机试过。任何操作员都可以结束警报；由管理员或技术员发布，当管理员开启服务器上的相应开关（出厂关闭）时，操作员也可以发布；时限可设为 1 到 1440 分钟，或不限时。

## 界面截图

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="服务器的真实响应，渲染为图片。数据为模拟：其模拟链和 NEXUSWAVE-TEST 发出的心跳。" width="100%">
</p>

<p align="center"><em>服务器的真实响应，渲染为图片。数据为模拟：其模拟链和 NEXUSWAVE-TEST 发出的心跳。</em></p>

## 项目状态

🟢 已完成并验证 · 🟡 可用但有已知限制 · 🟠 部分完成或未验证 · 🔴 未完成

| 领域 | 状态 | 含义 |
|---|---|---|
| 软件 | 🟠 | 部分已编写：音频链状态、告警、读取令牌、账户和更新功能已编写，仅经过测试和仿真验证；其他计划功能尚未编写。 |
| 测试 | 🟠 | 使用合成数据和替身的自动化测试；未使用真实设备、真实代理或浏览器。 |
| 硬件 | 🔴 | 尚未在真实硬件上运行。 |
| 文档 | 🟠 | 八种语言的 README 和初步说明，将随代码扩充。 |

## 计划范围

- 通过 HTTP 和 MQTT 登记节点与状态
- 通过 WebSocket 推送实时事件
- 可选账户：角色、双重验证、审计日志和加密备份

## 架构

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - 架构" width="100%">
</p>

主要组成部分: Contract validation, Node registry, Live events.

## 仓库结构

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - 仓库结构" width="100%">
</p>

## 快速开始

克隆仓库后运行检查和测试（需要 Python 3.11 或更高版本；其他工具取决于仓库所用语言）：

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## 基本规则

- 本仓库内容未在真实硬件上验证；结果来自文档、测试或模拟器。
- 关键保护由物理电路或独立控制器实现，任何角色或命令都不能取代；每个节点保持本地自治。
- 台架试验请使用假负载或不接射频级，并遵守所在国家的法律。

## 相关仓库

**NEXUSWAVE** 由相互独立的仓库组成。每个仓库有自己的版本、测试和 README，完整列表如下：

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - NEXUSWAVE 的文档、品牌与 README 生成器
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - NEXUSWAVE 的共享契约、模型与模式
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - NEXUSWAVE 带版本的 HTTP、WebSocket 与 MQTT 契约
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - NEXUSWAVE API 的客户端库
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - NEXUSWAVE 的模拟器、一致性向量与测试台
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - 可复用的 DSP 算法与 MPX、RDS 引擎
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - NEXUSWAVE 节点的通用嵌入式软件
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - IP 音频到立体声 MPX 与 RDS
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - RDS 生成节点
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - 音频处理与音源冗余节点
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - 音频、MPX 与 RDS 监测分析节点
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - 发射机遥测、告警与授权控制
* **NEXUSWAVE-SERVER** (本仓库) - NEXUSWAVE 的 API 服务器
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - 传输、发现与安全通信
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - 服务器的遥测与告警服务
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - 共享网页组件与设计规则
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - NEXUSWAVE 网页控制台
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - 本地操作触摸屏
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - 电子、结构与模拟 MPX 链路
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - 测试、诊断与维护工具
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - 在计算机上安装和更新 NEXUSWAVE
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Android 远程操作与监控
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - 在 iPhone 上远程操作和监控
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Wear OS 手表上的状态与告警

## 👤 作者

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## 许可证

GPL-3.0-or-later。见 [LICENSE](LICENSE)。复用第三方代码前请检查其许可证。
