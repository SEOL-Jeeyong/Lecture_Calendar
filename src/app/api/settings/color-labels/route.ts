import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { DEFAULT_COLOR_LABELS } from "@/lib/googleColors";

// 색상 팔레트 라벨 저장 파일 경로 (로컬 data 폴더 및 서버리스 /tmp 폴백)
const DATA_DIR = path.join(process.cwd(), "data");
const LABELS_FILE_PATH = path.join(DATA_DIR, "color_labels.json");
const TMP_LABELS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_color_labels.json");

/**
 * 저장된 색상 라벨 설정 불러오기
 */
export async function GET() {
  try {
    // 1순위: 서버리스 임시 저장소(/tmp)에 최근 수정본이 있는지 확인
    try {
      const tmpData = await fs.readFile(TMP_LABELS_FILE_PATH, "utf-8");
      const parsed = JSON.parse(tmpData);
      return NextResponse.json({ success: true, labels: parsed });
    } catch {
      // 무시하고 로컬 파일 확인으로 이동
    }

    // 2순위: 프로젝트 data/color_labels.json 확인
    try {
      const data = await fs.readFile(LABELS_FILE_PATH, "utf-8");
      const parsed = JSON.parse(data);
      return NextResponse.json({ success: true, labels: parsed });
    } catch {
      // 파일이 없으면 기본값 반환 (쓰기 가능한 환경이면 파일 생성 시도)
      try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(LABELS_FILE_PATH, JSON.stringify(DEFAULT_COLOR_LABELS, null, 2), "utf-8");
      } catch {
        // 읽기 전용 파일시스템(Vercel 등)에서는 파일 생성 생략
      }
      return NextResponse.json({ success: true, labels: DEFAULT_COLOR_LABELS });
    }
  } catch (error) {
    console.error("색상 라벨 조회 실패:", error);
    return NextResponse.json({ success: false, labels: DEFAULT_COLOR_LABELS, error: String(error) });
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
      // 2. 읽기 전용 환경(Vercel Serverless)에서는 /tmp에 저장
      try {
        await fs.writeFile(TMP_LABELS_FILE_PATH, JSON.stringify(labels, null, 2), "utf-8");
      } catch (tmpErr) {
        console.warn("임시 폴더 색상 라벨 저장 생략:", tmpErr);
      }
    }

    return NextResponse.json({ success: true, labels });
  } catch (error) {
    console.error("색상 라벨 저장 실패:", error);
    return NextResponse.json({ success: false, message: "서버에 라벨을 저장하지 못했습니다.", error: String(error) }, { status: 500 });
  }
}
