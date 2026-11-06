// 구글 캘린더 일정 조회, 수정, 일괄 생성 API 라우트

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getCalendarClient, mapEventToLectureItem, formatLectureToPrivateProps, checkIfTravelEvent, formatLectureDescription } from "@/lib/googleCalendar";
import {
  formatTravelSummary,
  format24HourTime,
  formatKstIsoString,
  parseKstDate,
  getKstDateString,
  isRelatedTravelEventCommon,
  isLectureTimePassed,
} from "@/lib/traffic";
import { mergeConsecutiveLectures } from "@/lib/parser";
import { getEventDateRange, addDaysToDateStr } from "@/lib/utils";
import { LectureItem } from "@/types/lecture";

export async function GET(req: NextRequest) {
  try {
    const session: any = await getServerSession(authOptions);
    const { searchParams } = new URL(req.url);
    const timeMin = searchParams.get("timeMin");
    const timeMax = searchParams.get("timeMax");

    if (!session || !session.accessToken) {
      return NextResponse.json({
        success: false,
        message: "Google 로그인이 필요합니다.",
        isMock: true,
        events: [],
      });
    }

    const calendar = getCalendarClient(session.accessToken);
    const primaryBgColor = "#4b8ffe";

    const response = await calendar.events.list({
      calendarId: "primary",
      timeMin: timeMin || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString(),
      timeMax: timeMax || new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0, 23, 59, 59).toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 2500,
    });

    const items = response.data.items || [];

    // 🗑️ '(피클)' 제목의 일정표 전체 검색 및 구글 캘린더에서 일괄 삭제
    const deletePicklePromises: Promise<any>[] = [];
    const deletedEventIds = new Set<string>();

    // 현재 조회 범위 내 '(피클)' 일정 삭제 예약
    items.forEach((event: any) => {
      const summary = (event.summary || "").trim();
      if (summary === "(피클)" || summary.includes("(피클)")) {
        deletedEventIds.add(event.id);
        deletePicklePromises.push(
          calendar.events
            .delete({
              calendarId: "primary",
              eventId: event.id,
            })
            .catch((err) => {
              console.warn(`[Google Sync] (피클) 일정(${event.id}) 삭제 실패:`, err?.message || err);
            })
        );
      }
    });

    // 현재 월 범위 밖의 전체 기간에 있는 '(피클)' 일정도 검색하여 일괄 삭제
    try {
      const pickleSearchRes = await calendar.events.list({
        calendarId: "primary",
        q: "(피클)",
        singleEvents: true,
        maxResults: 250,
      });
      const pickleEvents = pickleSearchRes.data.items || [];
      pickleEvents.forEach((ev: any) => {
        const s = (ev.summary || "").trim();
        if ((s === "(피클)" || s.includes("(피클)")) && ev.id && !deletedEventIds.has(ev.id)) {
          deletedEventIds.add(ev.id);
          deletePicklePromises.push(
            calendar.events
              .delete({
                calendarId: "primary",
                eventId: ev.id,
              })
              .catch((err) => {
                console.warn(`[Google Sync] 전체검색 (피클) 일정(${ev.id}) 삭제 실패:`, err?.message || err);
              })
          );
        }
      });
    } catch (e) {
      console.warn("[Google Sync] (피클) 일정 전체 검색 중 오류:", e);
    }

    if (deletePicklePromises.length > 0) {
      await Promise.allSettled(deletePicklePromises);
      console.log(`[Google Sync] '(피클)' 일정 ${deletePicklePromises.length}개 일괄 삭제 완료`);
    }

    const activeItems = items.filter((event: any) => {
      const summary = (event.summary || "").trim();
      return !deletedEventIds.has(event.id) && summary !== "(피클)" && !summary.includes("(피클)");
    });

    // 🚗 동일한 날짜/시간대에 중복 생성된 출발 일정 감지 및 1개만 남기고 구글 캘린더에서 자동 일괄 삭제
    const duplicateTravelIds = new Set<string>();
    const deleteDuplicatePromises: Promise<any>[] = [];

    // 날짜별로 출발 일정들을 묶어서 그룹화
    const travelEventsByDate = new Map<string, any[]>();
    activeItems.forEach((event: any) => {
      const summary = (event.summary || "").trim();
      const desc = (event.description || "").trim();
      const isTravel =
        summary.includes("🚗") ||
        summary.startsWith("[출발]") ||
        summary.includes("[출발]") ||
        desc.includes("[권장 출발시간]") ||
        checkIfTravelEvent(summary, desc) ||
        (summary.includes("출발") && (summary.includes("권장") || summary.includes("소요") || summary.includes("출강") || summary.includes("이동")));

      if (isTravel) {
        const startDt = event.start?.dateTime || event.start?.date || "";
        const dateStr = getKstDateString(startDt) || startDt.split("T")[0] || startDt.substring(0, 10);
        if (!travelEventsByDate.has(dateStr)) {
          travelEventsByDate.set(dateStr, []);
        }
        travelEventsByDate.get(dateStr)!.push(event);
      }
    });

    // 각 날짜 내에서 출발 시간 오차가 35분 이내인 출발 일정은 중복으로 판정하여 1개만 남기고 삭제
    travelEventsByDate.forEach((events, dateStr) => {
      events.sort((a, b) => {
        const aTime = new Date(a.start?.dateTime || a.start?.date || 0).getTime();
        const bTime = new Date(b.start?.dateTime || b.start?.date || 0).getTime();
        return aTime - bTime;
      });

      for (let i = 0; i < events.length; i++) {
        const current = events[i];
        if (duplicateTravelIds.has(current.id)) continue;

        for (let j = i + 1; j < events.length; j++) {
          const next = events[j];
          if (duplicateTravelIds.has(next.id)) continue;

          const curTime = new Date(current.start?.dateTime || current.start?.date || 0).getTime();
          const nextTime = new Date(next.start?.dateTime || next.start?.date || 0).getTime();

          // 동일 날짜에 35분 이내로 붙어있는 동일/유사 출발 일정은 중복으로 판정
          let sameRelatedLecture = false;
          try {
            const p1 = current.extendedProperties?.private?.lectureData ? JSON.parse(current.extendedProperties.private.lectureData) : null;
            const p2 = next.extendedProperties?.private?.lectureData ? JSON.parse(next.extendedProperties.private.lectureData) : null;
            if (p1?.relatedLectureId && p2?.relatedLectureId && p1.relatedLectureId === p2.relatedLectureId) {
              sameRelatedLecture = true;
            }
          } catch {}

          if (sameRelatedLecture || (!isNaN(curTime) && !isNaN(nextTime) && Math.abs(nextTime - curTime) <= 35 * 60 * 1000)) {
            duplicateTravelIds.add(next.id);
            deleteDuplicatePromises.push(
              calendar.events
                .delete({
                  calendarId: "primary",
                  eventId: next.id,
                })
                .then(() => {
                  console.log(`[Google Sync] 중복 출발일정(${next.id}, ${next.summary}) 구글 캘린더 자동 삭제 완료`);
                })
                .catch((err) => {
                  console.warn(`[Google Sync] 중복 출발일정(${next.id}) 삭제 실패:`, err?.message || err);
                })
            );
          }
        }
      }
    });

    // 🚗 전체 기간에서도 '🚗' 출발 일정을 검색하여 혹시 다른 달에 있는 중복도 일괄 정리
    let globalTravelEvents: any[] = [];
    try {
      const travelSearchRes = await calendar.events.list({
        calendarId: "primary",
        q: "🚗",
        singleEvents: true,
        maxResults: 250,
      });
      const allTravelEvents = travelSearchRes.data.items || [];
      globalTravelEvents = allTravelEvents;
      const globalTravelByDate = new Map<string, any[]>();

      allTravelEvents.forEach((ev: any) => {
        if (!ev.id || duplicateTravelIds.has(ev.id)) return;
        const startDt = ev.start?.dateTime || ev.start?.date || "";
        const dateStr = getKstDateString(startDt) || startDt.split("T")[0] || startDt.substring(0, 10);
        if (!globalTravelByDate.has(dateStr)) {
          globalTravelByDate.set(dateStr, []);
        }
        globalTravelByDate.get(dateStr)!.push(ev);
      });

      globalTravelByDate.forEach((events) => {
        events.sort((a, b) => {
          const aTime = new Date(a.start?.dateTime || a.start?.date || 0).getTime();
          const bTime = new Date(b.start?.dateTime || b.start?.date || 0).getTime();
          return aTime - bTime;
        });

        for (let i = 0; i < events.length; i++) {
          const current = events[i];
          if (duplicateTravelIds.has(current.id)) continue;

          for (let j = i + 1; j < events.length; j++) {
            const next = events[j];
            if (duplicateTravelIds.has(next.id)) continue;

            const curTime = new Date(current.start?.dateTime || current.start?.date || 0).getTime();
            const nextTime = new Date(next.start?.dateTime || next.start?.date || 0).getTime();

            if (!isNaN(curTime) && !isNaN(nextTime) && Math.abs(nextTime - curTime) <= 35 * 60 * 1000) {
              duplicateTravelIds.add(next.id);
              deleteDuplicatePromises.push(
                calendar.events
                  .delete({
                    calendarId: "primary",
                    eventId: next.id,
                  })
                  .then(() => {
                    console.log(`[Google Sync] 전역검색 중복 출발일정(${next.id}, ${next.summary}) 구글 캘린더 자동 삭제 완료`);
                  })
                  .catch((err) => {
                    console.warn(`[Google Sync] 전역검색 중복 출발일정(${next.id}) 삭제 실패:`, err?.message || err);
                  })
              );
            }
          }
        }
      });
    } catch (searchErr) {
      console.warn("[Google Sync] 전역 출발일정 중복 검색 중 오류:", searchErr);
    }

    if (deleteDuplicatePromises.length > 0) {
      console.log(`[Google Sync] 중복 출발일정 ${deleteDuplicatePromises.length}개 구글 캘린더 자동 정리 시작...`);
      await Promise.allSettled(deleteDuplicatePromises);
      console.log(`[Google Sync] 중복 출발일정 정리 완료.`);
    }

    // 중복 제거된 유효 일정만 1차 유지
    const nonDuplicateItems = activeItems.filter((event: any) => !duplicateTravelIds.has(event.id));

    // 🚗 강의시간이 지난 강의의 출발 일정 감지 및 구글 캘린더에서 자동 일괄 삭제
    const passedTravelIds = new Set<string>();
    const deletePassedTravelPromises: Promise<any>[] = [];
    const now = new Date();

    // 1단계: 비출발(강의 등) 일정과 출발 일정 분리 매핑
    const allMappedLectures = nonDuplicateItems.map((ev) => mapEventToLectureItem(ev));
    const validLectures = allMappedLectures.filter((it) => it.isLecture && !it.isTravelItem);
    const validLectureIds = new Set(validLectures.map((l) => l.id));

    // 2단계: 출발 일정 검사 -> 연관 강의의 강의시간이 지났는지 판별
    nonDuplicateItems.forEach((ev: any) => {
      const summary = (ev.summary || "").trim();
      const desc = (ev.description || "").trim();
      const isTravel =
        summary.includes("🚗") ||
        summary.startsWith("[출발]") ||
        summary.includes("[출발]") ||
        desc.includes("[권장 출발시간]") ||
        checkIfTravelEvent(summary, desc) ||
        (summary.includes("출발") && (summary.includes("권장") || summary.includes("소요") || summary.includes("출강") || summary.includes("이동")));

      if (!isTravel) return;

      const travelItem = allMappedLectures.find((it) => it.id === ev.id);
      if (!travelItem) return;

      // 이 출발 일정과 연관된 강의 검색
      const relatedLecture = validLectures.find((lec) =>
        isRelatedTravelEventCommon(travelItem, lec, validLectureIds)
      );

      let shouldDelete = false;

      if (relatedLecture) {
        // 연관 강의의 강의 시작시간(startDateTime)이 현재 시각보다 과거인 경우 자동 삭제
        if (isLectureTimePassed(relatedLecture, now, "start")) {
          shouldDelete = true;
        }
      } else {
        // 연관 강의가 존재하지 않는 잔여 출발 일정(본 강의가 삭제되었거나 일반 일정으로 전환된 경우):
        // 과거/미래 날짜 여부와 무관하게 즉시 구글 캘린더에서 자동 삭제!
        shouldDelete = true;
      }

      if (shouldDelete) {
        passedTravelIds.add(ev.id);
        deletePassedTravelPromises.push(
          calendar.events
            .delete({
              calendarId: "primary",
              eventId: ev.id,
            })
            .then(() => {
              console.log(`[Google Sync] 지난 강의 출발일정(${ev.id}, ${ev.summary}) 구글 캘린더 자동 삭제 완료`);
            })
            .catch((err) => {
              console.warn(`[Google Sync] 지난 강의 출발일정(${ev.id}) 삭제 실패:`, err?.message || err);
            })
        );
      }
    });

    if (deletePassedTravelPromises.length > 0) {
      console.log(`[Google Sync] 지난 강의 출발일정 ${deletePassedTravelPromises.length}개 구글 캘린더 자동 삭제 시작...`);
      await Promise.allSettled(deletePassedTravelPromises);
      console.log(`[Google Sync] 지난 강의 출발일정 정리 완료.`);
    }

    // 지난 강의 출발 일정이 완전히 제거된 최종 유효 이벤트 목록
    const activeValidItems = nonDuplicateItems.filter((event: any) => !passedTravelIds.has(event.id));

    // ⚡ 구글 캘린더의 기존 모든 출발 일정들을 일일이 수동 수정할 필요 없이,
    // 표준 포맷 (강의캘린더의 KST 숫자 그대로 🚗\nHH:mm\nHH:mm, 목적지 제거, 소요시간 표기, 구글 캘린더 공식 회색 8번)으로 자동 일괄 규격화 동기화
    const autoPatchTasks: Array<() => Promise<boolean>> = [];
    const patchedTravelEventIds = new Set<string>();

    const candidatesForTravelPatch = [...activeValidItems];
    for (const gev of globalTravelEvents) {
      if (
        gev &&
        gev.id &&
        !duplicateTravelIds.has(gev.id) &&
        !passedTravelIds.has(gev.id) &&
        !candidatesForTravelPatch.some((a) => a.id === gev.id)
      ) {
        candidatesForTravelPatch.push(gev);
      }
    }

    candidatesForTravelPatch.forEach((event: any) => {
      if (!event?.id || patchedTravelEventIds.has(event.id)) return;
      const summary = (event.summary || "").trim();
      const desc = (event.description || "").trim();
      const isTravelSummary =
        summary.includes("🚗") ||
        summary.startsWith("[출발]") ||
        summary.includes("[출발]") ||
        desc.includes("[권장 출발시간]") ||
        checkIfTravelEvent(summary, desc) ||
        (summary.includes("출발") && (summary.includes("권장") || summary.includes("소요") || summary.includes("출강") || summary.includes("이동")));

      if (isTravelSummary) {
        patchedTravelEventIds.add(event.id);
        const startDt = event.start?.dateTime || event.start?.date || "";
        const endDt = event.end?.dateTime || event.end?.date || "";
        const standardSummary = formatTravelSummary(startDt, endDt);
        const depStr = format24HourTime(startDt);
        const arrStr = format24HourTime(endDt);
        const rawDesc = event.description || "";
        const normalizedDesc =
          rawDesc && depStr && arrStr
            ? rawDesc
                .replace(/출발\s*:\s*\d{2}:\d{2}/, `출발: ${depStr}`)
                .replace(/도착\s*:\s*\d{2}:\d{2}/, `도착: ${arrStr}`)
            : rawDesc;

        // 줄바꿈이 공백으로 치환된 경우("🚗 22:41 23:20")까지 포함하여 KST 표준 제목과 비교
        const needsSummaryPatch =
          summary !== standardSummary ||
          summary.replace(/\s+/g, " ") !== standardSummary.replace(/\s+/g, " ");
        const needsDescPatch = normalizedDesc !== rawDesc;
        const needsColorPatch = event.colorId !== "8";
        const needsLocationPatch = Boolean(event.location);

        if (needsSummaryPatch || needsDescPatch || needsColorPatch || needsLocationPatch) {
          // 메모리 객체 즉시 업데이트
          event.summary = standardSummary;
          event.description = normalizedDesc;
          event.colorId = "8";
          event.location = "";

          const patchRequestBody: any = {
            summary: standardSummary,
            description: normalizedDesc,
            colorId: "8",
            location: "",
          };

          // extendedProperties 내부에 과거 UTC 오차 제목이 저장되어 있다면 함께 갱신
          if (event.extendedProperties?.private?.lectureData) {
            try {
              const parsedData = JSON.parse(event.extendedProperties.private.lectureData);
              parsedData.summary = standardSummary;
              if (parsedData.notes && depStr && arrStr) {
                parsedData.notes = String(parsedData.notes)
                  .replace(/출발\s*:\s*\d{2}:\d{2}/, `출발: ${depStr}`)
                  .replace(/도착\s*:\s*\d{2}:\d{2}/, `도착: ${arrStr}`);
              }
              const updatedJson = JSON.stringify(parsedData);
              event.extendedProperties.private.lectureData = updatedJson;
              patchRequestBody.extendedProperties = {
                private: {
                  lectureData: updatedJson,
                },
              };
            } catch {}
          }

          // 구글 캘린더 원본 서버에 자동 일괄 PATCH 동기화 태스크 등록 (Rate Limit 방지를 위해 순차/소규모 배치 실행)
          autoPatchTasks.push(async () => {
            try {
              await calendar.events.patch({
                calendarId: "primary",
                eventId: event.id,
                requestBody: patchRequestBody,
              });
              console.log(`[Google Sync] 출발일정(${event.id}) 표준화 완료 -> ${standardSummary}`);
              return true;
            } catch (err: any) {
              console.error(`[Google Sync] 출발일정(${event.id}) 1차 패치 실패, 재시도:`, err?.message || err);
              try {
                await new Promise((r) => setTimeout(r, 250));
                await calendar.events.patch({
                  calendarId: "primary",
                  eventId: event.id,
                  requestBody: patchRequestBody,
                });
                return true;
              } catch (retryErr: any) {
                console.error(`[Google Sync] 출발일정(${event.id}) 최종 패치 실패:`, retryErr?.message || retryErr);
                return false;
              }
            }
          });
        }
      }
    });

    let patchedCount = 0;
    if (autoPatchTasks.length > 0) {
      console.log(`[Google Sync] ${autoPatchTasks.length}개 출발일정 구글 캘린더 표준화 동기화 시작...`);
      const BATCH_SIZE = 4;
      for (let i = 0; i < autoPatchTasks.length; i += BATCH_SIZE) {
        const batch = autoPatchTasks.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map((fn) => fn()));
        patchedCount += batchResults.filter(Boolean).length;
      }
      console.log(`[Google Sync] 출발일정 표준화 동기화 완료: ${patchedCount}/${autoPatchTasks.length}개 성공.`);
    }

    const retroactivePatchTasks: Array<() => Promise<boolean>> = [];
    const rawMappedLectures: LectureItem[] = activeValidItems.map((ev) => {
      const it = mapEventToLectureItem(ev);
      // 구글 캘린더에서 별도 colorId를 지정하지 않은 일정은 사용자의 주 캘린더 색상(진한 남색 #3f51b5) 100% 일치 적용
      if (!it.googleColorId && !it.isTravelItem) {
        it.calendarDefaultBg = primaryBgColor;
      }

      // 🔄 이미 구글 캘린더에 등록되어 있던 일정에 대해 최신 판정 기준, 기관명 정제 규칙,
      //    그리고 '강의' 일정(isLecture === true)의 1~7번 표준 항목/줄바꿈 텍스트를 구글 캘린더에 100% 동일하게 소급 적용 동기화
      if (!it.isTravelItem && ev.id) {
        let needsRetroPatch = false;
        const origLoc = (ev.location || "").trim();
        if (origLoc && origLoc !== (it.rawLocation || "").trim()) {
          needsRetroPatch = true;
        }
        if (ev.extendedProperties?.private?.lectureData) {
          try {
            const oldSaved = JSON.parse(ev.extendedProperties.private.lectureData);
            if (
              Boolean(oldSaved.isLecture) !== Boolean(it.isLecture) ||
              (oldSaved.organization || "").trim() !== (it.organization || "").trim()
            ) {
              needsRetroPatch = true;
            }
          } catch {}
        }

        const expectedDescription = formatLectureDescription(it);
        if (it.isLecture) {
          const currentGoogleDesc = (ev.description || "").replace(/\r\n/g, "\n").trim();
          const targetLectureDesc = expectedDescription.replace(/\r\n/g, "\n").trim();
          if (currentGoogleDesc !== targetLectureDesc) {
            needsRetroPatch = true;
          }
        }

        if (needsRetroPatch) {
          const updatedProps = formatLectureToPrivateProps(it);
          const targetEventId = String(ev.id);
          retroactivePatchTasks.push(async () => {
            const requestBody = {
              location: it.rawLocation || "",
              description: expectedDescription,
              extendedProperties: {
                private: {
                  lectureData: JSON.stringify(updatedProps),
                },
              },
            };
            try {
              await calendar.events.patch({
                calendarId: "primary",
                eventId: targetEventId,
                requestBody,
              });
              console.log(
                `[Google Sync] 기존 일정 1~7번 양식/소급 정제 반영 완료(${targetEventId}, ${it.summary}): isLecture=${it.isLecture}, org="${it.organization}"`
              );
              return true;
            } catch (err: any) {
              try {
                await new Promise((r) => setTimeout(r, 250));
                await calendar.events.patch({
                  calendarId: "primary",
                  eventId: targetEventId,
                  requestBody,
                });
                return true;
              } catch (retryErr: any) {
                console.warn(`[Google Sync] 기존 일정 소급 패치 실패(${targetEventId}):`, retryErr?.message || retryErr);
                return false;
              }
            }
          });
        }
      }

      return it;
    });

    if (retroactivePatchTasks.length > 0) {
      const RETRO_BATCH_SIZE = 4;
      for (let i = 0; i < retroactivePatchTasks.length; i += RETRO_BATCH_SIZE) {
        const batch = retroactivePatchTasks.slice(i, i + RETRO_BATCH_SIZE);
        const results = await Promise.all(batch.map((fn) => fn()));
        patchedCount += results.filter(Boolean).length;
      }
    }

    // 🔗 동일 날짜·동일 기관에서 10분~20분(최대 30분) 간격으로 연속 진행되는 분할 강의들을
    // 1개의 긴 강의 일정으로 자동 병합하고 제목 뒤에 (N) 표시 (병합된 나머지 분할 강의는 구글 캘린더에서도 자동 정리)
    const mergeSyncPromises: Promise<any>[] = [];
    const mappedLectures = mergeConsecutiveLectures(rawMappedLectures, {
      maxGapMinutes: 30,
      onMergedAway: (mergedAwayItems, mergedPrimaryItems) => {
        for (const away of mergedAwayItems) {
          if (away.id && !away.id.startsWith("travel_") && !away.id.startsWith("local_")) {
            mergeSyncPromises.push(
              calendar.events
                .delete({
                  calendarId: "primary",
                  eventId: away.id,
                })
                .catch((err) => {
                  console.warn(`[Google Sync] 연속강의 병합으로 분할 일정(${away.id}) 삭제 실패:`, err?.message || err);
                })
            );
          }
        }

        for (const primary of mergedPrimaryItems) {
          if (primary.id && !primary.id.startsWith("travel_") && !primary.id.startsWith("local_")) {
            const privateProps = formatLectureToPrivateProps(primary);
            const dStart = new Date(primary.startDateTime);
            const dEnd = new Date(primary.endDateTime);
            mergeSyncPromises.push(
              calendar.events
                .patch({
                  calendarId: "primary",
                  eventId: primary.id,
                  requestBody: {
                    summary: primary.summary,
                    location: primary.rawLocation !== undefined ? primary.rawLocation : (primary.orgAddress || primary.organization || ""),
                    description: formatLectureDescription(primary),
                    start: {
                      dateTime: isNaN(dStart.getTime()) ? primary.startDateTime : dStart.toISOString(),
                      timeZone: "Asia/Seoul",
                    },
                    end: {
                      dateTime: isNaN(dEnd.getTime()) ? primary.endDateTime : dEnd.toISOString(),
                      timeZone: "Asia/Seoul",
                    },
                    extendedProperties: {
                      private: {
                        lectureData: JSON.stringify(privateProps),
                      },
                    },
                  },
                })
                .catch((err) => {
                  console.warn(`[Google Sync] 연속강의 병합 대표 일정(${primary.id}) 패치 실패:`, err?.message || err);
                })
            );
          }
        }
      },
    });

    if (mergeSyncPromises.length > 0) {
      await Promise.allSettled(mergeSyncPromises);
    }

    return NextResponse.json({
      success: true,
      events: mappedLectures,
      patchedCount,
      deletedPickleCount: deletedEventIds.size,
      deletedPassedTravelCount: passedTravelIds.size,
    });
  } catch (error: any) {
    console.error("캘린더 일정 조회 실패:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "캘린더 일정 조회 오류" },
      { status: 500 }
    );
  }
}

