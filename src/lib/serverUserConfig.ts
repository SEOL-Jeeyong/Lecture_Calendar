import fs from "fs/promises";
import path from "path";

export interface ArrivalBufferRule {
  minMinutes: number; // 이동시간 시작(이상)
  maxMinutes: number | null; // 이동시간 끝(미만, null이면 무제한)
  bufferMinutes: number; // 강의 시작 몇 분 전 도착
}

// 이동시간 구간별 기본 도착 여유시간 규칙 (서버 독립 정의)
export const DEFAULT_ARRIVAL_BUFFER_RULES: ArrivalBufferRule[] = [
  { minMinutes: 0, maxMinutes: 10, bufferMinutes: 20 },
  { minMinutes: 10, maxMinutes: 30, bufferMinutes: 30 },
  { minMinutes: 30, maxMinutes: 60, bufferMinutes: 40 },
  { minMinutes: 60, maxMinutes: 90, bufferMinutes: 50 },
  { minMinutes: 90, maxMinutes: 120, bufferMinutes: 60 },
  { minMinutes: 120, maxMinutes: 150, bufferMinutes: 70 },
  { minMinutes: 150, maxMinutes: null, bufferMinutes: 80 },
];

/**
 * 사용자가 입력/붙여넣기한 Gemini API 키 정제 헬퍼 (서버 독립 정의)
 */
export function normalizeGeminiApiKey(rawKey?: string | null): string {
  if (!rawKey) return "";
  let cleaned = rawKey
    .trim()
    .replace(/^GEMINI_API_KEY\s*=\s*/i, "")
    .replace(/^["']+|["']+$/g, "")
    .trim();

  // 1) 최신 Google AI Studio 키 패턴 (AQ. 로 시작)
  const aqMatch = cleaned.match(/AQ\.[0-9A-Za-z_.-]+/);
  if (aqMatch) return aqMatch[0];

  // 2) Google AI Studio 클래식 API 키 패턴(AIza로 시작하는 39자 토큰)
  const aizaMatch = cleaned.match(/AIza[0-9A-Za-z_-]{35}/);
  if (aizaMatch) return aizaMatch[0];

  return cleaned.replace(/\s+/g, "");
}

export interface UserConfigFileData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules: ArrivalBufferRule[];
  tempOriginAddress?: string; // 오늘 하루 임시 출발지 주소
  tempOriginDate?: string;    // 오늘 하루 임시 출발지 적용 KST 날짜 (YYYY-MM-DD)
  updatedAt?: string;
}

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE_PATH = path.join(DATA_DIR, "user_settings.json");

/**
 * 단 하나의 표준 사용자 설정 파일(data/user_settings.json) 읽기
 */
export async function getServerUserConfig(): Promise<UserConfigFileData> {
  try {
    const raw = await fs.readFile(SETTINGS_FILE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      originAddress: typeof parsed.originAddress === "string" ? parsed.originAddress.trim() : "",
      tmapApiKey: typeof parsed.tmapApiKey === "string" ? parsed.tmapApiKey.trim() : "",
      geminiApiKey: normalizeGeminiApiKey(parsed.geminiApiKey || ""),
      arrivalBufferRules:
        Array.isArray(parsed.arrivalBufferRules) && parsed.arrivalBufferRules.length > 0
          ? parsed.arrivalBufferRules
          : DEFAULT_ARRIVAL_BUFFER_RULES,
      tempOriginAddress: typeof parsed.tempOriginAddress === "string" ? parsed.tempOriginAddress.trim() : "",
      tempOriginDate: typeof parsed.tempOriginDate === "string" ? parsed.tempOriginDate.trim() : "",
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return {
      originAddress: "",
      tmapApiKey: "",
      geminiApiKey: "",
      arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
      tempOriginAddress: "",
      tempOriginDate: "",
      updatedAt: new Date().toISOString(),
    };
  }
}

/**
 * 단 하나의 표준 사용자 설정 파일(data/user_settings.json) 저장
 */
export async function saveServerUserConfig(data: Partial<UserConfigFileData>): Promise<UserConfigFileData> {
  const current = await getServerUserConfig();
  const updated: UserConfigFileData = {
    originAddress: typeof data.originAddress === "string" && data.originAddress.trim()
      ? data.originAddress.trim()
      : current.originAddress,
    tmapApiKey: typeof data.tmapApiKey === "string" && data.tmapApiKey.trim()
      ? data.tmapApiKey.trim()
      : current.tmapApiKey,
    geminiApiKey: typeof data.geminiApiKey === "string"
      ? (data.geminiApiKey.trim() ? normalizeGeminiApiKey(data.geminiApiKey) : (data as any).explicitDeleteGemini ? "" : current.geminiApiKey)
      : current.geminiApiKey,
    arrivalBufferRules: Array.isArray(data.arrivalBufferRules) && data.arrivalBufferRules.length > 0
      ? data.arrivalBufferRules
      : current.arrivalBufferRules,
    tempOriginAddress: typeof data.tempOriginAddress === "string"
      ? data.tempOriginAddress.trim()
      : current.tempOriginAddress || "",
    tempOriginDate: typeof data.tempOriginDate === "string"
      ? data.tempOriginDate.trim()
      : current.tempOriginDate || "",
    updatedAt: new Date().toISOString(),
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");
  return updated;
}
