// 우리은행 Android 알림(MacroDroid) 강사비 입금 웹훅 엔드포인트

import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import {
  DEPOSIT_WEBHOOK_HEADER,
  DepositWebhookPayload,
  DepositWebhookResponse,
} from "@/types/deposit";
import { LectureItem } from "@/types/lecture";
import {
  mapEventToLectureItem,
  formatLectureToPrivateProps,
  formatLectureDescription,
} from "@/lib/googleCalendar";
import { parseWooriPushDeposit } from "@/lib/wooriPushParser";
import { matchDepositToLectures, parseSenderAliasRules } from "@/lib/depositMatcher";
import {
  buildPendingDepositDedupeKey,
  buildPendingDepositEvent,
  findExistingPendingDepositEventId,
  parseAlwaysQueueKeywords,
  shouldQueuePendingDeposit,
} from "@/lib/pendingDepositQueue";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024; // 비정상 대용량 요청 사전 차단 (16KB)
const MAX_TEXT_LENGTH = 2000; // 알림 본문 최대 길이
const LOOKBACK_DAYS = 180; // 과거 조회 범위(일)
const LOOKAHEAD_DAYS = 30; // 미래 조회 범위(일)
const MAX_EVENTS_RESULTS = 500; // 구글 캘린더 단일 조회 최대 건수
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 요청 헤더에서 웹훅 시크릿 추출 (x-deposit-secret 우선, Authorization: Bearer 폴백) */
function extractProvidedSecret(req: NextRequest): string | null {
  const headerSecret = req.headers.get(DEPOSIT_WEBHOOK_HEADER);
  if (headerSecret && headerSecret.trim().length > 0) {
    return headerSecret.trim();
  }

  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim().length > 0) {
      return match[1].trim();
    }
  }

  return null;
}

/** 상수 시간 문자열 비교 (길이 불일치 시 timingSafeEqual 예외 방지) */
function isSecretMatch(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/** 서버 전용 OAuth2 Refresh Token 기반 Google Calendar 클라이언트 생성 */
function createServerCalendarClient(): {
  calendar: ReturnType<typeof google.calendar>;
  calendarId: string;
} | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const auth = new google.auth.OAuth2(clientId, clientSecret);
  auth.setCredentials({ refresh_token: refreshToken });

  const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim() || "primary";
  return { calendar: google.calendar({ version: "v3", auth }), calendarId };
}

/** 요청 본문 JSON 파싱 및 기본 형식 검증 */
async function parseAndValidatePayload(
  req: NextRequest
): Promise<{ payload?: DepositWebhookPayload; errorMessage?: string }> {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return { errorMessage: "요청 본문을 읽을 수 없습니다." };
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return { errorMessage: "요청 본문 크기가 허용 범위를 초과했습니다." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { errorMessage: "유효한 JSON 형식의 요청 본문이 아닙니다." };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { errorMessage: "요청 본문은 JSON 객체여야 합니다." };
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== "string" || record.text.trim().length === 0) {
    return { errorMessage: "text 필드는 비어 있지 않은 문자열이어야 합니다." };
  }
  if (record.text.length > MAX_TEXT_LENGTH) {
    return { errorMessage: `text 필드는 ${MAX_TEXT_LENGTH}자를 초과할 수 없습니다.` };
  }

  const payload: DepositWebhookPayload = {
    text: record.text,
    ...(typeof record.source === "string" ? { source: record.source } : {}),
    ...(typeof record.title === "string" ? { title: record.title } : {}),
    ...(typeof record.timestamp === "string" ? { timestamp: record.timestamp } : {}),
  };

  return { payload };
}

