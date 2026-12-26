// NEXUSWAVE-SERVER - the words of the alarms in the eight languages, for the screens that have no words of their own for them.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// The titles of the codes that the catalogue of NEXUSWAVE-CORE does not list yet, and the fixed sentences that the nodes
// and this server write as the message of an alarm. A message that is not one of them is never changed.

export const LANGUAGES = ["en", "es", "de", "fr", "it", "ja", "zh", "pt"] as const;
export type Language = (typeof LANGUAGES)[number];
export const isLanguage = (value: unknown): value is Language => (LANGUAGES as readonly unknown[]).includes(value);

/** The mark that ends the message of an alarm of simulated readings (NEXUSWAVE-CORE). */
export const SIMULATED_MARK = "[simulated]";

export interface CodeText {
  title: string;
  action: string;
}

export const CODE_TEXTS: Record<string, Record<Language, CodeText>> = {
  rds_emergency_warning: {
    en: { title: "RDS emergency warning held by the node", action: "Check that it is meant. End it at the node or in the RDS settings when it is over." },
    es: { title: "Aviso de emergencia RDS activo en el nodo", action: "Compruebe que es intencionado. Finalícelo en el nodo o en los ajustes RDS cuando termine." },
    de: { title: "RDS-Notfallwarnung im Knoten aktiv", action: "Prüfen Sie, ob sie beabsichtigt ist. Beenden Sie sie am Knoten oder in den RDS-Einstellungen." },
    fr: { title: "Alerte d'urgence RDS active dans le nœud", action: "Vérifiez qu'elle est voulue. Terminez-la sur le nœud ou dans les réglages RDS." },
    it: { title: "Avviso di emergenza RDS attivo nel nodo", action: "Controllare che sia voluto. Terminarlo sul nodo o nelle impostazioni RDS." },
    ja: { title: "ノードで RDS 緊急警報が有効", action: "意図したものか確認してください。終了後はノードまたは RDS 設定で解除してください。" },
    zh: { title: "节点上 RDS 紧急警报处于启用状态", action: "请确认是否有意启用。结束后请在节点或 RDS 设置中关闭。" },
    pt: { title: "Aviso de emergência RDS ativo no nó", action: "Confirme que é intencional. Termine-o no nó ou nas definições RDS quando acabar." },
  },
  audio_stream_lost: {
    en: { title: "Network audio stopped arriving", action: "Check the sender of the stream and the network." },
    es: { title: "El audio de red ha dejado de llegar", action: "Revise el emisor del flujo y la red." },
    de: { title: "Netzwerkaudio kommt nicht mehr an", action: "Prüfen Sie die Quelle des Stroms und das Netzwerk." },
    fr: { title: "L'audio réseau n'arrive plus", action: "Vérifiez l'émetteur du flux et le réseau." },
    it: { title: "L'audio di rete non arriva più", action: "Controllare il mittente del flusso e la rete." },
    ja: { title: "ネットワーク音声が届かなくなりました", action: "ストリームの送信元とネットワークを確認してください。" },
    zh: { title: "网络音频已停止到达", action: "请检查音频流发送端和网络。" },
    pt: { title: "O áudio de rede deixou de chegar", action: "Verifique o emissor do fluxo e a rede." },
  },
  audio_path_a_down: {
    en: { title: "Network audio path A is down", action: "Check the cable, port and switch of path A." },
    es: { title: "Camino A del audio de red caído", action: "Revise el cable, el puerto y el conmutador del camino A." },
    de: { title: "Netzwerkpfad A des Audios ausgefallen", action: "Prüfen Sie Kabel, Port und Switch von Pfad A." },
    fr: { title: "Chemin audio réseau A coupé", action: "Vérifiez le câble, le port et le commutateur du chemin A." },
    it: { title: "Percorso audio di rete A interrotto", action: "Controllare cavo, porta e switch del percorso A." },
    ja: { title: "ネットワーク音声の経路 A が停止", action: "経路 A のケーブル、ポート、スイッチを確認してください。" },
    zh: { title: "网络音频路径 A 中断", action: "请检查路径 A 的网线、端口和交换机。" },
    pt: { title: "Caminho A do áudio de rede em baixo", action: "Verifique o cabo, a porta e o comutador do caminho A." },
  },
  audio_path_b_down: {
    en: { title: "Network audio path B is down", action: "Check the cable, port and switch of path B." },
    es: { title: "Camino B del audio de red caído", action: "Revise el cable, el puerto y el conmutador del camino B." },
    de: { title: "Netzwerkpfad B des Audios ausgefallen", action: "Prüfen Sie Kabel, Port und Switch von Pfad B." },
    fr: { title: "Chemin audio réseau B coupé", action: "Vérifiez le câble, le port et le commutateur du chemin B." },
    it: { title: "Percorso audio di rete B interrotto", action: "Controllare cavo, porta e switch del percorso B." },
    ja: { title: "ネットワーク音声の経路 B が停止", action: "経路 B のケーブル、ポート、スイッチを確認してください。" },
    zh: { title: "网络音频路径 B 中断", action: "请检查路径 B 的网线、端口和交换机。" },
    pt: { title: "Caminho B do áudio de rede em baixo", action: "Verifique o cabo, a porta e o comutador do caminho B." },
  },
};

