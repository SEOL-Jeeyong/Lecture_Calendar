import fs from "fs/promises";
import path from "path";
import { normalizeGeminiApiKey, ArrivalBufferRule, DEFAULT_ARRIVAL_BUFFER_RULES } from "@/lib/traffic";

export interface UserConfigFileData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules: ArrivalBufferRule[];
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
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return {
      originAddress: "",
      tmapApiKey: "",
      geminiApiKey: "",
      arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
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
    updatedAt: new Date().toISOString(),
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");
  return updated;
}
