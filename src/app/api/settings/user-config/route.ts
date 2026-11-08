import { NextResponse } from "next/server";
import { getServerUserConfig, saveServerUserConfig, UserConfigFileData } from "@/lib/serverUserConfig";

// Next.js 정적 캐싱 방지 (항상 최신 data/user_settings.json 내용을 반환)
export const dynamic = "force-dynamic";

export type { UserConfigFileData };

/**
 * 단일 사용자 설정 파일(data/user_settings.json) 조회
 */
export async function GET() {
  try {
    const config = await getServerUserConfig();
    return NextResponse.json(
      { success: true, config },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("사용자 설정 JSON 로드 실패:", error);
    return NextResponse.json(
      { success: false, message: "사용자 설정 로드 실패", error: String(error) },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}

/**
 * 단일 사용자 설정 파일(data/user_settings.json) 영구 저장
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const updated = await saveServerUserConfig(body);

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
