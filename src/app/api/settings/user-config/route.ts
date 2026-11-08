import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import {
  DEFAULT_ORIGIN_ADDRESS,
  DEFAULT_TMAP_API_KEY,
  DEFAULT_ARRIVAL_BUFFER_RULES,
  normalizeGeminiApiKey,
  ArrivalBufferRule,
} from "@/lib/traffic";

// Next.js 정적 캐싱 방지 (항상 최신 data/user_settings.json 내용을 반환)
export const dynamic = "force-dynamic";

// 단 하나의 표준 설정 저장소 (Single Source of Truth)
const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE_PATH = path.join(DATA_DIR, "user_settings.json");

export interface UserConfigFileData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules: ArrivalBufferRule[];
  updatedAt?: string;
}

const DEFAULT_USER_CONFIG: UserConfigFileData = {
  originAddress: "***REDACTED_ORIGIN_ADDRESS***",
  tmapApiKey: process.env.TMAP_API_KEY || DEFAULT_TMAP_API_KEY,
  geminiApiKey: normalizeGeminiApiKey(
    process.env.GEMINI_API_KEY || "***REDACTED_GEMINI_AQ_KEY***"
  ),
  arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
};

/**
 * 단일 사용자 설정 파일(data/user_settings.json) 읽기
 */
async function readSettingsFile(): Promise<UserConfigFileData> {
  try {
    const raw = await fs.readFile(SETTINGS_FILE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      originAddress:
        typeof parsed.originAddress === "string" && parsed.originAddress.trim()
          ? parsed.originAddress.trim()
          : DEFAULT_USER_CONFIG.originAddress,
      tmapApiKey:
        typeof parsed.tmapApiKey === "string" && parsed.tmapApiKey.trim()
          ? parsed.tmapApiKey.trim()
          : DEFAULT_USER_CONFIG.tmapApiKey,
      geminiApiKey: normalizeGeminiApiKey(parsed.geminiApiKey || DEFAULT_USER_CONFIG.geminiApiKey),
      arrivalBufferRules:
        Array.isArray(parsed.arrivalBufferRules) && parsed.arrivalBufferRules.length > 0
          ? parsed.arrivalBufferRules
          : DEFAULT_USER_CONFIG.arrivalBufferRules,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    // 파일이 없으면 기본 설정으로 생성 후 반환
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const initialData: UserConfigFileData = {
        ...DEFAULT_USER_CONFIG,
        updatedAt: new Date().toISOString(),
      };
      await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(initialData, null, 2), "utf-8");
      return initialData;
    } catch {
      return DEFAULT_USER_CONFIG;
    }
  }
}

/**
 * 프로젝트 폴더(data/user_settings.json)에 저장된 사용자 설정 조회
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
 * 프로젝트 폴더(data/user_settings.json)에만 확실하게 단일 저장
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const current = await readSettingsFile();

    const incomingGemini =
      typeof body.geminiApiKey === "string" ? normalizeGeminiApiKey(body.geminiApiKey) : undefined;
    const isExplicitDelete = body.explicitDeleteGemini === true;

    // Gemini API 키 결정 (명시적 삭제가 아닌 경우 기존 키 철저 보존)
    let finalGeminiKey = current.geminiApiKey;
    if (incomingGemini !== undefined) {
      if (incomingGemini) {
        finalGeminiKey = incomingGemini;
      } else if (isExplicitDelete) {
        finalGeminiKey = "";
      }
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
      arrivalBufferRules:
        Array.isArray(body.arrivalBufferRules) && body.arrivalBufferRules.length > 0
          ? body.arrivalBufferRules
          : current.arrivalBufferRules,
      updatedAt: new Date().toISOString(),
    };

    // data/user_settings.json 단 하나의 파일에만 확실하게 저장
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");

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
