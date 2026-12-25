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
  <b>日本語</b> |
  <a href="README_zho.md">简体中文</a> |
  <a href="README_por.md">Português</a>
</p>

### NEXUSWAVEのAPIサーバー

<p align="center">
  <img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0284c7.svg" alt="License">
  <img src="https://img.shields.io/badge/Version-0.0.8-1d4ed8.svg" alt="Version">
  <img src="https://img.shields.io/badge/Maturity-scaffolding-94a3b8.svg" alt="Maturity">
</p>

---

**現状:** バージョン 0.0.8。現時点では、オーディオチェーンの最初の部分、任意のアカウント、既定で無効の更新機能があります。自動テストとシミュレーションでのみ確認しています。以下のその他の機能は計画段階です。実機では何も試していません。

| | |
|---|---|
| テスト | 271 (`node --test`) |

## 概要

NEXUSWAVEは、アナログFM放送を生成、処理、配信、監視、制御するためのノード、サブシステム、ツールからなるモジュール式プラットフォームです。MPXベースバンドを扱い、RFの生成や増幅は行いません。

APIを公開し、ノードの状態を保持し、HTTP、WebSocket、MQTTでクライアントを調整します。放送の単一障害点にはならず、各ノードは単独で動き続けます。現状は健全性と情報のルート、ノード登録、メッセージ検証、任意で使えるアカウント、既定で無効の更新機能です。 各ノードのオーディオチェーンの状態を返す GET /api/v1/chain も提供します。ノードがMQTTで公開する内容、または要求時には模擬ノードから供給されます。実機での測定は行っていません。データフォルダーを指定すると、ノード一覧は再起動後も保持され、アカウント（管理者、技術者、操作者、閲覧者）、セッション、既定で無効の二要素認証、監査ログ、暗号化されたバックアップと復元を利用できます。読み取りトークンと閲覧時のログインは任意で、サーバー自体では既定で無効です。インストーラーは閲覧時のログインを有効にします。GitHubのリリースまたは署名付きパッケージから自身とStudioを更新できますが、どちらの方法も既定で無効で、管理者専用です。これらは実機では実行していません。docs/ACCOUNTS.md、docs/UPDATES.md、CHANGELOG.md を参照してください。ノードやサービスが送るアラームを確認操作付きで保持し、MQTTでノードに命令を送って期限内のACKまたはNACKを待つこともできます（RFをオンにするには確認が必要）。放送局のRDS設定をRDSノードへ送ることもできます。代替オブジェクトでのみ確認しており、実際のノードに命令が届いたことはありません。ノードの測定値の履歴（各刻みの最小値・平均値・最大値）を保存して提供します。既定で 24 時間分が有効で、シミュレーション値には印が付きます。作り物とシミュレーションの値でのみ試しています。主系・予備系チェーンのルートにも応答しますが、対象はシミュレートされたチェーンのみです。命令は系を選ぶだけで、RF をオンにすることはありません。シミュレーションでは、ノードの RDS ライブテキスト（放送局名とラジオテキストの切り替え、外部ソースのデータ、週間タイムテーブル）、送信機の出力タイムテーブル、どのソースとプロファイルがなぜ選ばれたかの送出ログもあります。履歴の保存期間は稼働中に最大 720 時間まで変更できます。ライブテキストと出力タイムテーブルは有効にするまでオフで、ノードへのレベル送信は別のスイッチで既定はオフであり、RF をオンにすることはありません。実際のノードや受信機では試していません。故障、インターロックの開放、ミュートがあると出力レベルはゼロに保たれます。サーバーは送信機ノードの読み値も受け取り、ノードが報告した無音を記録します。模擬ノードでのみ確認しています。QRコードで電話をペアリングでき（管理者が発行する一回限り・有効5分のコードで、パスワードやトークンは含みません）、ローカルネットワークで検索するアプリに応答できます（UDP 18545、ローカルアドレスのみ）。どちらも出荷時はオフです。サーバーのユニットが証明書を受け取るようになる前に導入した環境では、QRコードに指紋が入るように deploy/install.sh をもう一度実行してください。実際のノードが報告する無音も記録します。RDSの交通情報（TMC）と緊急警報（EWS）も出荷時オフで備えています。警報や試験には管理者か技術者の権限と確認が必要で、放送ログに記録され、設定で変えない限り30分で終了します。自動テストと模擬ノードでのみ確認し、電話や受信機では確認していません。警報の終了はどのオペレーターでもできます。開始できるのは管理者か技術者で、管理者がサーバーのスイッチ（出荷時オフ）をオンにしている間はオペレーターも開始できます。上限は1～1440分、または無制限に設定できます。