/** By the English sentence; each list is in the order of the languages after English. */
const SENTENCES: Record<string, string[]> = {
  "Emergency warning in the RDS settings of the node; the subcarrier is not generated": [
    "Aviso de emergencia en los ajustes RDS del nodo; la subportadora no se genera",
    "Notfallwarnung in den RDS-Einstellungen des Knotens; der Unterträger wird nicht erzeugt",
    "Alerte d'urgence dans les réglages RDS du nœud ; la sous-porteuse n'est pas générée",
    "Avviso di emergenza nelle impostazioni RDS del nodo; la sottoportante non è generata",
    "ノードの RDS 設定に緊急警報があります。副搬送波は生成されません",
    "节点的 RDS 设置中有紧急警报；副载波未生成",
    "Aviso de emergência nas definições RDS do nó; a subportadora não é gerada",
  ],
  "Test of the emergency warning in the RDS settings of the node; the subcarrier is not generated": [
    "Prueba del aviso de emergencia en los ajustes RDS del nodo; la subportadora no se genera",
    "Test der Notfallwarnung in den RDS-Einstellungen des Knotens; der Unterträger wird nicht erzeugt",
    "Test de l'alerte d'urgence dans les réglages RDS du nœud ; la sous-porteuse n'est pas générée",
    "Prova dell'avviso di emergenza nelle impostazioni RDS del nodo; la sottoportante non è generata",
    "ノードの RDS 設定で緊急警報の試験中です。副搬送波は生成されません",
    "节点的 RDS 设置中正在测试紧急警报；副载波未生成",
    "Teste do aviso de emergência nas definições RDS do nó; a subportadora não é gerada",
  ],
  "the network audio stopped arriving": [
    "el audio de red ha dejado de llegar",
    "das Netzwerkaudio kommt nicht mehr an",
    "l'audio réseau n'arrive plus",
    "l'audio di rete non arriva più",
    "ネットワーク音声が届かなくなりました",
    "网络音频已停止到达",
    "o áudio de rede deixou de chegar",
  ],
  "no packets on network path A": [
    "no llegan paquetes por el camino de red A",
    "keine Pakete auf Netzwerkpfad A",
    "aucun paquet sur le chemin réseau A",
    "nessun pacchetto sul percorso di rete A",
    "ネットワーク経路 A にパケットがありません",
    "网络路径 A 上没有数据包",
    "sem pacotes no caminho de rede A",
  ],
  "no packets on network path B": [
    "no llegan paquetes por el camino de red B",
    "keine Pakete auf Netzwerkpfad B",
    "aucun paquet sur le chemin réseau B",
    "nessun pacchetto sul percorso di rete B",
    "ネットワーク経路 B にパケットがありません",
    "网络路径 B 上没有数据包",
    "sem pacotes no caminho de rede B",
  ],
  "no packets on path A": [
    "no llegan paquetes por el camino A",
    "keine Pakete auf Pfad A",
    "aucun paquet sur le chemin A",
    "nessun pacchetto sul percorso A",
    "経路 A にパケットがありません",
    "路径 A 上没有数据包",
    "sem pacotes no caminho A",
  ],
  "no packets on path B": [
    "no llegan paquetes por el camino B",
    "keine Pakete auf Pfad B",
    "aucun paquet sur le chemin B",
    "nessun pacchetto sul percorso B",
    "経路 B にパケットがありません",
    "路径 B 上没有数据包",
    "sem pacotes no caminho B",
  ],
  "no packets on path A and B": [
    "no llegan paquetes por el camino A y B",
    "keine Pakete auf Pfad A und B",
    "aucun paquet sur le chemin A et B",
    "nessun pacchetto sul percorso A e B",
    "経路 A と B にパケットがありません",
    "路径 A 和 B 上没有数据包",
    "sem pacotes no caminho A e B",
  ],
};

/** The title and action of a code this server has words for, or null. */
export const codeText = (code: string, language: Language): CodeText | null =>
  Object.hasOwn(CODE_TEXTS, code) ? CODE_TEXTS[code][language] : null;

/** A message without its simulated mark, and whether it had one. Some nodes write it as `Simulated: ` in front. */
export function splitSimulated(message: string): { text: string; simulated: boolean } {
  let text = message.trim();
  let simulated = false;
  const lead = /^simulated:\s*/i.exec(text);
  if (lead !== null) {
    text = text.slice(lead[0].length);
    simulated = true;
  }
  for (const mark of [SIMULATED_MARK, "(simulated)"]) {
    if (!text.endsWith(mark)) continue;
    text = text.slice(0, -mark.length).trim();
    simulated = true;
  }
  return { text, simulated };
}

/** The message with the one mark at its end, cut so that it stays within the 256 characters of the contract. */
export function markSimulated(text: string): string {
  if (text === "") return SIMULATED_MARK;
  return `${text.slice(0, 256 - SIMULATED_MARK.length - 1).trimEnd()} ${SIMULATED_MARK}`;
}

/** The message in a language when it is one of the sentences known here; as it was written when it is not. */
export function translateMessage(message: string, language: Language): string {
  const { text, simulated } = splitSimulated(message);
  const at = LANGUAGES.indexOf(language) - 1;
  if (at < 0 || !Object.hasOwn(SENTENCES, text)) return message;
  return simulated ? markSimulated(SENTENCES[text][at]) : SENTENCES[text][at];
}
