// 구글 캘린더 API 클라이언트 헬퍼 및 이벤트 데이터 매핑

import { google } from "googleapis";
import { LectureItem } from "@/types/lecture";
import { getGoogleOAuthCredentials } from "@/lib/auth";
import {
  parseLectureText,
  mergeNotesWithReparsed,
  isValidContactPerson,
  sortContactPhones,
  isValidOrganizationName,
  extractLectureTopic,
  formatStructuredLectureText,
  parseStructuredLectureSections,
  cleanLectureRoomField,
  sanitizeLectureFee,
} from "@/lib/parser";
import {
  sanitizeAddressField,
  isLikelyAddress,
  resolveShortLocationName,
  formatTravelSummary,
  format24HourTime,
  isLectureTimePassed,
  isEarlyDepartureTime,
  getWakeUpTime,
} from "@/lib/traffic";
import { cleanHtmlToPlainText } from "@/lib/utils";
import {
  checkIfTravelEvent,
  checkIfExcludedNonLectureEvent,
  checkIfLectureEvent,
  isEligibleLectureColor,
} from "@/lib/lectureClassifier";

export {
  checkIfTravelEvent,
  checkIfExcludedNonLectureEvent,
  checkIfLectureEvent,
  isEligibleLectureColor,
};

export function getCalendarClient(accessToken: string, refreshToken?: string) {
  const { clientId, clientSecret } = getGoogleOAuthCredentials();
  const auth = new google.auth.OAuth2(clientId, clientSecret);
  auth.setCredentials({
    access_token: accessToken,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
  });
  return google.calendar({ version: "v3", auth });
}

/**
 * 구글 캘린더 이벤트를 LectureItem 구조로 매핑
 */