// 일정 수정 (개별 및 다중 일괄 지원: 완료 상태, 수납 상태, 11개 필드, 시간, 색상 colorId 업데이트)
export async function PATCH(req: NextRequest) {
  try {
    const session: any = await getServerSession(authOptions);
    const body: { item?: LectureItem; items?: LectureItem[] } = await req.json();
    const rawItems: LectureItem[] = body.items || (body.item ? [body.item] : []);

    const validItems = rawItems.filter((it) => it && it.id);
    if (validItems.length === 0) {
      return NextResponse.json({ success: false, message: "유효하지 않은 일정 데이터입니다." }, { status: 400 });
    }

    if (!session || !session.accessToken) {
      return NextResponse.json({
        success: true,
        message: "로컬 모드로 업데이트되었습니다.",
        item: validItems[0],
        items: validItems,
      });
    }

    const calendar = getCalendarClient(session.accessToken);
    const updatedResults: LectureItem[] = [];

    for (const item of validItems) {
      const isTravel =
        Boolean(item.isTravelItem) ||
        (item.summary || "").startsWith("🚗") ||
        (item.summary || "").includes("출발");

      const effectiveSummary =
        isTravel && item.startDateTime && item.endDateTime
          ? formatTravelSummary(item.startDateTime, item.endDateTime)
          : item.summary;

      const normalizedPatchItem: LectureItem = {
        ...item,
        summary: effectiveSummary,
      };
      const privateProps = formatLectureToPrivateProps(normalizedPatchItem);

      const patchPayload: any = {
        summary: effectiveSummary,
        location: isTravel ? "" : (item.rawLocation !== undefined ? item.rawLocation : (item.orgAddress || item.organization || "")),
        description: formatLectureDescription(normalizedPatchItem),
        extendedProperties: {
          private: {
            lectureData: JSON.stringify(privateProps),
          },
        },
      };

      // 시간 수정 (출발시간 덮어쓰기 등) - 종일 일정(YYYY-MM-DD 등)과 시간 지정 일정 전환 시에도 400 오류가 발생하지 않도록 date/dateTime 상호 초기화
      const patchRange = getEventDateRange(item.startDateTime, item.endDateTime);
      const isAllDayPatch = Boolean(
        patchRange &&
        (patchRange.isAllDay ||
          /^\d{4}-\d{2}-\d{2}$/.test((item.startDateTime || "").trim()) ||
          ((item.startDateTime || "").includes("T00:00:00") &&
            ((item.endDateTime || "").includes("T00:00:00") || (item.endDateTime || "").includes("T23:59"))))
      );

      if (isAllDayPatch && patchRange) {
        // 구글 캘린더 종일 일정 규격: end.date는 exclusive(+1일)이어야 하므로 항상 endDayStr + 1일
        const exclusiveEndDate = addDaysToDateStr(patchRange.endDayStr, 1);
        patchPayload.start = {
          date: patchRange.startDayStr,
          dateTime: null,
        };
        patchPayload.end = {
          date: exclusiveEndDate,
          dateTime: null,
        };
      } else {
        if (item.startDateTime) {
          const dStart = parseKstDate(item.startDateTime);
          patchPayload.start = {
            date: null,
            dateTime: isNaN(dStart.getTime()) ? item.startDateTime : formatKstIsoString(dStart),
            timeZone: "Asia/Seoul",
          };
        }
        if (item.endDateTime) {
          const dEnd = parseKstDate(item.endDateTime);
          patchPayload.end = {
            date: null,
            dateTime: isNaN(dEnd.getTime()) ? item.endDateTime : formatKstIsoString(dEnd),
            timeZone: "Asia/Seoul",
          };
        }
      }

      // 구글 캘린더 색상 변경 (1~11번) 또는 기본 색상으로 복원
      if (item.googleColorId) {
        patchPayload.colorId = item.googleColorId === "teal" ? "7" : item.googleColorId;
      } else {
        // 빈 문자열이거나 미지정인 경우 구글 주 캘린더 기본 색상(남색)으로 복원
        patchPayload.colorId = null;
      }

      try {
        const res = await calendar.events.patch({
          calendarId: "primary",
          eventId: item.id,
          requestBody: patchPayload,
        });

        const serverUpdated = res.data.updated || new Date().toISOString();
        updatedResults.push({
          ...item,
          updatedAt: serverUpdated,
        });
      } catch (patchErr: any) {
        console.error(`[Google Sync] 일정(${item.id}) 1차 패치 실패, 압축 재시도:`, patchErr?.message || patchErr);
        try {
          const compactProps: Record<string, any> = {
            isLecture: Boolean(item.isLecture),
            manualLectureOverride: item.manualLectureOverride,
            isTravelItem: Boolean(item.isTravelItem),
            organization: item.organization || "",
            orgAddress: item.orgAddress || "",
            contactPerson: item.contactPerson || "",
            contactPhone1: item.contactPhone1 || "",
            contactPhone2: item.contactPhone2 || "",
            visitLocation: item.visitLocation || "",
            lectureLocation: item.lectureLocation || "",
            fee: item.fee || 0,
            isCompleted: Boolean(item.isCompleted),
            isPaid: Boolean(item.isPaid),
            paidDate: item.isPaid ? (item.paidDate || "") : "",
            relatedLectureId: item.relatedLectureId || "",
            updatedAt: item.updatedAt || new Date().toISOString(),
          };
          const retryRes = await calendar.events.patch({
            calendarId: "primary",
            eventId: item.id,
            requestBody: {
              ...patchPayload,
              extendedProperties: {
                private: {
                  lectureData: JSON.stringify(compactProps),
                },
              },
            },
          });
          const serverUpdated = retryRes.data.updated || new Date().toISOString();
          updatedResults.push({
            ...item,
            updatedAt: serverUpdated,
          });
        } catch (retryErr: any) {
          console.error(`[Google Sync] 일정(${item.id}) 최종 패치 실패:`, retryErr?.message || retryErr);
        }
      }
    }

    if (updatedResults.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message: "구글 캘린더 서버에 변경사항을 저장하지 못했습니다.",
          updatedCount: 0,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `${updatedResults.length}건의 일정이 구글 캘린더에 성공적으로 저장되었습니다.`,
      item: updatedResults[0],
      items: updatedResults,
      updatedCount: updatedResults.length,
    });
  } catch (error: any) {
    console.error("일정 업데이트 실패:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "일정 업데이트 실패" },
      { status: 500 }
    );
  }
}

