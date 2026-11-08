import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";
import {
  DEFAULT_ORIGIN_ADDRESS,
  DEFAULT_TMAP_API_KEY,
  DEFAULT_ARRIVAL_BUFFER_RULES,
  normalizeGeminiApiKey,
  isValidGeminiApiKey,
  ArrivalBufferRule,
} from "@/lib/traffic";

// Next.js 정적 캐싱 방지 (항상 최신 data/user_settings.json 내용을 반환)
export const dynamic = "force-dynamic";

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE_PATH = path.join(DATA_DIR, "user_settings.json");
const TMP_SETTINGS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_user_settings.json");
const ENV_LOCAL_PATH = path.join(process.cwd(), ".env.local");

export interface UserConfigFileData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules: ArrivalBufferRule[];
  updatedAt?: string;
}

const DEFAULT_USER_CONFIG: UserConfigFileData = {
  originAddress: DEFAULT_ORIGIN_ADDRESS,
  tmapApiKey: process.env.TMAP_API_KEY || DEFAULT_TMAP_API_KEY,
  geminiApiKey: normalizeGeminiApiKey(process.env.GEMINI_API_KEY || ""),
  arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
};

/**
 * .env.local 파일에서 키-값 추출
 */
async function readEnvLocalKey(keyName: string): Promise<string> {
  try {
    const content = await fs.readFile(ENV_LOCAL_PATH, "utf-8");
    const regex = new RegExp(`^${keyName}\\s*=\\s*(.*)$`, "m");
    const match = content.match(regex);
    if (match && match[1]) {
      return match[1].trim().replace(/^["']+|["']+$/g, "");
    }
  } catch {
    // 파일이 없거나 읽기 실패 시 무시
  }
  return "";
}

/**
 * .env.local 파일에 키-값 안전하게 저장/갱신
 */
async function writeEnvLocalKey(keyName: string, value: string): Promise<void> {
  try {
    let content = "";
    try {
      content = await fs.readFile(ENV_LOCAL_PATH, "utf-8");
    } catch {
      content = "";
    }

    const regex = new RegExp(`^${keyName}=.*$`, "m");
    if (regex.test(content)) {
      content = content.replace(regex, `${keyName}=${value}`);
    } else {
      content = (content ? content.trimEnd() + "\n" : "") + `${keyName}=${value}\n`;
    }
    await fs.writeFile(ENV_LOCAL_PATH, content, "utf-8");
  } catch (err) {
    console.warn(`[user-config] .env.local ${keyName} 기록 생략:`, err);
  }
}

/**
 * 사용자 설정 파일 읽기 (다중 저장소 복구 + 자가 치유 Self-Healing)
 */
async function readSettingsFile(): Promise<UserConfigFileData> {
  let fileConfig: Partial<UserConfigFileData> = {};
  let tmpConfig: Partial<UserConfigFileData> = {};

  // 1. 프로젝트 폴더 내 data/user_settings.json 읽기
  try {
    const raw = await fs.readFile(SETTINGS_FILE_PATH, "utf-8");
    fileConfig = JSON.parse(raw);
  } catch {
    // 파일이 없으면 기본값으로 생성 시도
  }

  // 2. 임시 저장소(/tmp) 폴백 읽기
  try {
    const tmpRaw = await fs.readFile(TMP_SETTINGS_FILE_PATH, "utf-8");
    tmpConfig = JSON.parse(tmpRaw);
  } catch {
    // 무시
  }

  // 3. .env.local 및 환경변수 읽기
  const envLocalGemini = await readEnvLocalKey("GEMINI_API_KEY");
  const envLocalTmap = await readEnvLocalKey("TMAP_API_KEY");

  // Gemini API 키 우선순위 탐색 (유효한 키 우선 채택)
  const candidateKeys = [
    normalizeGeminiApiKey(fileConfig.geminiApiKey),
    normalizeGeminiApiKey(tmpConfig.geminiApiKey),
    normalizeGeminiApiKey(envLocalGemini),
    normalizeGeminiApiKey(process.env.GEMINI_API_KEY || ""),
  ].filter(Boolean);

  const bestGeminiKey =
    candidateKeys.find((k) => isValidGeminiApiKey(k)) ||
    candidateKeys[0] ||
    "";

  // T맵 API 키 탐색
  const bestTmapKey =
    (typeof fileConfig.tmapApiKey === "string" && fileConfig.tmapApiKey.trim()) ||
    (typeof tmpConfig.tmapApiKey === "string" && tmpConfig.tmapApiKey.trim()) ||
    envLocalTmap.trim() ||
    DEFAULT_USER_CONFIG.tmapApiKey;

  // 출발지 주소 탐색
  const bestOrigin =
    (typeof fileConfig.originAddress === "string" && fileConfig.originAddress.trim()) ||
    (typeof tmpConfig.originAddress === "string" && tmpConfig.originAddress.trim()) ||
    DEFAULT_USER_CONFIG.originAddress;

  const merged: UserConfigFileData = {
    originAddress: bestOrigin,
    tmapApiKey: bestTmapKey,
    geminiApiKey: bestGeminiKey,
    arrivalBufferRules: Array.isArray(fileConfig.arrivalBufferRules) && fileConfig.arrivalBufferRules.length > 0
      ? fileConfig.arrivalBufferRules
      : Array.isArray(tmpConfig.arrivalBufferRules) && tmpConfig.arrivalBufferRules.length > 0
      ? tmpConfig.arrivalBufferRules
      : DEFAULT_USER_CONFIG.arrivalBufferRules,
    updatedAt: fileConfig.updatedAt || tmpConfig.updatedAt || new Date().toISOString(),
  };

  // 🔄 Self-Healing: 만약 파일이나 tmp에 키가 누락되었거나 비어있던 경우, 자동으로 최신 복원값을 저장하여 고착화
  const fileNeedsHealing = !fileConfig.geminiApiKey && Boolean(bestGeminiKey);
  const tmpNeedsHealing = !tmpConfig.geminiApiKey && Boolean(bestGeminiKey);

  if (fileNeedsHealing || tmpNeedsHealing) {
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(merged, null, 2), "utf-8");
    } catch {}

    try {
      await fs.writeFile(TMP_SETTINGS_FILE_PATH, JSON.stringify(merged, null, 2), "utf-8");
    } catch {}

    if (bestGeminiKey) {
      await writeEnvLocalKey("GEMINI_API_KEY", bestGeminiKey);
    }
  }

  return merged;
}