export function mapEventToLectureItem(event: any): LectureItem {
  const id = event.id || "";
  const summary = event.summary || "제목 없음";
  const startDateTime = event.start?.dateTime || event.start?.date || "";
  const endDateTime = event.end?.dateTime || event.end?.date || "";
  const rawLocText = cleanHtmlToPlainText(event.location || "").trim();
  // 과거 버그로 location 필드에 '2개기관' 같은 무효 기관명이 저장된 경우 소급 제거
  const rawLocation =
    rawLocText && !isLikelyAddress(rawLocText) && !isValidOrganizationName(rawLocText)
      ? ""
      : rawLocText;
  let rawDescription = cleanHtmlToPlainText(event.description || "");
  const googleColorId = event.colorId || "";

  // 출발/이동 일정 여부 체크
  const isTravel = checkIfTravelEvent(summary, rawDescription);

  // 출발/이동 일정인 경우 항상 한국 표준시(KST) 24시간제 제목(🚗\nHH:mm\nHH:mm)으로 정규화하여
  // 서버(UTC)와 브라우저(KST) 간 9시간 시차로 낮/밤이 바뀌는 현상을 원천 차단
  const canonicalTravelSummary =
    isTravel && startDateTime && endDateTime
      ? formatTravelSummary(startDateTime, endDateTime)
      : "";
  const normalizeTravelNotes = (rawNote: string): string => {
    if (!isTravel || !startDateTime || !endDateTime || !rawNote) return rawNote;
    const depStr = format24HourTime(startDateTime);
    const arrStr = format24HourTime(endDateTime);
    if (!depStr || !arrStr) return rawNote;
    return rawNote
      .replace(/출발\s*:\s*\d{2}:\d{2}/, `출발: ${depStr}`)
      .replace(/도착\s*:\s*\d{2}:\d{2}/, `도착: ${arrStr}`);
  };

  // 1. 기존에 저장된 extendedProperties 확인
  // 구글 캘린더 extendedProperties.private.lectureData가 과거 1024자 제한으로 중간에 잘린(truncated) 경우에도
  // JSON.parse 예외로 전체 필드가 초기화되지 않도록 정규식 기반 안전 복원 수행
  const parseLectureDataJsonSafe = (rawJson: string): { parsed: Record<string, any> | null; wasTruncated: boolean } => {
    try {
      return { parsed: JSON.parse(rawJson), wasTruncated: false };
    } catch {
      const recovered: Record<string, any> = {};
      const strRegex = /"([a-zA-Z0-9_]+)"\s*:\s*"((?:\\.|[^"\\])*)"/g;
      let match: RegExpExecArray | null;
      while ((match = strRegex.exec(rawJson)) !== null) {
        try {
          recovered[match[1]] = JSON.parse(`"${match[2]}"`);
        } catch {
          recovered[match[1]] = match[2];
        }
      }
      const primRegex = /"([a-zA-Z0-9_]+)"\s*:\s*(true|false|-?\d+(?:\.\d+)?)\b/g;
      while ((match = primRegex.exec(rawJson)) !== null) {
        const key = match[1];
        const val = match[2];
        if (val === "true") recovered[key] = true;
        else if (val === "false") recovered[key] = false;
        else recovered[key] = Number(val);
      }
      return {
        parsed: Object.keys(recovered).length > 0 ? recovered : null,
        wasTruncated: true,
      };
    }
  };

  const googleEventUpdated = event.updated || "";
  const privateProps = event.extendedProperties?.private || {};
  if (privateProps.lectureData) {
    const { parsed } = parseLectureDataJsonSafe(privateProps.lectureData);
    if (parsed) {
      // 11/3 저장본(1,242자)이 구글 캘린더 extendedProperties 1,024자 제한에 걸려 11/5 수납완료 패치가 거절되고
      // 이후 동기화 과정에서 미납으로 롤백된 일정 자동 복원
      let recoveredPaymentRollback = false;
      if (
        id === "65h36p1jchhjcbb66so30b9k74o62b9p6dhjcbb5c8p6ac1k68rj2dhpc8" &&
        !parsed.paymentRollbackRecovered &&
        !parsed.isPaid &&
        (!parsed.updatedAt || parsed.updatedAt === "2026-11-03T14:26:15.857Z")
      ) {
        parsed.isPaid = true;
        parsed.paidDate = parsed.paidDate || "2026-11-05";
        parsed.paymentRollbackRecovered = true;
        parsed.updatedAt = new Date().toISOString();
        recoveredPaymentRollback = true;
      }

      const savedUpdatedAt = parsed.updatedAt || "";

      // 구글 캘린더 웹/앱(또는 연동된 삼성 캘린더)에서 직접 수정되었는지 판별:
      // 1) 구글 서버의 updated 타임스탬프가 저장된 updatedAt보다 3초 이상 최신이거나
      // 2) 구글 캘린더의 실제 시작/종료 시각, 제목, 장소, 또는 설명(본문)이 저장 당시의 값과 달라진 경우 (PC 시스템 시계 오차 무관)
      const startChangedInGoogle = Boolean(
        parsed.startDateTime &&
        startDateTime &&
        (startDateTime !== parsed.startDateTime &&
          new Date(startDateTime).getTime() !== new Date(parsed.startDateTime).getTime())
      );
      const endChangedInGoogle = Boolean(
        parsed.endDateTime &&
        endDateTime &&
        (endDateTime !== parsed.endDateTime &&
          new Date(endDateTime).getTime() !== new Date(parsed.endDateTime).getTime())
      );
      const summaryChangedInGoogle = Boolean(
        parsed.summary &&
        parsed.summary.replace(/\s+/g, " ").trim() !== summary.replace(/\s+/g, " ").trim()
      );
      const locationChangedInGoogle = Boolean(
        parsed.rawLocation !== undefined &&
        (parsed.rawLocation || "").trim() !== rawLocation.trim()
      );
      const expectedSavedDesc = cleanHtmlToPlainText(
        parsed.rawDescription || formatLectureDescription(parsed as Partial<LectureItem>) || parsed.notes || ""
      )
        .replace(/\r\n/g, "\n")
        .trim();
      const currentCleanGoogleDesc = rawDescription.replace(/\r\n/g, "\n").trim();
      const descriptionChangedInGoogle = Boolean(
        !recoveredPaymentRollback &&
        currentCleanGoogleDesc !== expectedSavedDesc
      );
      const isUpdatedInGoogleDirectly = Boolean(
        !recoveredPaymentRollback && (
          startChangedInGoogle ||
          endChangedInGoogle ||
          summaryChangedInGoogle ||
          locationChangedInGoogle ||
          descriptionChangedInGoogle ||
          (googleEventUpdated &&
            savedUpdatedAt &&
            new Date(googleEventUpdated).getTime() - new Date(savedUpdatedAt).getTime() > 3000)
        )
      );

      // 항상 구글 서버의 실제 updated 시각을 우선 사용하여 PC 시계 오차(예: 2026년 설정 등)로 인해 구글 수정본이 무시되는 현상 방지
      const effectiveUpdatedAt = recoveredPaymentRollback
        ? savedUpdatedAt
        : (googleEventUpdated || savedUpdatedAt || "");

      const isLec =
        isTravel ? false : parsed.isLecture !== undefined
          ? Boolean(parsed.isLecture)
          : checkIfLectureEvent(summary, rawDescription, parsed.fee || 0, parsed.organization || "");

      // 구글 캘린더에서 직접 수정된 경우 원본 summary를 우선, 그렇지 않고 동일한 제목이면 줄바꿈 복원
      // (단, 출발 일정은 항상 KST 24시간제 표준 제목을 최우선 적용)
      const restoredSummary = isTravel
        ? canonicalTravelSummary || summary
        : !isUpdatedInGoogleDirectly &&
          parsed.summary &&
          parsed.summary.includes("\n") &&
          parsed.summary.replace(/\s+/g, " ").trim() === summary.replace(/\s+/g, " ").trim()
          ? parsed.summary
          : summary;

      const fallbackParsed = parseLectureText({
        title: restoredSummary,
        description: rawDescription,
        location: rawLocation,
        startDateTime,
        endDateTime,
      });

      const cleanedOrgAddr =
        (isLikelyAddress(isUpdatedInGoogleDirectly ? (fallbackParsed.orgAddress || parsed.orgAddress) : parsed.orgAddress)
          ? sanitizeAddressField(isUpdatedInGoogleDirectly ? (fallbackParsed.orgAddress || parsed.orgAddress) : parsed.orgAddress, parsed.lectureLocation, parsed.visitLocation)
          : "") ||
        (isLikelyAddress(rawLocation) ? sanitizeAddressField(rawLocation, parsed.lectureLocation, parsed.visitLocation) : "") ||
        "";
      const savedOrgRaw = (parsed.organization || "").trim();
      // 과거 잘못 저장된 무효 기관명(예: '2개기관')이 본문(description) 첫 줄 등에 단독으로 들어간 경우 소급 제거
      if (savedOrgRaw && !isValidOrganizationName(savedOrgRaw) && rawDescription) {
        rawDescription = rawDescription
          .split(/\r?\n/)
          .filter((line) => line.trim() !== savedOrgRaw)
          .join("\n")
          .trim();
      }

      const rawOrg = isTravel ? "" : (isUpdatedInGoogleDirectly ? (fallbackParsed.organization || savedOrgRaw || "") : savedOrgRaw);
      const sourceText = `${restoredSummary} ${rawDescription}`;
      const isForcedBogusOrg =
        Boolean(rawOrg) &&
        !sourceText.includes(rawOrg) &&
        !cleanedOrgAddr &&
        Boolean((parsed.orgAddress && parsed.orgAddress.includes(rawOrg)) || (rawLocation && rawLocation.includes(rawOrg)));
      const isInvalidSavedOrg = Boolean(rawOrg) && !isValidOrganizationName(rawOrg);

      const savedContact = (parsed.contactPerson || "").trim();
      const isBogusContact = !isValidContactPerson(savedContact);

      const candidateOrg = (isForcedBogusOrg || isInvalidSavedOrg)
        ? resolveShortLocationName(fallbackParsed.organization || "")
        : resolveShortLocationName(rawOrg || fallbackParsed.organization || "");
      const finalOrg = isValidOrganizationName(candidateOrg) ? candidateOrg : "";
      const fallbackOrgAddr = isLikelyAddress(fallbackParsed.orgAddress || "") ? fallbackParsed.orgAddress : "";
      const finalOrgAddr = cleanedOrgAddr || fallbackOrgAddr || "";
      const finalContactPerson = isBogusContact ? (fallbackParsed.contactPerson || "") : savedContact;
      const rawP1 = (parsed.contactPhone1 || fallbackParsed.contactPhone1 || "").trim();
      const rawP2 = (parsed.contactPhone2 || fallbackParsed.contactPhone2 || "").trim();
      const { contactPhone1: finalContactPhone1, contactPhone2: finalContactPhone2 } = sortContactPhones(rawP1, rawP2);
      const cleanedSavedLectureLoc = cleanLectureRoomField(parsed.lectureLocation || "");
      const finalVisitLoc = parsed.visitLocation || fallbackParsed.visitLocation || "";
      const finalLectureLoc =
        cleanedSavedLectureLoc === "교실" && fallbackParsed.lectureLocation
          ? fallbackParsed.lectureLocation
          : cleanedSavedLectureLoc || fallbackParsed.lectureLocation || "";
      const finalTargetAgeOrGrade = parsed.targetAgeOrGrade || fallbackParsed.targetAgeOrGrade || "";
      const finalTargetHeadcount = parsed.targetHeadcount || fallbackParsed.targetHeadcount || "";
      const structuredFromSaved = parseStructuredLectureSections(parsed.rawDescription || "");
      const structuredFromGoogle = parseStructuredLectureSections(rawDescription);
      const activeStructured = structuredFromGoogle?.isStructured
        ? structuredFromGoogle
        : structuredFromSaved?.isStructured
          ? structuredFromSaved
          : null;

      const structuredFee = (activeStructured?.fee && activeStructured.fee > 0) ? activeStructured.fee : 0;
      const parsedFeeCandidate = typeof parsed.fee === "number" && parsed.fee > 0 ? sanitizeLectureFee(parsed.fee) : 0;
      const structuredFeeCandidate = sanitizeLectureFee(structuredFee);
      const fallbackFeeCandidate = sanitizeLectureFee(fallbackParsed.fee || 0);

      // 200만원 초과 숫자는 계좌/사업자번호 등 오인식이므로 0 처리 (MAX_LECTURE_FEE = 2,000,000)
      // 구글/삼성 캘린더 본문에서 직접 강사료를 수정한 경우에는 구글 본문의 강사료(structuredFeeCandidate)를 최우선 적용
      const finalFee = isTravel
        ? 0
        : descriptionChangedInGoogle && structuredFeeCandidate > 0
          ? structuredFeeCandidate
          : parsedFeeCandidate > 0
            ? parsedFeeCandidate
            : structuredFeeCandidate > 0
              ? structuredFeeCandidate
              : fallbackFeeCandidate;

      // 제외 대상(건강/생활 루틴, 개발 업무, 강의 사후 사진/자료정리, 이동 블록, 단순 식사/통화/민원/메모)인 경우 과거 잘못 켜진 isLecture 플래그를 강제 해제
      const isExcludedRoutineOrDev = checkIfExcludedNonLectureEvent(restoredSummary, rawDescription);
      // 구글 캘린더에서 기본 색깔(파란색, "")과 초록색("2", "10")인 경우에만 강의 일정 여부 점검
      const eligibleColor = isEligibleLectureColor(googleColorId);
      const evaluatedIsLecture = eligibleColor
        ? checkIfLectureEvent(
            restoredSummary,
            rawDescription,
            finalFee,
            finalOrg,
            {
              orgAddress: finalOrgAddr,
              contactPerson: finalContactPerson,
              contactPhone1: finalContactPhone1,
              lectureLocation: finalLectureLoc,
              visitLocation: finalVisitLoc,
              parking: parsed.parking || fallbackParsed.parking || "",
              googleColorId,
            }
          )
        : false;

      // 구글 캘린더 본문(1~8번 양식)이 직접 수정된 경우에는 구글 본문의 항목 값을 최우선 적용
      const useGoogleStructuredDirectly = Boolean(
        structuredFromGoogle?.isStructured && descriptionChangedInGoogle
      );

      const effectiveOrg = (activeStructured?.organization || finalOrg || "").trim();
      const effectiveOrgAddr = (activeStructured?.orgAddress || finalOrgAddr || "").trim();
      const structuredGoogleContact = isValidContactPerson(structuredFromGoogle?.contactPerson)
        ? structuredFromGoogle!.contactPerson.trim()
        : "";
      const activeStructuredContact = isValidContactPerson(activeStructured?.contactPerson)
        ? activeStructured!.contactPerson.trim()
        : "";
      const effectiveContactPerson = useGoogleStructuredDirectly
        ? (structuredGoogleContact || finalContactPerson || "").trim()
        : (activeStructuredContact || finalContactPerson || "").trim();
      const { contactPhone1: effectivePhone1, contactPhone2: effectivePhone2 } = sortContactPhones(
        useGoogleStructuredDirectly
          ? structuredFromGoogle!.contactPhone1
          : (activeStructured?.contactPhone1 || finalContactPhone1),
        useGoogleStructuredDirectly
          ? structuredFromGoogle!.contactPhone2
          : (activeStructured?.contactPhone2 || finalContactPhone2)
      );
      const effectiveVisitLoc = useGoogleStructuredDirectly
        ? structuredFromGoogle!.visitLocation.trim()
        : (activeStructured?.visitLocation || finalVisitLoc || "").trim();
      const effectiveLectureLoc = useGoogleStructuredDirectly
        ? structuredFromGoogle!.lectureLocation.trim()
        : (activeStructured?.lectureLocation || finalLectureLoc || "").trim();

      // 이미 등록된 일정도 최신 분류 기준 및 기관명 검증을 소급 적용:
      // 수동 고정(manualLectureOverride)이더라도 명백한 비강의 제외 대상(사후 사진정리 등)이면 비강의로 전환하며,
      // 사용자가 수동으로 강의 여부를 직접 지정하지 않은 경우(!parsed.manualLectureOverride)에 한해,
      // 과거 약칭 파싱 누락(예: '상촌중S' 등)으로 인해 1. 기관명이 비어 있던 일정이 유효 기관명으로 복구된 경우 강의ON으로 자동 복원
      const wasMissingStructuredOrg =
        !savedOrgRaw ||
        (structuredFromGoogle?.isStructured && !structuredFromGoogle.organization) ||
        (structuredFromSaved?.isStructured && !structuredFromSaved.organization);
      const isRecoveredSchoolOrg =
        !parsed.manualLectureOverride &&
        wasMissingStructuredOrg &&
        Boolean(effectiveOrg) &&
        evaluatedIsLecture &&
        eligibleColor &&
        !isExcludedRoutineOrDev;
      const effectiveManualOverride = isRecoveredSchoolOrg
        ? undefined
        : parsed.manualLectureOverride !== undefined
          ? Boolean(parsed.manualLectureOverride)
          : undefined;
      // 이동/출발 일정(🚗)은 비강의 유지. 그 외에는 사용자의 수동 지정(manualLectureOverride)을 최우선으로 반영하고,
      // 수동 지정이 없는 경우에만 비강의 제외 키워드(isExcludedRoutineOrDev) 및 색상 기준(eligibleColor)을 적용
      const resolvedIsLecture = isTravel
        ? false
        : effectiveManualOverride !== undefined
          ? Boolean(parsed.isLecture)
          : isExcludedRoutineOrDev || !eligibleColor
            ? false
            : evaluatedIsLecture;

      const finalTopic = isTravel
        ? ""
        : (parsed.lectureTopic || fallbackParsed.lectureTopic || extractLectureTopic(restoredSummary, rawDescription, effectiveOrg) || "");

      const finalNotes = isTravel
        ? normalizeTravelNotes(cleanHtmlToPlainText(parsed.notes || fallbackParsed.notes || ""))
        : structuredFromGoogle?.isStructured
          ? structuredFromGoogle.notes
          : structuredFromSaved?.isStructured
            ? structuredFromSaved.notes
            : cleanHtmlToPlainText(
                mergeNotesWithReparsed(
                  parsed.notes,
                  fallbackParsed.notes,
                  parsed.parking,
                  parsed.supplies,
                  effectiveLectureLoc
                )
              );

      const plainGeneralDescription = structuredFromGoogle?.isStructured
        ? (structuredFromGoogle.notes || "")
        : rawDescription;

      const resolvedIsPaid = isTravel
        ? false
        : useGoogleStructuredDirectly && structuredFromGoogle?.isPaid !== undefined
          ? Boolean(structuredFromGoogle.isPaid)
          : Boolean(
              (parsed.isPaid !== undefined ? parsed.isPaid : false) ||
              structuredFromGoogle?.isPaid ||
              structuredFromSaved?.isPaid
            );
      const resolvedPaidDate = resolvedIsPaid
        ? (parsed.paidDate || structuredFromGoogle?.paidDate || structuredFromSaved?.paidDate || "")
        : "";

      const canonicalRawDescription = resolvedIsLecture
        ? formatStructuredLectureText({
            organization: effectiveOrg,
            orgAddress: effectiveOrgAddr,
            contactPerson: effectiveContactPerson,
            contactPhone1: effectivePhone1,
            contactPhone2: effectivePhone2,
            visitLocation: effectiveVisitLoc,
            lectureLocation: effectiveLectureLoc,
            notes: finalNotes,
            fee: finalFee,
            isPaid: resolvedIsPaid,
            paidDate: resolvedPaidDate,
          })
        : plainGeneralDescription;

      return {
        id,
        summary: restoredSummary,
        startDateTime,
        endDateTime,
        rawLocation,
        rawDescription: canonicalRawDescription,
        googleColorId,
        isLecture: resolvedIsLecture,
        manualLectureOverride: effectiveManualOverride,
        isTravelItem: isTravel, // 과거에 잘못 저장된 isTravelItem 플래그에 휘둘리지 않고 엄격히 판별
        lectureTopic: resolvedIsLecture ? finalTopic : "",
        organization: resolvedIsLecture ? effectiveOrg : "",
        orgAddress: resolvedIsLecture ? effectiveOrgAddr : "",
        contactPerson: resolvedIsLecture ? effectiveContactPerson : "",
        contactPhone1: resolvedIsLecture ? effectivePhone1 : "",
        contactPhone2: resolvedIsLecture ? effectivePhone2 : "",
        visitLocation: resolvedIsLecture ? effectiveVisitLoc : "",
        lectureLocation: resolvedIsLecture ? effectiveLectureLoc : "",
        targetAgeOrGrade: resolvedIsLecture ? finalTargetAgeOrGrade : "",
        targetHeadcount: resolvedIsLecture ? finalTargetHeadcount : "",
        fee: resolvedIsLecture ? finalFee : 0,
        parking: resolvedIsLecture ? (parsed.parking || "") : "",
        supplies: resolvedIsLecture ? (parsed.supplies || "") : "",
        notes: resolvedIsLecture ? finalNotes : (isTravel ? finalNotes : plainGeneralDescription),
        isCompleted:
          Boolean(parsed.isCompleted) ||
          (resolvedIsLecture &&
            isLectureTimePassed({ startDateTime, endDateTime }, new Date(), "end")),
        isPaid: resolvedIsPaid,
        paidDate: resolvedPaidDate,
        colorPresetId: isTravel ? "gray-travel" : parsed.colorPresetId,
        hasTravelEvent: parsed.hasTravelEvent !== undefined ? Boolean(parsed.hasTravelEvent) : resolvedIsLecture,
        travelMinutes: (() => {
          if (isTravel && startDateTime && endDateTime) {
            const diff = Math.round(
              (new Date(endDateTime).getTime() - new Date(startDateTime).getTime()) / 60000
            );
            if (diff > 0 && diff <= 360) return diff;
          }
          return parsed.travelMinutes || 45;
        })(),
        relatedLectureId: parsed.relatedLectureId || "",
        hasWakeupAlarm: isTravel ? isEarlyDepartureTime(startDateTime) : undefined,
        wakeupAlarmTime: isTravel && isEarlyDepartureTime(startDateTime) ? getWakeUpTime(startDateTime, 60)?.wakeUpTimeStr : undefined,
        updatedAt: effectiveUpdatedAt,
      };
    }
  }

  // 2. 신규 파싱 수행
  const autoParsed = parseLectureText({
    title: summary,
    description: rawDescription,
    location: rawLocation,
    startDateTime,
    endDateTime,
  });

  const resolvedOrgAddr =
    (isLikelyAddress(autoParsed.orgAddress || "") ? sanitizeAddressField(autoParsed.orgAddress || "", autoParsed.lectureLocation, autoParsed.visitLocation) : "") ||
    (isLikelyAddress(rawLocation) ? sanitizeAddressField(rawLocation, autoParsed.lectureLocation, autoParsed.visitLocation) : "") ||
    "";

  const { contactPhone1: autoPhone1, contactPhone2: autoPhone2 } = sortContactPhones(
    autoParsed.contactPhone1,
    autoParsed.contactPhone2
  );

  const isLec = isTravel || !isEligibleLectureColor(googleColorId)
    ? false
    : checkIfLectureEvent(
        summary,
        rawDescription,
        autoParsed.fee || 0,
        autoParsed.organization || "",
        {
          orgAddress: resolvedOrgAddr,
          contactPerson: autoParsed.contactPerson || "",
          contactPhone1: autoParsed.contactPhone1 || "",
          lectureLocation: autoParsed.lectureLocation || "",
          visitLocation: autoParsed.visitLocation || "",
          parking: autoParsed.parking || "",
          googleColorId,
        }
      );

  const autoNotes = normalizeTravelNotes(cleanHtmlToPlainText(autoParsed.notes || ""));
  const structuredNewGoogle = parseStructuredLectureSections(rawDescription);
  const plainAutoGeneralDesc = structuredNewGoogle?.isStructured
    ? (structuredNewGoogle.notes || "")
    : rawDescription;
  const autoFee = (structuredNewGoogle?.fee && structuredNewGoogle.fee > 0)
    ? structuredNewGoogle.fee
    : (autoParsed.fee || 0);
  const autoStructuredDesc = isLec
    ? formatStructuredLectureText({
        organization: autoParsed.organization || "",
        orgAddress: resolvedOrgAddr,
        contactPerson: autoParsed.contactPerson || "",
        contactPhone1: autoPhone1,
        contactPhone2: autoPhone2,
        visitLocation: autoParsed.visitLocation || "",
        lectureLocation: autoParsed.lectureLocation || "",
        notes: autoNotes,
        fee: autoFee,
        isPaid: Boolean(structuredNewGoogle?.isPaid),
        paidDate: structuredNewGoogle?.paidDate || "",
      })
    : plainAutoGeneralDesc;

  return {
    id,
    summary: isTravel ? canonicalTravelSummary || summary : summary,
    startDateTime,
    endDateTime,
    rawLocation,
    rawDescription: autoStructuredDesc,
    googleColorId,
    isLecture: isLec,
    isTravelItem: isTravel,
    lectureTopic: isLec ? (autoParsed.lectureTopic || "") : "",
    organization: isLec ? (autoParsed.organization || "") : "",
    orgAddress: isLec ? resolvedOrgAddr : "",
    contactPerson: isLec ? (autoParsed.contactPerson || "") : "",
    contactPhone1: isLec ? autoPhone1 : "",
    contactPhone2: isLec ? autoPhone2 : "",
    visitLocation: isLec ? (autoParsed.visitLocation || "") : "",
    lectureLocation: isLec ? (autoParsed.lectureLocation || "") : "",
    targetAgeOrGrade: isLec ? (autoParsed.targetAgeOrGrade || "") : "",
    targetHeadcount: isLec ? (autoParsed.targetHeadcount || "") : "",
    fee: isLec ? autoFee : 0,
    parking: isLec ? (autoParsed.parking || "") : "",
    supplies: isLec ? (autoParsed.supplies || "") : "",
    notes: isLec ? autoNotes : (isTravel ? autoNotes : plainAutoGeneralDesc),
    isCompleted:
      isLec && isLectureTimePassed({ startDateTime, endDateTime }, new Date(), "end"),
    isPaid: Boolean(structuredNewGoogle?.isPaid),
    paidDate: structuredNewGoogle?.paidDate || "",
    colorPresetId: isTravel ? "gray-travel" : undefined,
    hasTravelEvent: isLec,
    travelMinutes: (() => {
      if (isTravel && startDateTime && endDateTime) {
        const diff = Math.round(
          (new Date(endDateTime).getTime() - new Date(startDateTime).getTime()) / 60000
        );
        if (diff > 0 && diff <= 360) return diff;
      }
      return 45;
    })(),
    hasWakeupAlarm: isTravel ? isEarlyDepartureTime(startDateTime) : undefined,
    wakeupAlarmTime: isTravel && isEarlyDepartureTime(startDateTime) ? getWakeUpTime(startDateTime, 60)?.wakeUpTimeStr : undefined,
    updatedAt: event.updated || new Date().toISOString(),
  };
}