// 다중 일정 일괄 생성
export async function POST(req: NextRequest) {
  try {
    const session: any = await getServerSession(authOptions);
    const body: { items: Partial<LectureItem>[] } = await req.json();
    const { items } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ success: false, message: "등록할 일정이 없습니다." }, { status: 400 });
    }

    if (!session || !session.accessToken) {
      const localItems: LectureItem[] = items.map((it, idx) => ({
        id: "local_" + Date.now() + "_" + idx,
        summary: it.summary || `${it.organization || "강의"} 특강`,
        startDateTime: it.startDateTime || new Date().toISOString(),
        endDateTime: it.endDateTime || new Date().toISOString(),
        rawLocation: it.rawLocation ?? it.orgAddress ?? "",
        rawDescription: it.rawDescription ?? it.notes ?? "",
        lectureTopic: it.lectureTopic || "",
        organization: it.organization || "",
        orgAddress: it.orgAddress || "",
        contactPerson: it.contactPerson || "",
        contactPhone1: it.contactPhone1 || "",
        contactPhone2: it.contactPhone2 || "",
        visitLocation: it.visitLocation || "",
        lectureLocation: it.lectureLocation || "",
        fee: it.fee || 0,
        parking: it.parking || "",
        supplies: it.supplies || "",
        notes: it.notes || "",
        isCompleted: Boolean(it.isCompleted),
        isPaid: Boolean(it.isPaid),
        isLecture: it.isLecture,
        isTravelItem: it.isTravelItem,
        googleColorId: it.googleColorId,
      }));

      return NextResponse.json({
        success: true,
        message: "로컬 모드로 일괄 등록되었습니다.",
        createdCount: localItems.length,
        items: localItems,
      });
    }

    const calendar = getCalendarClient(session.accessToken);
    const createdList: LectureItem[] = [];

    for (const it of items) {
      const isTravel = Boolean(it.isTravelItem) || (it.summary || "").startsWith("🚗") || (it.summary || "").includes("출발");

      // 날짜/시간 문자열을 한국 표준시(KST) 기준 RFC3339 표준 ISO 형식(+09:00 타임존 포함)으로 안전하게 변환
      const parsedStart = it.startDateTime ? parseKstDate(it.startDateTime) : new Date();
      const safeStartDate = isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
      const safeStartIso = formatKstIsoString(safeStartDate) || safeStartDate.toISOString();

      const parsedEnd = it.endDateTime ? parseKstDate(it.endDateTime) : new Date(safeStartDate.getTime() + 3600000);
      const safeEndDate =
        isNaN(parsedEnd.getTime()) || parsedEnd.getTime() <= safeStartDate.getTime()
          ? new Date(safeStartDate.getTime() + 3600000)
          : parsedEnd;
      const safeEndIso = formatKstIsoString(safeEndDate) || safeEndDate.toISOString();

      const summary = isTravel
        ? formatTravelSummary(safeStartIso, safeEndIso)
        : it.summary || `[강의] ${it.organization || "출강"}`;

      const description = formatLectureDescription(it);

      const normalizedItem: LectureItem = {
        ...(it as LectureItem),
        summary,
        startDateTime: safeStartIso,
        endDateTime: safeEndIso,
      };
      const privateProps = formatLectureToPrivateProps(normalizedItem);

      const range = getEventDateRange(it.startDateTime, it.endDateTime);
      const isAllDayEvent = Boolean(
        range &&
        (range.isAllDay ||
          /^\d{4}-\d{2}-\d{2}$/.test((it.startDateTime || "").trim()) ||
          ((it.startDateTime || "").includes("T00:00:00") &&
            ((it.endDateTime || "").includes("T00:00:00") || (it.endDateTime || "").includes("T23:59"))))
      );

      const requestBody: any = {
        summary,
        location: isTravel ? "" : (it.rawLocation !== undefined ? it.rawLocation : (it.orgAddress || it.organization || "")),
        description,
        extendedProperties: {
          private: {
            lectureData: JSON.stringify(privateProps),
          },
        },
      };

      if (isAllDayEvent && range) {
        // 💡 구글 캘린더 종일 일정(All-day event) 표준 규격:
        // start.date = "YYYY-MM-DD", end.date = "YYYY-MM-DD" (구글 캘린더 end.date는 exclusive이므로 +1일)
        const exclusiveEndDate = addDaysToDateStr(range.endDayStr, 1);
        requestBody.start = {
          date: range.startDayStr,
        };
        requestBody.end = {
          date: exclusiveEndDate,
        };
      } else {
        requestBody.start = {
          dateTime: safeStartIso,
          timeZone: "Asia/Seoul",
        };
        requestBody.end = {
          dateTime: safeEndIso,
          timeZone: "Asia/Seoul",
        };
      }

      if (it.googleColorId) {
        requestBody.colorId = it.googleColorId;
      } else if (isTravel) {
        requestBody.colorId = "8"; // 구글 캘린더 기본 회색
      }

      const res = await calendar.events.insert({
        calendarId: "primary",
        requestBody,
      });

      if (res.data) {
        createdList.push(mapEventToLectureItem(res.data));
      }
    }

    return NextResponse.json({
      success: true,
      message: `${createdList.length}건의 일정이 등록되었습니다.`,
      createdCount: createdList.length,
      items: createdList,
    });
  } catch (error: any) {
    console.error("일괄 등록 실패:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "일괄 등록 실패" },
      { status: 500 }
    );
  }
}

