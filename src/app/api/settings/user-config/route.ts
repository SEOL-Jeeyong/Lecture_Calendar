import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import {
  DEFAULT_ARRIVAL_BUFFER_RULES,
  TRIAL_COOKIE_NAME,
  UserConfigFileData,
  TrialStatus,
  computeTrialStatus,
  extractCookieFromRequest,
  getUserProfileByEmail,
  saveUserProfileByEmail,
  verifySignedTrialToken,
} from "@/lib/serverUserConfig";

// Next.js 정적 캐싱 방지 (항상 최신 사용자별 설정 및 3일 체험 상태를 반환)
export const dynamic = "force-dynamic";

export type { UserConfigFileData, TrialStatus };

function buildTrialCookieHeader(token: string): string {
  const maxAge = 365 * 24 * 60 * 60; // 1년 유지
  return `${TRIAL_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
}

/**
 * 현재 로그인한 사용자의 설정 및 3일 API 무료 체험 상태 조회
 */
export async function GET(req: NextRequest) {
  try {
    const cookieToken = extractCookieFromRequest(req, TRIAL_COOKIE_NAME);
    let userEmail: string | null = null;

    try {
      const session = await getServerSession(authOptions);
      if (session?.user?.email) {
        userEmail = session.user.email.toLowerCase().trim();
      }
    } catch {
      // 세션 조회 실패 시 쿠키 확인
    }

    // 비로그인 상태에서는 개발자 마스터 개인정보나 API 키를 절대 노출하지 않음
    if (!userEmail) {
      return NextResponse.json(
        {
          success: true,
          authenticated: false,
          config: {
            originAddress: "",
            tmapApiKey: "",
            geminiApiKey: "",
            arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
            earlyDepartureAlarm: true,
            tempOriginAddress: "",
            tempOriginDate: "",
          },
          trialStatus: null,
          needsOnboarding: false,
          needsExpiredAlert: false,
        },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    const { profile, isNewUser } = await getUserProfileByEmail(userEmail, cookieToken);
    const trialStatus = computeTrialStatus(profile);

    // 처음 로그인한 사용자이거나 출발지 주소가 아직 입력되지 않은 경우 온보딩 알림 대상
    const needsOnboarding = Boolean(
      isNewUser || !profile.hasCompletedOnboarding || !profile.originAddress.trim()
    );

    // 3일 무료 체험 기간이 만료되었고, 티맵 또는 제미나이 API 키 중 하나라도 본인 키가 미등록된 경우 만료 알림 대상
    const needsExpiredAlert = Boolean(
      !needsOnboarding &&
        trialStatus.isTrialExpired &&
        (!trialStatus.hasCustomTmapKey || !trialStatus.hasCustomGeminiKey)
    );

    return NextResponse.json(
      {
        success: true,
        authenticated: true,
        email: userEmail,
        isNewUser,
        needsOnboarding,
        needsExpiredAlert,
        trialStatus,
        config: {
          originAddress: profile.originAddress,
          tmapApiKey: profile.tmapApiKey,     // 사용자 본인이 직접 등록한 키만 반환 (미등록 시 "")
          geminiApiKey: profile.geminiApiKey, // 사용자 본인이 직접 등록한 키만 반환 (미등록 시 "")
          arrivalBufferRules: profile.arrivalBufferRules,
          earlyDepartureAlarm: profile.earlyDepartureAlarm !== false,
          tempOriginAddress: profile.tempOriginAddress || "",
          tempOriginDate: profile.tempOriginDate || "",
          updatedAt: profile.updatedAt,
        },
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Set-Cookie": buildTrialCookieHeader(trialStatus.trialToken),
        },
      }
    );
  } catch (error) {
    console.error("사용자 설정 조회 실패:", error);
    return NextResponse.json(
      { success: false, message: "사용자 설정 로드 실패", error: String(error) },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}

/**
 * 현재 로그인한 사용자의 기본정보(출발지 주소, 본인 API 키 등) 영구 저장
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const cookieToken = extractCookieFromRequest(req, TRIAL_COOKIE_NAME);
    let userEmail: string | null = null;

    try {
      const session = await getServerSession(authOptions);
      if (session?.user?.email) {
        userEmail = session.user.email.toLowerCase().trim();
      }
    } catch {
      // 무시
    }

    if (!userEmail && cookieToken) {
      const verified = verifySignedTrialToken(cookieToken);
      if (verified?.email) {
        userEmail = verified.email;
      }
    }

    if (!userEmail && typeof body.email === "string" && body.email.includes("@")) {
      userEmail = body.email.toLowerCase().trim();
    }

    if (!userEmail) {
      return NextResponse.json(
        {
          success: false,
          authenticated: false,
          message: "구글 로그인 후 기본정보를 서버에 저장할 수 있습니다.",
        },
        { status: 200, headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    const updated = await saveUserProfileByEmail(
      userEmail,
      {
        originAddress: body.originAddress,
        tempOriginAddress: body.tempOriginAddress,
        tempOriginDate: body.tempOriginDate,
        tmapApiKey: body.tmapApiKey,
        geminiApiKey: body.geminiApiKey,
        explicitDeleteGemini: Boolean(body.explicitDeleteGemini),
        explicitDeleteTmap: Boolean(body.explicitDeleteTmap),
        arrivalBufferRules: body.arrivalBufferRules,
        earlyDepartureAlarm: body.earlyDepartureAlarm !== undefined ? Boolean(body.earlyDepartureAlarm) : undefined,
        hasCompletedOnboarding: true,
        lastExpiredAlertDate: body.lastExpiredAlertDate,
      },
      cookieToken
    );

    const trialStatus = computeTrialStatus(updated);

    return NextResponse.json(
      {
        success: true,
        authenticated: true,
        email: userEmail,
        config: updated,
        trialStatus,
        needsOnboarding: false,
        needsExpiredAlert: Boolean(
          trialStatus.isTrialExpired &&
            (!trialStatus.hasCustomTmapKey || !trialStatus.hasCustomGeminiKey)
        ),
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Set-Cookie": buildTrialCookieHeader(trialStatus.trialToken),
        },
      }
    );
  } catch (error) {
    console.error("사용자 설정 저장 실패:", error);
    return NextResponse.json(
      { success: false, message: "사용자 설정 저장에 실패했습니다.", error: String(error) },
      { status: 500 }
    );
  }
}