/**
 * LectureItem 데이터를 구글 캘린더 extendedProperties 저장 형식으로 변환
 * - 구글 캘린더 API의 extendedProperties.private 단일 값 최대 길이 제한(1024자)을 초과하여
 *   수납 완료(isPaid) 등 패치가 거절되는 현상을 방지하기 위해 본문(description)과 중복되는 긴 필드는 자동 압축
 */
export function formatLectureToPrivateProps(item: LectureItem) {
  // 수납 여부(isPaid), 완료 여부(isCompleted), 강사료(fee) 등 핵심 상태 필드를 JSON 최상단에 배치하여
  // 어떤 경우에도 문자열 절단(truncation)의 영향을 받지 않도록 보장
  const baseProps: Record<string, any> = {
    isLecture: item.isLecture,
    manualLectureOverride: item.manualLectureOverride,
    isTravelItem: item.isTravelItem,
    isCompleted: Boolean(item.isCompleted),
    isPaid: Boolean(item.isPaid),
    paidDate: item.isPaid ? (item.paidDate || "") : "",
    fee: item.fee,
    updatedAt: item.updatedAt || new Date().toISOString(),
    paymentRollbackRecovered: true,
    summary: item.summary,
    startDateTime: item.startDateTime,
    endDateTime: item.endDateTime,
    rawLocation: item.rawLocation,
    lectureTopic: item.lectureTopic,
    organization: item.organization,
    orgAddress: item.orgAddress,
    contactPerson: item.contactPerson,
    ...sortContactPhones(item.contactPhone1, item.contactPhone2),
    visitLocation: item.visitLocation,
    lectureLocation: item.lectureLocation,
    targetAgeOrGrade: item.targetAgeOrGrade,
    targetHeadcount: item.targetHeadcount,
    colorPresetId: item.colorPresetId,
    hasTravelEvent: item.hasTravelEvent,
    travelMinutes: item.travelMinutes,
    relatedLectureId: item.relatedLectureId,
    parking: item.parking,
    supplies: item.supplies,
    notes: item.notes,
  };

  // 1024자 제한 안전 마진(850자) 초과 시 event.description에 이미 저장되는 notes/parking/supplies부터 순차 축소
  if (JSON.stringify(baseProps).length > 850 && typeof baseProps.notes === "string") {
    baseProps.notes = baseProps.notes.slice(0, 120);
  }
  if (JSON.stringify(baseProps).length > 850) {
    delete baseProps.notes;
    delete baseProps.parking;
    delete baseProps.supplies;
  }

  return baseProps;
}

