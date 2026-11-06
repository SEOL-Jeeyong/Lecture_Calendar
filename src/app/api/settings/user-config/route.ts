import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";
import {
  DEFAULT_ORIGIN_ADDRESS,
  DEFAULT_TMAP_API_KEY,
  DEFAULT_ARRIVAL_BUFFER_RULES,
  normalizeGeminiApiKey,
  ArrivalBufferRule,
} from "@/lib/traffic";

// Next.js 정적 캐싱 방지 (항상 최신 data/user_settings.json 내용을 반환)
export const dynamic = "force-dynamic";

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE_PATH = path.join(DATA_DIR, "user_settings.json");
const TMP_SETTINGS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_user_settings.json");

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

async function readSettingsFile(): Promise<UserConfigFileData> {
  let fileConfig: Partial<UserConfigFileData> = {};
  let tmpConfig: Partial<UserConfigFileData> = {};

  // 1. 프로젝트 폴더 내 data/user_settings.json 읽기
  try {
    const raw = await fs.readFile(SETTINGS_FILE_PATH, "utf-8");
    fileConfig = JSON.parse(raw);
  } catch {
    // 파일이 없으면 기본값으로 생성 시도
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(
        SETTINGS_FILE_PATH,
        JSON.stringify(
          { ...DEFAULT_USER_CONFIG, updatedAt: new Date().toISOString() },
          null,
          2
        ),
        "utf-8"
      );
    } catch {
      // 읽기 전용 환경(서버리스 등)에서는 생략
    }
  }

  // 2. 임시 저장소(/tmp) 폴백 읽기
  try {
    const tmpRaw = await fs.readFile(TMP_SETTINGS_FILE_PATH, "utf-8");
    tmpConfig = JSON.parse(tmpRaw);
  } catch {
    // 무시
  }

  const merged: UserConfigFileData = {
    originAddress:
      (typeof tmpConfig.originAddress === "string" && tmpConfig.originAddress.trim()) ||
      (typeof fileConfig.originAddress === "string" && fileConfig.originAddress.trim()) ||
      DEFAULT_USER_CONFIG.originAddress,
    tmapApiKey:
      (typeof tmpConfig.tmapApiKey === "string" && tmpConfig.tmapApiKey.trim()) ||
      (typeof fileConfig.tmapApiKey === "string" && fileConfig.tmapApiKey.trim()) ||
      DEFAULT_USER_CONFIG.tmapApiKey,
    geminiApiKey: normalizeGeminiApiKey(
      (typeof tmpConfig.geminiApiKey === "string" && tmpConfig.geminiApiKey.trim()) ||
        (typeof fileConfig.geminiApiKey === "string" && fileConfig.geminiApiKey.trim()) ||
        DEFAULT_USER_CONFIG.geminiApiKey
    ),
    arrivalBufferRules: Array.isArray(tmpConfig.arrivalBufferRules)
      ? tmpConfig.arrivalBufferRules
      : Array.isArray(fileConfig.arrivalBufferRules)
      ? fileConfig.arrivalBufferRules
      : DEFAULT_USER_CONFIG.arrivalBufferRules,
    updatedAt: tmpConfig.updatedAt || fileConfig.updatedAt || new Date().toISOString(),
  };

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

    const updated: UserConfigFileData = {
      originAddress:
        typeof body.originAddress === "string" && body.originAddress.trim()
          ? body.originAddress.trim()
          : current.originAddress || DEFAULT_ORIGIN_ADDRESS,
      tmapApiKey:
        typeof body.tmapApiKey === "string"
          ? body.tmapApiKey.trim() || current.tmapApiKey
          : current.tmapApiKey || DEFAULT_TMAP_API_KEY,
      geminiApiKey:
        typeof body.geminiApiKey === "string"
          ? body.allowEmptyGemini
            ? normalizeGeminiApiKey(body.geminiApiKey)
            : normalizeGeminiApiKey(body.geminiApiKey) || current.geminiApiKey
          : current.geminiApiKey,
      arrivalBufferRules: Array.isArray(body.arrivalBufferRules)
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

    // 2. 임시 저장소(/tmp)에도 동기화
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
