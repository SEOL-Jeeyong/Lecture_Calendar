import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { DEFAULT_COLOR_LABELS } from "@/lib/googleColors";

// Next.js 정적 캐싱 방지 (항상 최신 사용자 수정 라벨을 반환하도록 강제)
export const dynamic = "force-dynamic";

// 색상 팔레트 라벨 저장 파일 경로 (로컬 data 폴더 및 서버리스 /tmp 폴백)
const DATA_DIR = path.join(process.cwd(), "data");
const LABELS_FILE_PATH = path.join(DATA_DIR, "color_labels.json");
const TMP_LABELS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_color_labels.json");

/**
 * 저장된 색상 라벨 설정 불러오기
 */
export async function GET() {
  try {
    let fileLabels: Record<string, string> = {};
    let tmpLabels: Record<string, string> = {};

    // 1. 프로젝트 data/color_labels.json 확인
    try {
      const data = await fs.readFile(LABELS_FILE_PATH, "utf-8");
      fileLabels = JSON.parse(data);
    } catch {
      // 파일이 없으면 기본값으로 생성 시도
      try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(LABELS_FILE_PATH, JSON.stringify(DEFAULT_COLOR_LABELS, null, 2), "utf-8");
      } catch {
        // 읽기 전용 파일시스템(Vercel 등)에서는 파일 생성 생략
      }
    }

    // 2. 서버리스 임시 저장소(/tmp)에 최근 수정본이 있는지 확인
    try {
      const tmpData = await fs.readFile(TMP_LABELS_FILE_PATH, "utf-8");
      tmpLabels = JSON.parse(tmpData);
    } catch {
      // 무시
    }

    // 기본값 위에 파일 값과 임시 저장소 값을 병합하되, 빈 문자열이 기본값을 덮어쓰지 않도록 보호 (단, 명시적 수정본 우선)
    const merged: Record<string, string> = { ...DEFAULT_COLOR_LABELS };
    for (const [k, v] of Object.entries(fileLabels)) {
      if (typeof v === "string" && (v.trim() !== "" || !(k in DEFAULT_COLOR_LABELS))) {
        merged[k] = v;
      }
    }
    for (const [k, v] of Object.entries(tmpLabels)) {
      if (typeof v === "string") {
        merged[k] = v;
      }
    }

    return NextResponse.json(
      { success: true, labels: merged },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("색상 라벨 조회 실패:", error);
    return NextResponse.json(
      { success: false, labels: DEFAULT_COLOR_LABELS, error: String(error) },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}

/**
 * 사용자가 수정한 색상 라벨 설정 영구 저장
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const labels = body.labels;

    if (!labels || typeof labels !== "object") {
      return NextResponse.json({ success: false, message: "유효하지 않은 라벨 데이터입니다." }, { status: 400 });
    }

    // 1. 로컬 data 디렉토리 저장 시도 (개발/전용 서버 환경)
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(LABELS_FILE_PATH, JSON.stringify(labels, null, 2), "utf-8");
    } catch {
      // 읽기 전용 환경에서는 생략
    }

    // 2. 임시 저장소(/tmp)에도 항상 동기화하여 조회 시 불일치 방지
    try {
      await fs.writeFile(TMP_LABELS_FILE_PATH, JSON.stringify(labels, null, 2), "utf-8");
    } catch (tmpErr) {
      console.warn("임시 폴더 색상 라벨 저장 생략:", tmpErr);
    }

    return NextResponse.json(
      { success: true, labels },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("색상 라벨 저장 실패:", error);
    return NextResponse.json({ success: false, message: "서버에 라벨을 저장하지 못했습니다.", error: String(error) }, { status: 500 });
  }
}
