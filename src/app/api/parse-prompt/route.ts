// 자연어 AI 프롬프트, 텍스트 및 이미지(멀티모달) 강의일정 자동 파싱 API

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { LectureItem } from "@/types/lecture";
import {
  parseScheduleRowsFromText,
  parseLectureText,
  isValidContactPerson,
  mergeConsecutiveLectures,
  extractLectureTopic,
} from "@/lib/parser";
import { resolveShortLocationName } from "@/lib/traffic";
import { resolveAvailableGeminiModels } from "@/lib/geminiModelResolver";
import { resolveEffectiveServerKey } from "@/lib/serverUserConfig";

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

interface ParsedImagePayload {
  base64: string;
  mimeType: string;
}

/**
 * Gemini API 호출 에러 분류 헬퍼
 */
function classifyGeminiError(err: any): {
  reason: string;
  detail: string;
  isFatalKeyError: boolean;
  isNotFound: boolean;
} {
  const msg = String(err?.message || err || "");
  const cleanRaw = msg
    .replace(/^\[GoogleGenerativeAI Error\]:\s*/i, "")
    .replace(/Error fetching from https:\/\/[^\s:]+\s*:\s*/i, "")
    .slice(0, 180);

  if (/API_KEY_INVALID|API key not valid|INVALID_ARGUMENT.*key|bad api key/i.test(msg)) {
    return {
      reason: "유효하지 않은 API 키",
      detail: `입력하신 Gemini API 키가 올바르지 않습니다. 상단 [사용자 기본정보]에서 키를 확인해 주세요. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (/has not been used in project|it is disabled|API_KEY_SERVICE_BLOCKED|Generative Language API/i.test(msg)) {
    return {
      reason: "Gemini API 미활성화 키",
      detail: `현재 API 키가 속한 프로젝트에 Generative Language API가 활성화되어 있지 않습니다. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (/403|PERMISSION_DENIED|unregistered callers|API_KEY_HTTP_REFERRER_BLOCKED/i.test(msg)) {
    return {
      reason: "API 키 권한 거부",
      detail: `Gemini API 키 권한이 거부되었습니다. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (/429|RESOURCE_EXHAUSTED|Quota exceeded|rate limit|Too Many Requests/i.test(msg)) {
    return {
      reason: "호출 할당량 초과",
      detail: `Gemini API 무료 호출 한도(분당/일일 할당량)를 일시적으로 초과했습니다. 잠시 후 다시 시도해 주세요. (${cleanRaw})`,
      isFatalKeyError: false,
      isNotFound: false,
    };
  }

  if (/\[404\s|404 Not Found|models\/[^\s]+ is not found/i.test(msg)) {
    return {
      reason: "모델 미지원(404)",
      detail: `해당 Gemini 모델을 찾을 수 없습니다: ${cleanRaw}`,
      isFatalKeyError: false,
      isNotFound: true,
    };
  }

  return {
    reason: "Gemini 호출 오류",
    detail: `Gemini API 호출 중 오류가 발생했습니다: ${cleanRaw}`,
    isFatalKeyError: false,
    isNotFound: false,
  };
}

/**
 * LLM 응답 텍스트에서 안전하게 JSON 배열 추출
 */
function extractJsonArrayFromText(responseText: string): Partial<LectureItem>[] | null {
  if (!responseText) return null;

  const stripped = responseText
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  // 1차: 직접 파싱 시도
  try {
    const direct = JSON.parse(stripped);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === "object") return [direct];
  } catch {
    // 무시
  }

  // 2차: 배열 정규식 추출
  const arrayMatch = stripped.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // 무시
    }
  }

  // 3차: 단일 객체 추출
  const objMatch = stripped.match(/\{[\s\S]*\}/);
  if (objMatch) {
    try {
      const parsed = JSON.parse(objMatch[0]);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return [parsed];
      }
    } catch {
      // 무시
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";

    let promptText = "";
    let clientApiKey: string | undefined;
    let clientNow: string | undefined;
    let ocrText = "";
    let skipGemini = false;
    let prevErrorReason = "";
    let prevErrorDetail = "";
    const parsedImages: ParsedImagePayload[] = [];

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      promptText = String(formData.get("prompt") || formData.get("text") || "").trim();
      clientApiKey = (formData.get("apiKey") as string | null) || undefined;
      clientNow = (formData.get("clientNow") as string | null) || undefined;
      ocrText = String(formData.get("ocrText") || "").trim();
      skipGemini = formData.get("skipGemini") === "true";
      prevErrorReason = String(formData.get("prevErrorReason") || "");
      prevErrorDetail = String(formData.get("prevErrorDetail") || "");

      const imageEntries = [
        ...formData.getAll("images"),
        ...formData.getAll("image"),
      ].filter((entry): entry is File => entry instanceof File && entry.size > 0);

      if (imageEntries.length > MAX_IMAGES) {
        return NextResponse.json(
          { success: false, message: `이미지는 최대 ${MAX_IMAGES}장까지 한 번에 업로드할 수 있습니다.` },
          { status: 400 }
        );
      }

      for (const file of imageEntries) {
        if (!file.type.startsWith("image/")) {
          return NextResponse.json(
            { success: false, message: `이미지 파일만 업로드할 수 있습니다. (${file.name})` },
            { status: 400 }
          );
        }
        if (file.size > MAX_IMAGE_BYTES) {
          return NextResponse.json(
            { success: false, message: `이미지 파일 크기는 10MB 이하여야 합니다. (${file.name})` },
            { status: 400 }
          );
        }
        const buffer = await file.arrayBuffer();
        parsedImages.push({
          base64: Buffer.from(buffer).toString("base64"),
          mimeType: file.type || "image/png",
        });
      }
    } else {
      const body = await req.json();
      promptText = String(body.prompt || body.text || "").trim();
      clientApiKey = body.apiKey as string | undefined;
      clientNow = body.clientNow as string | undefined;
      ocrText = String(body.ocrText || "").trim();
      skipGemini = Boolean(body.skipGemini);
      prevErrorReason = String(body.prevErrorReason || "");
      prevErrorDetail = String(body.prevErrorDetail || "");

      if (Array.isArray(body.images)) {
        if (body.images.length > MAX_IMAGES) {
          return NextResponse.json(
            { success: false, message: `이미지는 최대 ${MAX_IMAGES}장까지 한 번에 업로드할 수 있습니다.` },
            { status: 400 }
          );
        }
        for (const img of body.images) {
          if (typeof img === "string" && img.trim()) {
            const match = img.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
            if (match) {
              parsedImages.push({ mimeType: match[1], base64: match[2] });
            } else {
              parsedImages.push({ mimeType: "image/png", base64: img });
            }
          } else if (img && typeof img === "object" && img.base64) {
            parsedImages.push({
              mimeType: img.mimeType || "image/png",
              base64: String(img.base64),
            });
          }
        }
      }
    }

    const hasImages = parsedImages.length > 0;

    if (!promptText && !hasImages && !ocrText) {
      return NextResponse.json(
        { success: false, message: "분석할 프롬프트 문장이나 이미지를 입력해 주세요." },
        { status: 400 }
      );
    }

    // 클라이언트 API 키 우선, 없으면 3일 무료 체험 상태 확인 후 서버 마스터 키 사용
    const keyResolution = await resolveEffectiveServerKey("gemini", clientApiKey, req);
    const apiKey = keyResolution.apiKey;
    const hasApiKey = Boolean(apiKey && apiKey.length > 5);
    const isTrialExpired = Boolean(keyResolution.trialExpired);

    // KST 현재 날짜 및 요일 기준 정보 생성
    const now = clientNow ? new Date(clientNow) : new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const currentDate = now.getDate();
    const daysOfWeek = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
    const currentDayName = daysOfWeek[now.getDay()];
    const currentFormatted = `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(currentDate).padStart(2, "0")} (${currentDayName}) ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    let geminiErrorReason = prevErrorReason;
    let geminiErrorDetail = prevErrorDetail;

    // 1. Gemini API 키가 있는 경우 Gemini 멀티모달 LLM을 통한 고지능 자연어/이미지 파싱 수행
    if (hasApiKey && !skipGemini) {
      const genAI = new GoogleGenerativeAI(apiKey);
      const systemPrompt = `
당신은 대한민국 전문 강사를 위한 지능형 일정 등록 비서입니다.
사용자가 입력한 자연어 프롬프트 문장, 카카오톡 배정 메시지, 일정 안내문, 또는 첨부한 이미지(배정표, 엑셀 화면 캡처, 공문, 카카오톡/문자 캡처 등)를 분석하여 실제 강의 일정을 정밀 추출해 주세요.
이미지와 텍스트가 함께 제공된 경우, 이미지의 표/내용을 정확히 읽고 사용자가 텍스트로 남긴 추가 조건이나 수정 지시사항(예: 특정 강사 이름 필터링, 강사료, 특정 날짜 필터, 장소 보완 등)을 우선 반영하여 최종 일정을 구성하세요.
특히 사용자가 특정 강사 이름으로 필터링을 요청한 경우(예: "'홍길동' 이름이 매칭된 강의들만 추가해줘"), 배정표에서 해당 강사명이 매칭되는 행만 추출하고 다른 강사에게 배정된 일정은 반드시 제외하세요.
이미지에 일정이 1건뿐이라면 반드시 1개의 객체만 담긴 배열([ { ... } ])을 반환하고, 절대 임의의 일정을 지어내어 추가하지 마세요.

[현재 기준 일시 정보 (KST 기준)]
- 기준 시각: ${currentFormatted}
- 사용자가 '오늘', '내일', '모레', '이번 주 목요일', '다음 주 화요일', '11월 15일' 등 상대적 또는 부분적 날짜를 언급한 경우, 위 기준 시각을 바탕으로 정확한 YYYY-MM-DD 날짜를 계산하세요.
- 연도가 생략된 경우 기본적으로 ${currentYear}년을 기준으로 하고, 이미 지난 월인 경우 문맥에 맞게 처리하세요.
- 시작 시간만 있고 종료 시간이 없는 경우 기본적으로 1시간 뒤 또는 문맥에 따른 종료 시간을 계산하세요.
- 오전/오후 표기(예: '오후 2시' -> '14:00', '10시' -> '10:00')를 24시간 형식으로 정확히 변환하세요.

[8대 핵심 항목 추출 규칙]
1. 기관이름 (organization): 학교, 복지관, 기업 등 정식 명칭 (예: 화성금곡초등학교, 수원중학교, 판교고등학교). 약칭('현민초' -> '현민초등학교')은 정식 명칭으로 변환. 문장 서술어는 제외.
2. 기관주소 (orgAddress): 우편번호 제외한 도로명 또는 지번 주소. 텍스트/이미지에 없으면 빈 문자열 "".
3. 강의장소 (lectureLocation): 교내/사내 구체적 실내 장소 (예: 후관 1층 시청각실, 2층 방송실, 강당, 각 반 교실 등). 대상 학년은 강의장소가 아님. 없으면 빈 문자열 "".
4. 담당자 이름 (contactPerson): 교육 담당자 성함 (예: '김정서 선생님', '박민호'). 학교명이나 직함 단독은 제외. 없으면 빈 문자열 "".
5. 담당자 전화번호1 (contactPhone1): 010 휴대전화 또는 지역번호 유선전화. 없으면 빈 문자열 "".
6. 담당자 전화번호2 (contactPhone2): 별도 전화번호가 없으면 빈 문자열 "".
7. 강의대상연령/학년 (targetAgeOrGrade): 대상 학년 또는 연령 (예: 초등 5학년, 4학년 1반, 중등 전교생 등). 없으면 빈 문자열 "".
8. 강의대상인원 (targetHeadcount): 교육 대상 인원수 (예: 64명, 120명 등). 없으면 빈 문자열 "".
9. 강사료 (fee): 명시된 강사료 숫자 (예: '20만원' -> 200000, '150,000원' -> 150000, 없으면 0).
10. 강의주제 (lectureTopic): 도박예방, 사이버폭력, 스마트폰과의존, ICT진로, AI윤리 등. 없으면 빈 문자열 "".
11. 일정제목 (summary): 기본 형식은 "[강의] {기관이름}" (단, 연속강의인 경우 "[강의] {기관이름} (N)").
12. 참고사항 (notes): 교시, 차시, 전달사항 등 세부 메모.

[연속강의 병합 규칙]
- 같은 기관(동일 학교/기관)에서 동일한 날짜에 10분~30분 이내 간격으로 연속 진행되는 여러 교시/차시 강의는 하나의 긴 일정으로 통합하고, summary 끝에 실제 연속 강의 개수를 '(2)', '(3)' 형태로 붙이세요. (단독 1개 강의일 때는 숫자를 붙이지 않음)

[응답 형식]
- 부가적인 설명이나 마크다운 백틱 없이, 오직 유효한 JSON 배열([ { ... } ]) 형태로만 응답하세요:

[
  {
    "summary": "[강의] 수원중학교",
    "lectureTopic": "사이버폭력 예방교육",
    "startDateTime": "${currentYear}-11-15T10:00:00",
    "endDateTime": "${currentYear}-11-15T12:00:00",
    "organization": "수원중학교",
    "orgAddress": "경기도 수원시 팔달구 매산로 11",
    "lectureLocation": "1층 시청각실",
    "contactPerson": "김선생",
    "contactPhone1": "010-1234-5678",
    "contactPhone2": "",
    "targetAgeOrGrade": "중등 2학년",
    "targetHeadcount": "60명",
    "fee": 200000,
    "visitLocation": "교무실",
    "parking": "",
    "supplies": "",
    "notes": "1~2교시 연속 진행"
  }
]
`;

      const { models: candidateModels, listError } = await resolveAvailableGeminiModels(apiKey);
      if (listError) {
        const classified = classifyGeminiError(new Error(listError));
        geminiErrorReason = classified.reason;
        geminiErrorDetail = classified.detail;
      }

      const skipModelCalls =
        Boolean(listError) && classifyGeminiError(new Error(listError)).isFatalKeyError;

      let lastError: any = null;

      for (const modelName of skipModelCalls ? [] : candidateModels) {
        try {
          const model = genAI.getGenerativeModel({ model: modelName });
          const parts: any[] = [systemPrompt];

          for (const img of parsedImages) {
            parts.push({
              inlineData: {
                data: img.base64,
                mimeType: img.mimeType,
              },
            });
          }

          if (promptText) {
            parts.push(
              hasImages
                ? `[사용자 추가 지시사항 / 텍스트]:\n${promptText}`
                : `[사용자 입력 프롬프트 / 일정 텍스트]:\n${promptText}`
            );
          } else if (hasImages) {
            parts.push("[사용자 입력]: 첨부된 이미지에서 강의 일정을 모두 추출해 주세요.");
          }

          const result = await model.generateContent(parts);
          const responseText = result.response.text();
          const parsedList = extractJsonArrayFromText(responseText);

          if (Array.isArray(parsedList) && parsedList.length > 0) {
            const normalizedList = parsedList.map((it) => {
              const p1 = (it.contactPhone1 || "").trim();
              let p2 = (it.contactPhone2 || "").trim();
              if (p1 && p2 && p1.replace(/\D/g, "") === p2.replace(/\D/g, "")) {
                p2 = "";
              }
              const resolvedOrg = resolveShortLocationName(it.organization || "");
              const resolvedTopic =
                (it.lectureTopic || "").trim() ||
                extractLectureTopic(it.summary, it.notes, resolvedOrg);

              return {
                ...it,
                summary: it.summary || (resolvedOrg ? `[강의] ${resolvedOrg}` : "[강의] 출강"),
                lectureTopic: resolvedTopic,
                organization: resolvedOrg,
                contactPerson: isValidContactPerson(it.contactPerson) ? it.contactPerson : "",
                contactPhone1: p1,
                contactPhone2: p2,
                fee: typeof it.fee === "number" ? it.fee : Number(String(it.fee || "0").replace(/\D/g, "")) || 0,
                isLecture: true,
                isTravelItem: false,
                hasTravelEvent: true,
              };
            });

            const mergedList = mergeConsecutiveLectures(normalizedList);

            return NextResponse.json({
              success: true,
              items: mergedList,
              source: hasImages ? "gemini-vision" : "gemini-prompt",
              hasApiKey: true,
              model: modelName,
              count: mergedList.length,
            });
          }
        } catch (err: any) {
          lastError = err;
          const classified = classifyGeminiError(err);
          if (!geminiErrorReason || !classified.isNotFound) {
            geminiErrorReason = classified.reason;
            geminiErrorDetail = classified.detail;
          }
          console.warn(`[AI 프롬프트] Gemini 모델(${modelName}) 호출 실패:`, err?.message || err);
          if (classified.isFatalKeyError) {
            break;
          }
        }
      }

      console.error("[AI 프롬프트] 모든 Gemini 모델 호출 실패:", lastError?.message || lastError);
    }

    // 2. Gemini 키가 없거나 모든 모델 호출 실패 시: 로컬 텍스트/OCR 폴백 파싱 시도
    const fallbackText = [promptText, ocrText].filter(Boolean).join("\n").trim();

    if (fallbackText) {
      const heuristicRows = parseScheduleRowsFromText(fallbackText);
      if (heuristicRows && heuristicRows.length > 0) {
        const items = heuristicRows.map((it) => ({
          ...it,
          isLecture: true,
          isTravelItem: false,
          hasTravelEvent: true,
        }));

        return NextResponse.json({
          success: true,
          items,
          source: ocrText ? "local-ocr" : "local-parser",
          hasApiKey,
          trialExpired: isTrialExpired,
          errorReason: hasApiKey ? geminiErrorReason || "호출 실패" : isTrialExpired ? "기본 키 적용 만료" : undefined,
          message: hasApiKey
            ? geminiErrorDetail || "Gemini 호출에 실패하여 기본 파서로 일정을 추출했습니다."
            : isTrialExpired
            ? keyResolution.message || "기본 제공 제미나이 API 키 적용 기간(3일)이 만료되어 기본 파서로 추출했습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요."
            : ocrText
            ? "로컬 OCR 엔진으로 이미지에서 추출했습니다. (상단 설정에서 Gemini API 키를 등록하시면 더 정밀하게 분석됩니다)"
            : "기본 텍스트 파서로 일정을 추출했습니다. (상단 설정에서 Gemini API 키를 등록하시면 대화형 자연어 분석이 가능합니다)",
          count: items.length,
        });
      }

      // 3. 단일 문장 파싱 2차 시도 (parseLectureText)
      const singleParsed = parseLectureText({
        title: fallbackText,
        description: fallbackText,
        location: "",
      });

      if (singleParsed && (singleParsed.organization || singleParsed.startDateTime)) {
        const item: Partial<LectureItem> = {
          ...singleParsed,
          summary: singleParsed.summary || (singleParsed.organization ? `[강의] ${singleParsed.organization}` : "[강의] 출강"),
          startDateTime:
            singleParsed.startDateTime ||
            `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(currentDate).padStart(2, "0")}T10:00:00`,
          endDateTime:
            singleParsed.endDateTime ||
            `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(currentDate).padStart(2, "0")}T11:00:00`,
          notes: singleParsed.notes || fallbackText,
          isLecture: true,
          isTravelItem: false,
          hasTravelEvent: true,
        };

        return NextResponse.json({
          success: true,
          items: [item],
          source: ocrText ? "local-ocr" : "local-parser",
          hasApiKey,
          trialExpired: isTrialExpired,
          count: 1,
          message: hasApiKey ? geminiErrorDetail : isTrialExpired ? keyResolution.message : undefined,
        });
      }
    }

    // 4. 일정을 전혀 추출할 수 없는 경우 친절한 안내 메시지 반환 (이미지가 있고 OCR 미시도면 needsOcr 안내)
    return NextResponse.json(
      {
        success: false,
        needsOcr: hasImages && !ocrText,
        hasApiKey,
        trialExpired: isTrialExpired,
        errorReason: hasApiKey ? geminiErrorReason || "추출 실패" : isTrialExpired ? "기본 키 적용 만료" : "키 없음",
        message: hasApiKey
          ? geminiErrorDetail ||
            (hasImages
              ? "첨부하신 이미지/문장에서 강의 일정 정보를 찾지 못했습니다. 더 선명한 이미지를 사용하거나 날짜와 기관명을 함께 입력해 주세요."
              : "입력하신 문장에서 강의 일정 정보를 찾지 못했습니다. 날짜, 시간, 기관명이 포함되도록 자세히 입력해 주세요.")
          : isTrialExpired
          ? keyResolution.message || "기본 제공 제미나이 API 키의 3일 자동 적용 기간이 만료되었습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요."
          : hasImages
          ? "이미지에서 일정을 추출하지 못했습니다. 상단 [사용자 기본정보]에서 Gemini API 키를 등록하시면 이미지를 정밀하게 분석할 수 있습니다."
          : "Gemini API 키가 등록되지 않았으며 기본 파서로 일정을 분석할 수 없습니다. 상단 [사용자 기본정보]에서 Gemini API 키를 등록해 주세요.",
      },
      { status: 422 }
    );
  } catch (err: any) {
    console.error("[AI 프롬프트 파싱 API 오류]:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "프롬프트 파싱 중 서버 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