/**
 * 프로젝트 폴더(data/user_settings.json)에 저장된 사용자 설정 및 API 키 조회
 */
export async function GET() {
  try {
    const config = await readSettingsFile();
    return NextResponse.json(
      { success: true, config },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("사용자 설정 JSON 로드 실패:", error);
    return NextResponse.json(
      { success: false, config: DEFAULT_USER_CONFIG, error: String(error) },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}

/**
 * 사용자 설정 및 API 키를 프로젝트 폴더(data/user_settings.json)에 영구 저장
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const current = await readSettingsFile();

    const incomingGemini = typeof body.geminiApiKey === "string" ? normalizeGeminiApiKey(body.geminiApiKey) : undefined;
    const isExplicitDelete = body.explicitDeleteGemini === true;

    // Gemini API 키 결정 (의도치 않은 빈 값에 의한 덮어쓰기 유실 원천 차단)
    let finalGeminiKey = current.geminiApiKey;
    if (incomingGemini !== undefined) {
      if (incomingGemini) {
        finalGeminiKey = incomingGemini;
      } else if (isExplicitDelete) {
        finalGeminiKey = "";
      }
      // incomingGemini가 빈 문자열이지만 isExplicitDelete가 아닌 경우: 기존 키(current.geminiApiKey) 보존
    }

    const updated: UserConfigFileData = {
      originAddress:
        typeof body.originAddress === "string" && body.originAddress.trim()
          ? body.originAddress.trim()
          : current.originAddress || DEFAULT_ORIGIN_ADDRESS,
      tmapApiKey:
        typeof body.tmapApiKey === "string" && body.tmapApiKey.trim()
          ? body.tmapApiKey.trim()
          : current.tmapApiKey || DEFAULT_TMAP_API_KEY,
      geminiApiKey: finalGeminiKey,
      arrivalBufferRules: Array.isArray(body.arrivalBufferRules) && body.arrivalBufferRules.length > 0
        ? body.arrivalBufferRules
        : current.arrivalBufferRules,
      updatedAt: new Date().toISOString(),
    };

    // 1. 로컬 프로젝트 폴더 data/user_settings.json에 저장
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");
    } catch {
      // 읽기 전용 환경에서는 생략
    }

    // 2. 프로젝트 루트의 .env.local 파일 내 GEMINI_API_KEY도 동시 보관
    if (updated.geminiApiKey) {
      await writeEnvLocalKey("GEMINI_API_KEY", updated.geminiApiKey);
    } else if (isExplicitDelete) {
      await writeEnvLocalKey("GEMINI_API_KEY", "");
    }

    // 3. 임시 저장소(/tmp)에도 안전 동기화
    try {
      await fs.writeFile(TMP_SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");
    } catch {
      // 무시
    }

    return NextResponse.json(
      { success: true, config: updated },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("사용자 설정 JSON 저장 실패:", error);
    return NextResponse.json(
      { success: false, message: "사용자 설정 JSON 저장에 실패했습니다.", error: String(error) },
      { status: 500 }
    );
  }
}