// 일정 삭제 (DELETE)
export async function DELETE(req: NextRequest) {
  try {
    const session: any = await getServerSession(authOptions);
    const { searchParams } = new URL(req.url);
    let eventId = searchParams.get("id");

    if (!eventId) {
      try {
        const body = await req.json();
        eventId = body.id;
      } catch {
        // body 파싱 실패 시 무시
      }
    }

    if (!eventId) {
      return NextResponse.json(
        { success: false, message: "삭제할 일정 ID가 누락되었습니다." },
        { status: 400 }
      );
    }

    // 구글 로그인 세션이 없는 경우 로컬 삭제 성공 처리
    if (!session || !session.accessToken) {
      return NextResponse.json({
        success: true,
        message: "로컬에서 일정이 삭제되었습니다.",
        id: eventId,
      });
    }

    // 구글 캘린더에서 실제 삭제 (이미 삭제된 404/410 상태는 정상 성공으로 처리)
    const calendar = getCalendarClient(session.accessToken);
    try {
      await calendar.events.delete({
        calendarId: "primary",
        eventId,
      });
    } catch (delErr: any) {
      const status = delErr?.code || delErr?.status || delErr?.response?.status;
      if (status !== 404 && status !== 410) {
        throw delErr;
      }
    }

    // 삭제된 일정이 강의 일정인 경우, 구글 캘린더에 남아있을 수 있는 연관 출발 일정(relatedLectureId === eventId)도 함께 검색하여 삭제
    try {
      const travelSearchRes = await calendar.events.list({
        calendarId: "primary",
        q: "🚗",
        singleEvents: true,
        maxResults: 250,
      });
      const travelEvents = travelSearchRes.data.items || [];
      const linkedTravelDeletes: Promise<any>[] = [];

      for (const ev of travelEvents) {
        if (!ev.id || ev.id === eventId) continue;
        try {
          const rawProps = ev.extendedProperties?.private?.lectureData;
          if (rawProps) {
            const parsed = JSON.parse(rawProps);
            if (parsed?.relatedLectureId === eventId) {
              linkedTravelDeletes.push(
                calendar.events
                  .delete({
                    calendarId: "primary",
                    eventId: ev.id,
                  })
                  .catch(() => {})
              );
            }
          }
        } catch {
          // JSON 파싱 실패 무시
        }
      }

      if (linkedTravelDeletes.length > 0) {
        await Promise.allSettled(linkedTravelDeletes);
      }
    } catch (searchErr) {
      console.warn("[DELETE] 연관 출발 일정 검색 및 정리 중 오류:", searchErr);
    }

    return NextResponse.json({
      success: true,
      message: "구글 캘린더에서 일정이 성공적으로 삭제되었습니다.",
      id: eventId,
    });
  } catch (error: any) {
    console.error("일정 삭제 실패:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "일정 삭제 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