## スクリーンショット

<p align="center">
  <img src="docs/screenshots/server-api.png" alt="サーバーの実際の応答を画像にしたものです。データは模擬です（サーバーの模擬チェーンと NEXUSWAVE-TEST のハートビート）。" width="100%">
</p>

<p align="center"><em>サーバーの実際の応答を画像にしたものです。データは模擬です（サーバーの模擬チェーンと NEXUSWAVE-TEST のハートビート）。</em></p>

## プロジェクトの状況

🟢 完了・検証済み · 🟡 既知の制限付きで動作 · 🟠 一部のみ、または未検証 · 🔴 未対応

| 項目 | 状態 | 意味 |
|---|---|---|
| ソフトウェア | 🟠 | 一部実装済み。オーディオチェーンの状態、アラーム、読み取りトークン、アカウント、更新は実装済みで、テストとシミュレーションでのみ確認しています。その他の予定機能は未実装です。 |
| テスト | 🟠 | 合成データと代替オブジェクトによる自動テスト。実機、実際のブローカー、ブラウザーでは未確認です。 |
| ハードウェア | 🔴 | 実機では何も動かしていません。 |
| ドキュメント | 🟠 | 8言語のREADMEと初期メモ。コードとともに拡充します。 |

## 予定する範囲

- HTTPとMQTTによるノード登録と状態
- WebSocketによるライブイベント
- 任意のアカウント（権限、二要素認証、監査ログ、暗号化バックアップ）

## アーキテクチャ

<p align="center">
  <img src="images/architecture.svg" alt="NEXUSWAVE-SERVER - アーキテクチャ" width="100%">
</p>

主な構成要素: Contract validation, Node registry, Live events.

## リポジトリの構成

<p align="center">
  <img src="images/repository-structure.svg" alt="NEXUSWAVE-SERVER - リポジトリの構成" width="100%">
</p>

## 使い始める

リポジトリをクローンし、検査とテストを実行します（Python 3.11以降。その他のツールはリポジトリの言語によります）。

```bash
git clone https://github.com/JuanenRac/NEXUSWAVE-SERVER.git
cd NEXUSWAVE-SERVER
python tools/nexuswave_ci_validate.py
python tools/nexuswave_project_tool.py build-test .
```

## 基本ルール

- ここにあるものは実機で検証していません。結果は文書、テスト、シミュレーターによるものです。
- 重要な保護は物理回路か独立した制御器が担い、どの権限やコマンドでも無効にできません。各ノードは自律性を保ちます。
- ベンチではダミーロードを使うかRF段を接続せず、国の法令を守ってください。

## 関連リポジトリ

**NEXUSWAVE** は独立したリポジトリで構成されています。それぞれに固有のバージョン、テスト、README があります。全体は次のとおりです。

