import type { ArrivalBufferRule } from "./traffic";

export interface QrImportConfig {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules?: ArrivalBufferRule[];
}

/** Decode data only: never navigate to or fetch the scanned URL. */
export function parseQrSyncText(text: string): QrImportConfig {
  if (text.length > 20000) throw new Error("QR 코드의 설정 정보가 너무 큽니다.");
  let hash: string;
  try {
    const url = new URL(text.trim());
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    hash = url.hash;
  } catch { throw new Error("이 앱에서 생성한 기본정보 전송 QR 코드를 선택해 주세요."); }
  const encoded = new URLSearchParams(hash.slice(1)).get("sync_config");
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("기본정보 전송용 QR 코드가 아닙니다.");
  let data: Record<string, unknown>;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), c => c.charCodeAt(0));
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  } catch { throw new Error("QR 코드의 설정 정보를 읽을 수 없습니다. 코드를 다시 생성해 주세요."); }
  const read = (key: string, limit: number) => {
    if (data[key] === undefined) return "";
    if (typeof data[key] !== "string" || (data[key] as string).length > limit) throw new Error("QR 코드의 설정 형식이 올바르지 않습니다.");
    return (data[key] as string).trim();
  };
  const config: QrImportConfig = { originAddress: read("originAddress", 1000), tmapApiKey: read("tmapApiKey", 512), geminiApiKey: read("geminiApiKey", 512) };
  if (!config.originAddress && !config.tmapApiKey && !config.geminiApiKey) throw new Error("QR 코드에 가져올 기본정보가 없습니다.");
  if (data.arrivalBufferRules !== undefined) {
    const rules = data.arrivalBufferRules;
    if (!Array.isArray(rules) || rules.length > 50 || !rules.every(rule => rule && typeof rule === "object" && Number.isFinite(rule.minMinutes) && rule.minMinutes >= 0 && (rule.maxMinutes === null || (Number.isFinite(rule.maxMinutes) && rule.maxMinutes > rule.minMinutes)) && Number.isFinite(rule.bufferMinutes) && rule.bufferMinutes >= 0)) throw new Error("QR 코드의 도착 여유시간 설정이 올바르지 않습니다.");
    config.arrivalBufferRules = rules.map(rule => ({ minMinutes: rule.minMinutes, maxMinutes: rule.maxMinutes, bufferMinutes: rule.bufferMinutes }));
  }
  return config;
}