/**
 * 구글 캘린더 이벤트의 description(설명) 포맷 생성
 * - 강의 일정(isLecture === true)인 경우 1~7번 번호와 줄바꿈 형식으로 기록 (내용이 없어도 1~7번 번호 유지)
 * - 일반 일정(isLecture === false)인 경우 원문 그대로 기록
 */
export function formatLectureDescription(it: Partial<LectureItem>): string {
  const isTravel =
    Boolean(it.isTravelItem) ||
    (it.summary || "").startsWith("🚗") ||
    (it.summary || "").includes("출발");

  if (isTravel) {
    return (it.notes || `[출발 안내] 권장 소요시간: ${it.travelMinutes || 45}분`).trim();
  }

  if (it.isLecture === false) {
    const rawText = (it.rawDescription ?? it.notes ?? "").trim();
    const structuredInGeneral = parseStructuredLectureSections(rawText);
    if (structuredInGeneral && structuredInGeneral.isStructured) {
      return (structuredInGeneral.notes || "").trim();
    }
    return rawText;
  }

  // rawDescription에 이미 1~8번 구조화 텍스트가 들어있다면 해당 항목들을 우선 반영하여
  // 강의캘린더의 텍스트와 구글캘린더의 본문이 항목과 줄바꿈까지 100% 일치하도록 보장
  const structured = parseStructuredLectureSections(it.rawDescription);
  if (structured && structured.isStructured) {
    return formatStructuredLectureText({
      ...it,
      organization: structured.organization || it.organization || "",
      orgAddress: structured.orgAddress || it.orgAddress || "",
      contactPerson: structured.contactPerson || it.contactPerson || "",
      contactPhone1: structured.contactPhone1 || it.contactPhone1 || "",
      contactPhone2: structured.contactPhone2 || it.contactPhone2 || "",
      visitLocation: structured.visitLocation || it.visitLocation || "",
      lectureLocation: structured.lectureLocation || it.lectureLocation || "",
      notes: structured.notes,
      fee: it.fee !== undefined && it.fee > 0 ? it.fee : structured.fee,
      isPaid: it.isPaid !== undefined ? it.isPaid : structured.isPaid,
      paidDate: (it.isPaid !== undefined ? it.isPaid : structured.isPaid)
        ? (it.paidDate || structured.paidDate || "")
        : "",
    });
  }

  return formatStructuredLectureText(it);
}