* **[NEXUSWAVE-DOCS](https://github.com/JuanenRac/NEXUSWAVE-DOCS)** - NEXUSWAVEのドキュメント、ブランド、README生成ツール
* **[NEXUSWAVE-CORE](https://github.com/JuanenRac/NEXUSWAVE-CORE)** - NEXUSWAVEの共有コントラクト、モデル、スキーマ
* **[NEXUSWAVE-API](https://github.com/JuanenRac/NEXUSWAVE-API)** - NEXUSWAVEのバージョン管理されたHTTP、WebSocket、MQTTの契約
* **[NEXUSWAVE-SDK](https://github.com/JuanenRac/NEXUSWAVE-SDK)** - NEXUSWAVE APIのクライアントライブラリ
* **[NEXUSWAVE-TEST](https://github.com/JuanenRac/NEXUSWAVE-TEST)** - NEXUSWAVEのシミュレーター、適合ベクトル、試験ベンチ
* **[NEXUSWAVE-AUDIO-DSP](https://github.com/JuanenRac/NEXUSWAVE-AUDIO-DSP)** - 再利用可能なDSPアルゴリズムとMPX・RDSエンジン
* **[NEXUSWAVE-FIRMWARE](https://github.com/JuanenRac/NEXUSWAVE-FIRMWARE)** - NEXUSWAVEノード共通の組み込みソフトウェア
* **[NEXUSWAVE-NODE-IP-MPX](https://github.com/JuanenRac/NEXUSWAVE-NODE-IP-MPX)** - IP音声からステレオMPXとRDSへ
* **[NEXUSWAVE-NODE-RDS](https://github.com/JuanenRac/NEXUSWAVE-NODE-RDS)** - RDS生成ノード
* **[NEXUSWAVE-NODE-AUDIO-PROCESSOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-AUDIO-PROCESSOR)** - 音声処理と音源冗長化のノード
* **[NEXUSWAVE-NODE-MONITOR](https://github.com/JuanenRac/NEXUSWAVE-NODE-MONITOR)** - 音声・MPX・RDSのモニター兼アナライザー
* **[NEXUSWAVE-NODE-TRANSMITTER-CONTROL](https://github.com/JuanenRac/NEXUSWAVE-NODE-TRANSMITTER-CONTROL)** - 送信機のテレメトリ、アラーム、権限付き制御
* **NEXUSWAVE-SERVER** (このリポジトリ) - NEXUSWAVEのAPIサーバー
* **[NEXUSWAVE-NETWORK](https://github.com/JuanenRac/NEXUSWAVE-NETWORK)** - 転送、検出、安全な通信
* **[NEXUSWAVE-MONITORING](https://github.com/JuanenRac/NEXUSWAVE-MONITORING)** - サーバーのテレメトリ・アラームサービス
* **[NEXUSWAVE-UI](https://github.com/JuanenRac/NEXUSWAVE-UI)** - 共有Webコンポーネントとデザイン規則
* **[NEXUSWAVE-STUDIO](https://github.com/JuanenRac/NEXUSWAVE-STUDIO)** - NEXUSWAVEのWebコンソール
* **[NEXUSWAVE-HMI-LOCAL](https://github.com/JuanenRac/NEXUSWAVE-HMI-LOCAL)** - 操作用のローカルタッチスクリーン
* **[NEXUSWAVE-HARDWARE](https://github.com/JuanenRac/NEXUSWAVE-HARDWARE)** - 電子回路、機構、アナログMPX系
* **[NEXUSWAVE-TOOLS](https://github.com/JuanenRac/NEXUSWAVE-TOOLS)** - 試験・診断・保守のユーティリティ
* **[NEXUSWAVE-UPDATER](https://github.com/JuanenRac/NEXUSWAVE-UPDATER)** - コンピューターで NEXUSWAVE を導入・更新
* **[NEXUSWAVE-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-ANDROID)** - Androidでの遠隔操作と監視
* **[NEXUSWAVE-IOS](https://github.com/JuanenRac/NEXUSWAVE-IOS)** - iPhone での遠隔操作と監視
* **[NEXUSWAVE-WATCH-ANDROID](https://github.com/JuanenRac/NEXUSWAVE-WATCH-ANDROID)** - Wear OSウォッチでの状態とアラーム

## 👤 作者

**JuanenRac (Electro Hobby 3D)** · electrohobby3d@gmail.com

## ライセンス

GPL-3.0-or-later。[LICENSE](LICENSE)を参照。第三者のコードを再利用する前にライセンスを確認してください。