export async function POST(req: NextRequest) {
  // 1. 시크릿 인증 (fail-closed)
  const expectedSecret = process.env.DEPOSIT_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, message: "웹훅 시크릿이 설정되지 않았습니다." },
      { status: 503 }
    );
  }

  const providedSecret = extractProvidedSecret(req);
  if (!providedSecret || !isSecretMatch(expectedSecret, providedSecret)) {
    return NextResponse.json(
      { ok: false, message: "웹훅 인증에 실패했습니다." },
      { status: 401 }
    );
  }

  try {
    // 2. 입력 검증
    const { payload, errorMessage } = await parseAndValidatePayload(req);
    if (!payload) {
      return NextResponse.json(
        { ok: false, message: errorMessage || "잘못된 요청 형식입니다." },
        { status: 400 }
      );
    }

    // 3. 입금 알림 파싱 (비입금·출금 알림은 200으로 무시)
    const parsedDeposit = parseWooriPushDeposit(payload);
    if (!parsedDeposit.isDeposit) {
      const response: DepositWebhookResponse = {
        ok: true,
        status: "ignored_non_deposit",
        message: parsedDeposit.ignoreReason || "입금 알림이 아니어서 처리하지 않았습니다.",
      };
      return NextResponse.json(response, { status: 200 });
    }

    // 4. 서버용 Google Calendar 인증 클라이언트 생성
    const serverCalendar = createServerCalendarClient();
    if (!serverCalendar) {
      return NextResponse.json(
        { ok: false, message: "Google Calendar 서버 인증 환경변수가 설정되지 않았습니다." },
        { status: 503 }
      );
    }
    const { calendar, calendarId } = serverCalendar;

    // 5. 일정 조회 (과거 180일 - 미래 30일) 및 매칭
    const nowMs = Date.now();
    const timeMin = new Date(nowMs - LOOKBACK_DAYS * MS_PER_DAY).toISOString();
    const timeMax = new Date(nowMs + LOOKAHEAD_DAYS * MS_PER_DAY).toISOString();

    const listRes = await calendar.events.list({
      calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: MAX_EVENTS_RESULTS,
    });

    const events = listRes.data.items || [];
    const lectures: LectureItem[] = events.map((ev) => mapEventToLectureItem(ev));
    const aliasRules = parseSenderAliasRules(process.env.DEPOSIT_SENDER_ALIASES_JSON);
    const matchResult = matchDepositToLectures(parsedDeposit, lectures, aliasRules);

    if (matchResult.status === "ignored_non_deposit") {
      const response: DepositWebhookResponse = {
        ok: true,
        status: "ignored_non_deposit",
        message: matchResult.parsed.ignoreReason || "입금 알림이 아니어서 처리하지 않았습니다.",
      };
      return NextResponse.json(response, { status: 200 });
    }

    if (matchResult.status === "not_found" || matchResult.status === "ambiguous" || !matchResult.matched) {
      const pendingStatus = matchResult.status === "ambiguous" ? "ambiguous" : "not_found";
      const alwaysQueueKeywords = parseAlwaysQueueKeywords(
        process.env.DEPOSIT_ALWAYS_QUEUE_KEYWORDS
      );

      if (!shouldQueuePendingDeposit(parsedDeposit, matchResult.candidates, alwaysQueueKeywords)) {
        const response: DepositWebhookResponse = {
          ok: true,
          status: pendingStatus,
          message:
            pendingStatus === "ambiguous"
              ? "복수의 후보 일정이 매칭되어 자동 수납 반영을 보류했습니다."
              : "일치하는 미수납 강의 일정을 찾지 못했습니다.",
          candidates: matchResult.candidates,
          pendingQueued: false,
          pendingSkippedFilter: true,
        };
        return NextResponse.json(response, { status: 200 });
      }

      const dedupeKey = buildPendingDepositDedupeKey(parsedDeposit);
      const existingPendingId = findExistingPendingDepositEventId(events, dedupeKey);

      let pendingQueued = false;
      let pendingEventId: string | undefined;
      let pendingSkippedDuplicate = false;

      if (existingPendingId) {
        pendingEventId = existingPendingId;
        pendingSkippedDuplicate = true;
      } else {
        const pendingBody = buildPendingDepositEvent(
          pendingStatus,
          parsedDeposit,
          matchResult.candidates
        );
        const insertRes = await calendar.events.insert({
          calendarId,
          requestBody: pendingBody,
        });
        pendingQueued = true;
        pendingEventId = insertRes.data.id || undefined;
      }

      const response: DepositWebhookResponse = {
        ok: true,
        status: pendingStatus,
        message:
          pendingStatus === "ambiguous"
            ? "복수의 후보 일정이 매칭되어 자동 수납 반영을 보류했습니다."
            : "일치하는 미수납 강의 일정을 찾지 못했습니다.",
        candidates: matchResult.candidates,
        pendingQueued,
        ...(pendingEventId ? { pendingEventId } : {}),
        pendingSkippedDuplicate,
      };
      return NextResponse.json(response, { status: 200 });
    }

    // 6. 단일 또는 월별 합산 일괄 매칭 확정 시 원본 이벤트 조회 후 수납 완료 정보만 안전하게 갱신
    const matched = matchResult.matched;
    const matchedTargets =
      matchResult.matchedLectures && matchResult.matchedLectures.length > 0
        ? matchResult.matchedLectures
        : [matched];
    const paidDate = parsedDeposit.depositDate;
    const updatedEventIds: string[] = [];

    for (let i = 0; i < matchedTargets.length; i += 1) {
      const target = matchedTargets[i];
      const getRes = await calendar.events.get({
        calendarId,
        eventId: target.eventId,
      });
      const existingEvent = getRes.data;
      const existingLecture = mapEventToLectureItem(existingEvent);

      const updatedLecture: LectureItem = {
        ...existingLecture,
        isPaid: true,
        paidDate,
        updatedAt: new Date().toISOString(),
      };

      const existingPrivate = existingEvent.extendedProperties?.private ?? {};
      // formatLectureToPrivateProps로 extendedProperties 1024자 제한(안전 마진 850자) 유지
      const nextPrivateProps = formatLectureToPrivateProps(updatedLecture);
      // formatLectureDescription으로 기존 /api/calendar/events와 동일하게 7. 강사료 라인 갱신
      const nextDescription = formatLectureDescription(updatedLecture);

      await calendar.events.patch({
        calendarId,
        eventId: target.eventId,
        requestBody: {
          description: nextDescription,
          extendedProperties: {
            private: {
              ...existingPrivate,
              lectureData: JSON.stringify(nextPrivateProps),
            },
          },
        },
      });
      updatedEventIds.push(target.eventId);
    }

    const response: DepositWebhookResponse = {
      ok: true,
      status: "matched",
      updatedEventId: matched.eventId,
      ...(updatedEventIds.length > 1 ? { updatedEventIds } : {}),
      updatedSummary:
        updatedEventIds.length > 1
          ? `${matched.summary} 외 ${updatedEventIds.length - 1}건`
          : matched.summary,
      paidDate,
      matchKind: matched.matchKind,
      message:
        updatedEventIds.length > 1
          ? `입금 내역이 월별 합산(${updatedEventIds.length}건)으로 매칭되어 일괄 수납 완료로 반영되었습니다.`
          : "입금 내역이 매칭되어 수납 완료로 반영되었습니다.",
    };
    return NextResponse.json(response, { status: 200 });
  } catch (err: unknown) {
    // 내부 스택·토큰·시크릿·알림 원문 노출 방지를 위해 상태 코드만 안전하게 기록
    const statusCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code ?? "unknown")
        : "unknown";
    console.error(`[Deposit Webhook] 처리 중 오류 발생 (code=${statusCode})`);
    return NextResponse.json(
      { ok: false, message: "입금 웹훅 처리 중 서버 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
