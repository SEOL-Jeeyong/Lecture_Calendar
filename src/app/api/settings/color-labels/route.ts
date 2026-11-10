import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  MASTER_EMAIL,
  MASTER_COLOR_LABELS,
  DEFAULT_COLOR_LABELS,
} from "@/lib/googleColors";

// Next.js 정적 캐싱 방지 (항상 최신 사용자 수정 라벨을 반환하도록 강제)
export const dynamic = "force-dynamic";

// 색상 팔레트 라벨 저장 파일 경로
const DATA_DIR = path.join(process.cwd(), "data");

// 1) 마스터/소유자(mr7035@gmail.com) 전용 라벨 파일 (기존 설정 100% 영구 보존)
const MASTER_LABELS_FILE_PATH = path.join(DATA_DIR, "color_labels.json");
const TMP_MASTER_LABELS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_color_labels.json");

// 2) 신규 가입자 및 일반 사용자용 계정별 라벨 파일 (각 계정별 격리 저장)
const USERS_LABELS_FILE_PATH = path.join(DATA_DIR, "users_color_labels.json");
const TMP_USERS_LABELS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_users_color_labels.json");

/**
 * 일반 사용자 계정별 라벨 파일 안전하게 읽기
 */
async function readUsersLabels(): Promise<Record<string, Record<string, string>>> {
  let fileData: Record<string, Record<string, string>> = {};
  let tmpData: Record<string, Record<string, string>> = {};

  try {
    const raw = await fs.readFile(USERS_LABELS_FILE_PATH, "utf-8");
    fileData = JSON.parse(raw);
  } catch {}

  try {
    const rawTmp = await fs.readFile(TMP_USERS_LABELS_FILE_PATH, "utf-8");
    tmpData = JSON.parse(rawTmp);
  } catch {}

  return { ...fileData, ...tmpData };
}

/**
 * 일반 사용자 계정별 라벨 파일 안전하게 쓰기
 */
async function writeUsersLabels(data: Record<string, Record<string, string>>) {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(USERS_LABELS_FILE_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch {}

  try {
    await fs.writeFile(TMP_USERS_LABELS_FILE_PATH, JSON.stringify(data, null, 2), "utf-8");
  } catch (tmpErr) {
    console.warn("임시 폴더 사용자 색상 라벨 저장 생략:", tmpErr);
  }
}

/**
 * 저장된 색상 라벨 설정 불러오기
 */
export async function GET(req: Request) {
  try {
    // 1. 요청 사용자 이메일 감지 (세션 우선, URL 쿼리 파라미터 보조)
    let userEmail = "";
    try {
      const session = await getServerSession(authOptions);
      if (session?.user?.email) {
        userEmail = session.user.email.toLowerCase().trim();
      }
    } catch {}

    if (!userEmail) {
      const { searchParams } = new URL(req.url);
      const qEmail = searchParams.get("email");
      if (qEmail) {
        userEmail = qEmail.toLowerCase().trim();
      }
    }

    const isMaster = userEmail === MASTER_EMAIL;

    // 2. 마스터(mr7035@gmail.com) 계정인 경우: 기존 color_labels.json 영구 보존 및 로드
    if (isMaster) {
      let fileLabels: Record<string, string> = {};
      let tmpLabels: Record<string, string> = {};

      try {
        const data = await fs.readFile(MASTER_LABELS_FILE_PATH, "utf-8");
        fileLabels = JSON.parse(data);
      } catch {
        try {
          await fs.mkdir(DATA_DIR, { recursive: true });
          await fs.writeFile(
            MASTER_LABELS_FILE_PATH,
            JSON.stringify(MASTER_COLOR_LABELS, null, 2),
            "utf-8"
          );
        } catch {}
      }

      try {
        const tmpData = await fs.readFile(TMP_MASTER_LABELS_FILE_PATH, "utf-8");
        tmpLabels = JSON.parse(tmpData);
      } catch {}

      const merged: Record<string, string> = { ...MASTER_COLOR_LABELS };
      for (const [k, v] of Object.entries(fileLabels)) {
        if (typeof v === "string" && (v.trim() !== "" || !(k in MASTER_COLOR_LABELS))) {
          merged[k] = v;
        }
      }
      for (const [k, v] of Object.entries(tmpLabels)) {
        if (typeof v === "string") {
          merged[k] = v;
        }
      }

      return NextResponse.json(
        { success: true, labels: merged, isMaster: true },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    // 3. 신규 가입자 및 일반 로그인 계정인 경우:
    //    '강의'만 기본으로 표기되고 그 외 색상은 전부 빈칸("")으로 노출
    const usersMap = await readUsersLabels();
    const userCustomLabels = userEmail && usersMap[userEmail] ? usersMap[userEmail] : null;

    if (userCustomLabels) {
      // 사용자가 직접 저장한 라벨이 있는 경우 병합하여 반환
      const userMerged: Record<string, string> = {
        ...DEFAULT_COLOR_LABELS,
        ...userCustomLabels,
      };
      return NextResponse.json(
        { success: true, labels: userMerged, isMaster: false },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    // 아직 수정한 적이 없는 신규 가입자: '강의'만 빼고 모두 빈칸인 기본값 반환
    return NextResponse.json(
      { success: true, labels: { ...DEFAULT_COLOR_LABELS }, isMaster: false },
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
      return NextResponse.json(
        { success: false, message: "유효하지 않은 라벨 데이터입니다." },
        { status: 400 }
      );
    }

    // 요청 사용자 이메일 감지
    let userEmail = "";
    try {
      const session = await getServerSession(authOptions);
      if (session?.user?.email) {
        userEmail = session.user.email.toLowerCase().trim();
      }
    } catch {}

    if (!userEmail && typeof body.email === "string" && body.email.includes("@")) {
      userEmail = body.email.toLowerCase().trim();
    }

    const isMaster = userEmail === MASTER_EMAIL;

    // 1. 마스터(mr7035@gmail.com) 계정의 수정인 경우: color_labels.json에 저장
    if (isMaster) {
      try {
        await fs.mkdir(DATA_DIR, { recursive: true });
        await fs.writeFile(MASTER_LABELS_FILE_PATH, JSON.stringify(labels, null, 2), "utf-8");
      } catch {}

      try {
        await fs.writeFile(TMP_MASTER_LABELS_FILE_PATH, JSON.stringify(labels, null, 2), "utf-8");
      } catch (tmpErr) {
        console.warn("임시 폴더 마스터 색상 라벨 저장 생략:", tmpErr);
      }

      return NextResponse.json(
        { success: true, labels, isMaster: true },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    // 2. 일반 사용자 계정의 수정인 경우: users_color_labels.json에 해당 사용자 키로 격리 저장
    const targetKey = userEmail || "anonymous_guest";
    const usersMap = await readUsersLabels();
    usersMap[targetKey] = labels;
    await writeUsersLabels(usersMap);

    return NextResponse.json(
      { success: true, labels, isMaster: false },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("색상 라벨 저장 실패:", error);
    return NextResponse.json(
      { success: false, message: "서버에 라벨을 저장하지 못했습니다.", error: String(error) },
      { status: 500 }
    );
  }
}
