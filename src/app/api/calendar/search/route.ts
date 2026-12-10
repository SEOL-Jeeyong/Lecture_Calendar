// 구글 캘린더 전체 기간 일정 검색 API 라우트 (읽기 전용, 경량 처리)

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getCalendarClient, mapEventToLectureItem } from "@/lib/googleCalendar";
import { LectureItem } from "@/types/lecture";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX_QUERY_LENGTH = 200;
const MAX_SEARCH_RESULTS = 200;
const PRIMARY_DEFAULT_BG_COLOR = "#4b8ffe";

export async function GET(req: NextRequest) {
  try {
    const session: any = await getServerSession(authOptions);
    const { searchParams } = new URL(req.url);
    const rawQuery = (searchParams.get("q") || "").trim();

    if (!rawQuery) {
      return NextResponse.json({
        success: true,
        events: [],
      });
    }

    if (!session || (!session.accessToken && !session.refreshToken)) {
      return NextResponse.json({
        success: false,
        message: "Google 로그인이 필요합니다.",
        isMock: true,
        events: [],
      });
    }

    const query = rawQuery.slice(0, MAX_QUERY_LENGTH);
    const calendar = getCalendarClient(session.accessToken, session.refreshToken);

    // 기간 제한 없이(timeMin/timeMax 미지정) 구글 서버 측 전체 기간 텍스트 검색(q) 수행
    // singleEvents: false로 조회하여 무한 반복 일정이 결과를 독점하지 않도록 방지
    const response = await calendar.events.list({
      calendarId: "primary",
      q: query,
      singleEvents: false,
      showDeleted: false,
      maxResults: MAX_SEARCH_RESULTS,
    });

    const items = response.data.items || [];

    const mappedEvents: LectureItem[] = [];
    for (const ev of items) {
      if (!ev || ev.status === "cancelled") continue;

      const summary = (ev.summary || "").trim();
      if (summary === "(피클)" || summary.includes("(피클)")) continue;

      const mapped = mapEventToLectureItem(ev);

      // 출발/이동 일정은 검색 결과에서 제외
      if (
        mapped.isTravelItem ||
        (mapped.id && mapped.id.startsWith("travel_")) ||
        summary.startsWith("🚗") ||
        summary.startsWith("[출발]")
      ) {
        continue;
      }

      if (!mapped.googleColorId) {
        mapped.calendarDefaultBg = PRIMARY_DEFAULT_BG_COLOR;
      }

      mappedEvents.push(mapped);
    }

    // 시작 시각 오름차순 정렬
    mappedEvents.sort((a, b) => {
      const timeA = new Date(a.startDateTime).getTime();
      const timeB = new Date(b.startDateTime).getTime();
      if (isNaN(timeA) && isNaN(timeB)) return 0;
      if (isNaN(timeA)) return 1;
      if (isNaN(timeB)) return -1;
      return timeA - timeB;
    });

    return NextResponse.json({
      success: true,
      events: mappedEvents,
      totalCount: mappedEvents.length,
    });
  } catch (error: any) {
    console.error("캘린더 전체 기간 검색 실패:", error);
    const errStatus = error?.code || error?.status || error?.response?.status;
    const errMsg = String(error?.message || "");
    const isAuthError =
      errStatus === 401 ||
      errMsg.includes("Invalid Credentials") ||
      errMsg.includes("invalid_grant") ||
      errMsg.includes("No access, refresh token");

    if (isAuthError) {
      return NextResponse.json(
        {
          success: false,
          authExpired: true,
          message: "Google 캘린더 인증이 만료되었습니다.",
          events: [],
        },
        { status: 401 }
      );
    }

    return NextResponse.json(
      { success: false, message: error?.message || "전체 기간 검색 중 오류가 발생했습니다.", events: [] },
      { status: 500 }
    );
  }
}
