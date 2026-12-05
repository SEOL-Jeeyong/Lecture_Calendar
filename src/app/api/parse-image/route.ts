// 캡처 이미지(카카오톡, 엑셀 표 등) 및 클립보드 텍스트 멀티모달 AI 파싱 API

import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { LectureItem } from "@/types/lecture";
import { parseLectureText, parseScheduleRowsFromText, isValidContactPerson, mergeConsecutiveLectures, extractLectureTopic } from "@/lib/parser";
import { resolveShortLocationName, normalizeGeminiApiKey } from "@/lib/traffic";
import { resolveAvailableGeminiModels } from "@/lib/geminiModelResolver";
import { resolveEffectiveServerKey } from "@/lib/serverUserConfig";

/**
 * Gemini API 호출 에러를 분석하여 사용자에게 안내할 원인과 재시도 중단 여부를 판별
 */
function classifyGeminiError(err: any): {
  reason: string;
  detail: string;
  isFatalKeyError: boolean;
  isNotFound: boolean;
} {
  const msg = String(err?.message || err || "");
  // 디버깅 및 원인 파악을 위해 핵심 원문 메시지 요약 추출
  const cleanRaw = msg
    .replace(/^\[GoogleGenerativeAI Error\]:\s*/i, "")
    .replace(/Error fetching from https:\/\/[^\s:]+\s*:\s*/i, "")
    .slice(0, 180);

  if (
    /API_KEY_INVALID|API key not valid|INVALID_ARGUMENT.*key|bad api key/i.test(msg)
  ) {
    return {
      reason: "유효하지 않은 API 키",
      detail: `입력하신 Gemini API 키가 유효하지 않습니다. 상단 '출발지/API 설정'에서 키에 오타가 없는지 확인해 주세요. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (
    /has not been used in project|it is disabled|API_KEY_SERVICE_BLOCKED|Generative Language API/i.test(
      msg
    )
  ) {
    return {
      reason: "Gemini API 미활성화 키",
      detail: `현재 입력된 키가 속한 Google Cloud 프로젝트에 'Generative Language API(Gemini)'가 활성화되어 있지 않거나 제한되어 있습니다. Google AI Studio(aistudio.google.com/app/apikey)에서 새 프로젝트로 발급한 키를 사용해 주세요. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (/403|PERMISSION_DENIED|unregistered callers|API_KEY_HTTP_REFERRER_BLOCKED/i.test(msg)) {
    return {
      reason: "API 키 권한/제한 거부",
      detail: `Gemini API 키 권한이 거부되었습니다(HTTP 리퍼러 제한 또는 API 제한 설정 여부 확인). Google AI Studio에서 아무 제한이 없는 Gemini 전용 키를 발급해 주세요. (${cleanRaw})`,
      isFatalKeyError: true,
      isNotFound: false,
    };
  }

  if (/429|RESOURCE_EXHAUSTED|Quota exceeded|rate limit|Too Many Requests/i.test(msg)) {
    return {
      reason: "무료 호출 할당량 초과",
      detail: `Gemini API 무료 호출 한도(분당/일일 할당량)를 초과하여 로컬 OCR로 대체되었습니다. 잠시 후 다시 시도해 주세요. (${cleanRaw})`,
      isFatalKeyError: false,
      isNotFound: false,
    };
  }

  if (/\[404\s|404 Not Found|models\/[^\s]+ is not found/i.test(msg)) {
    return {
      reason: "모델 미지원(404)",
      detail: `호출한 Gemini 모델을 찾을 수 없습니다: ${cleanRaw}`,
      isFatalKeyError: false,
      isNotFound: true,
    };
  }

  return {
    reason: "Gemini 호출 오류",
    detail: `Gemini API 오류로 로컬 OCR로 대체되었습니다: ${cleanRaw}`,
    isFatalKeyError: false,
    isNotFound: false,
  };
}

/**
 * LLM 응답 텍스트에서 마크다운 코드펜스를 제거하고 안전하게 JSON 배열 추출
 */
function extractJsonArrayFromText(responseText: string): Partial<LectureItem>[] | null {
  if (!responseText) return null;

  // 마크다운 ```json ... ``` 제거
  const stripped = responseText
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  // 1차: 전체 문자열 직접 파싱 시도
  try {
    const direct = JSON.parse(stripped);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === "object") return [direct];
  } catch {
    // 무시하고 정규식 추출 진행
  }

  // 2차: 배열 형태([ { ... } ]) 추출 (내부 문자열의 단순 대괄호 '[강의]' 오매칭 방지)
  const arrayMatch = stripped.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // 무시
    }
  }

  // 3차: 단일 객체 형태({ ... }) 추출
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
    const formData = await req.formData();
    const detailsOnly = formData.get("mode") === "details";
    const file = formData.get("image") as File | null;
    const base64Data = formData.get("base64") as string | null;
    const ocrText = formData.get("ocrText") as string | null;
    const clientApiKey = formData.get("apiKey") as string | null;
    const skipGemini = formData.get("skipGemini") === "true";
    const prevErrorReason = formData.get("prevErrorReason") as string | null;
    const prevErrorDetail = formData.get("prevErrorDetail") as string | null;

    let mimeType = "image/png";
    let base64Image = "";

    if (file) {
      mimeType = file.type || "image/png";
      const buffer = await file.arrayBuffer();
      base64Image = Buffer.from(buffer).toString("base64");
    } else if (base64Data) {
      // data:image/png;base64,xxxx 형식 분리
      const match = base64Data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        mimeType = match[1];
        base64Image = match[2];
      } else {
        base64Image = base64Data;
      }
    }

    if (!base64Image && !ocrText) {
      return NextResponse.json(
        { success: false, message: "이미지 또는 텍스트 데이터가 제공되지 않았습니다." },
        { status: 400 }
      );
    }

    // 클라이언트 설정 모달에서 전달한 키 우선, 없으면 3일 무료 체험 확인 후 서버 마스터 키 사용
    const keyResolution = await resolveEffectiveServerKey("gemini", clientApiKey, req);
    const apiKey = keyResolution.apiKey;
    const hasApiKey = Boolean(apiKey && apiKey.length > 5);
    const isTrialExpired = Boolean(keyResolution.trialExpired);

    let geminiErrorReason = prevErrorReason || "";
    let geminiErrorDetail = prevErrorDetail || "";

    // 1. Gemini API Key가 설정되어 있고 skipGemini가 아닌 경우 실제 Gemini Vision / LLM 모델 호출
    if (hasApiKey && !skipGemini) {
      const genAI = new GoogleGenerativeAI(apiKey);
      const currentYear = new Date().getFullYear();

      const schedulePrompt = (detailsOnly ? "기존 일정의 세부정보를 보완하는 작업입니다. 날짜와 시간은 없어도 됩니다. 기관명, 주소, 담당자 이름, 연락처, 방문장소, 강의장소 등 이미지에서 확인되는 정보만 추출하세요. 날짜, 시간, 제목은 만들지 마세요. 아래 스키마의 해당 항목만 채우고 나머지는 빈 문자열로 반환하세요.\n" : "") + `
이 데이터는 강사에게 전달된 강의 배정표, 엑셀 화면 캡처, 카카오톡 또는 문자 내역입니다.
이미지(또는 텍스트) 안에 있는 실제 강의 일정을 분석하여 다음 JSON 스키마를 만족하는 배열 형태([ { ... } ])로만 응답해 주세요.
주의사항:
- 이미지에 일정이 1건뿐이라면 반드시 1개의 객체만 담긴 배열([ { ... } ])을 반환하세요. 절대 예시나 임의의 일정을 지어내어 추가하지 마세요.
- [같은 기관 연속강의 병합 규칙] 반드시 '같은 기관(동일한 학교/기관)'에서 동일한 날짜에 10분~20분(최대 30분 이내) 간격으로 연속 진행되는 강의가 N개 행으로 나뉘어 있는 경우에만, 개별 일정으로 나누어 생성하지 말고 첫 강의 시작시간부터 마지막 강의 종료시간까지 1개의 긴 일정으로 통합하여 생성하고, summary(제목) 맨 뒤에 공백 후 실제 합쳐진 연속강의 개수 "(N)"이 표시되도록 하세요 (연속강의가 2개면 "(2)", 3개면 "(3)", 4개면 "(4)" 표시. 예: 2개 연속 시 "[강의] 동탄초등학교 (2)", 4개 연속 시 "[강의] 동탄초등학교 (4)", 단독 1개 강의일 때는 숫자를 붙이지 않음). 단, 서로 다른 기관(다른 학교)의 강의는 시간이 인접하더라도 절대 하나로 합치지 마세요.
- 주소와 강의장소(예: "3층 각 반교실 (3학년)")가 한 칸에 함께 적혀 있다면 orgAddress에는 도로명/지번 주소만 넣고, lectureLocation에 층/교실 정보를, targetAgeOrGrade에 대상 학년/연령 정보를 분리해서 넣어주세요.
- 강의장소(lectureLocation): '4학년', '1~6학년'과 같은 학년이나 교육 대상은 강의장소가 아닙니다(대상 학년/연령은 targetAgeOrGrade에, 인원수는 targetHeadcount에 넣으세요). '후관 1층 시청각실', '2층 방송실', '본교 3층 강당', '각 반 교실', '4층 컴퓨터실'과 같이 강의가 진행되는 실제 물리적 실내 공간 명칭을 추출하세요. 안내문에 '장소: 본교 3층 강당'처럼 기재되어 있다면 반드시 해당 장소('본교 3층 강당')를 lectureLocation으로 추출하세요.
- 설명이나 마크다운 백틱 없이 순수 JSON 배열만 출력하세요:

[
  {
    "summary": "일정 제목 (단독 강의 예: [강의] 화성금곡초등학교 / 연속강의 N건 병합 시 실제 개수 표기: 2건이면 [강의] 동탄초등학교 (2), 4건이면 [강의] 동탄초등학교 (4))",
    "lectureTopic": "강의 주제 (예: 도박예방, 개인정보보호, ICT진로, 학부모교육 등. 없으면 빈 문자열)",
    "startDateTime": "YYYY-MM-DDTHH:mm:ss (날짜/시간이 명시되어 있다면 해당 시작 시간, 연도가 없으면 ${currentYear}년 기준)",
    "endDateTime": "YYYY-MM-DDTHH:mm:ss (종료시간, 예: 09:00~09:40이면 09:40:00, 연속강의 병합 시 마지막 차시 종료시간 12:10:00)",
    "organization": "1. 기관이름 (학교, 복지관, 기업 등 기관명, 예: 현민초등학교, 초월중학교)",
    "orgAddress": "2. 기관주소 (우편번호 제외한 도로명 또는 지번 주소, 예: 경기도 화성시 동탄구 동탄신리천로3길 11)",
    "lectureLocation": "3. 강의장소 (교내/사내 구체적 장소, 예: 후관 1층 시청각실, 2층 방송실, 강당 등. 대상/학년 단독은 강의장소가 아님)",
    "contactPerson": "4. 담당자 이름 (교육 담당자 또는 담당 교사 성함, 예: '김정서', '박민혜 선생님', '도준호 경사님'. 학교명이나 단독 직함을 절대 넣지 마세요. 없으면 빈 문자열)",
    "contactPhone1": "5. 담당자 전화번호1 (010 휴대전화 또는 지역번호 유선전화, 예: 010-4549-8885. 없으면 빈 문자열)",
    "contactPhone2": "담당자 전화번호2 (연락처1과 동일하거나 별도의 번호가 없으면 반드시 빈 문자열 \"\")",
    "targetAgeOrGrade": "6. 강의대상연령/학년 (대상 학년 또는 연령, 예: 초등 5학년, 전교생 등. 없으면 빈 문자열)",
    "targetHeadcount": "7. 강의대상인원 (교육 대상 인원수, 예: 64명, 1,137명 등. 없으면 빈 문자열)",
    "fee": 0,
    "visitLocation": "방문장소 (교무실, 1층 로비 등, 없으면 빈 문자열)",
    "parking": "주차 정보 (없으면 빈 문자열)",
    "supplies": "준비물 (없으면 빈 문자열)",
    "notes": "참고사항 (교시, 차시, 주제, 연속강의인 경우 각 차시 시간대 등)"
  }
]
`;

      const prompt = detailsOnly
        ? '이미지에서 강의 기관과 담당자 정보를 추출하세요. Return only a JSON array of objects with keys organization,orgAddress,contactPerson,contactPhone1,contactPhone2,visitLocation,lectureLocation,lectureTopic,targetAgeOrGrade,targetHeadcount,fee,parking,supplies,notes. Keep Korean text unchanged. Missing strings: "", missing fee: 0. Do not invent values, dates or times. One object per institution. orgAddress is street address; lectureLocation is room/floor. contactPerson에는 사람 이름만 넣으세요.'
        : schedulePrompt;

      let lastGeminiError: any = null;
      const { models: candidateModels, listError } = await resolveAvailableGeminiModels(apiKey, detailsOnly ? { fastVision: true, preferLite: true } : undefined);

      if (listError) {
        const listClassified = classifyGeminiError(new Error(listError));
        geminiErrorReason = listClassified.reason;
        geminiErrorDetail = listClassified.detail;
      }

      // ListModels 단계에서 치명적 키 오류(유효하지 않은 키, 비활성화된 API 등)가 확인된 경우 즉시 폴백
      const skipModelCalls =
        Boolean(listError) && classifyGeminiError(new Error(listError)).isFatalKeyError;

      for (const modelName of skipModelCalls ? [] : detailsOnly ? candidateModels.slice(0, 1) : candidateModels) {
        try {
          const model = genAI.getGenerativeModel({
            model: modelName,
          });
          const parts: any[] = [prompt];

          if (base64Image) {
            parts.push({
              inlineData: {
                data: base64Image,
                mimeType: mimeType,
              },
            });
          }
          if (ocrText) {
            parts.push(`\n[참고 추출 텍스트]:\n${ocrText}`);
          }

          const result = await model.generateContent(parts, detailsOnly ? { timeout: 6000 } : undefined);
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
              const resolvedTopic = (it.lectureTopic || "").trim() || extractLectureTopic(it.summary, it.notes, resolvedOrg);
              return {
                ...it,
                summary: it.summary || (resolvedOrg ? `[강의] ${resolvedOrg}` : "[강의] 출강"),
                lectureTopic: resolvedTopic,
                organization: resolvedOrg,
                contactPerson: isValidContactPerson(it.contactPerson) ? it.contactPerson : "",
                contactPhone1: p1,
                contactPhone2: p2,
                // 4번 판정기준: 사용자가 직접 이미지를 Ctrl+V 해서 업로드한 경우 무조건 강의 일정(isLecture: true)
                isLecture: true,
                isTravelItem: false,
                hasTravelEvent: true,
              };
            });
            // 만약 LLM이 연속강의를 개별 행으로 나누어 반환한 경우에도 10~20분(최대 30분) 간격 연속강의를 1개의 긴 일정으로 병합 및 제목 뒤에 (N) 표시 보장
            const mergedList = detailsOnly ? normalizedList : mergeConsecutiveLectures(normalizedList);
            return NextResponse.json({
              success: true,
              items: mergedList,
              source: "gemini-vision",
              hasApiKey: true,
              model: modelName,
              count: mergedList.length,
            });
          }
        } catch (err: any) {
          lastGeminiError = err;
          const classified = classifyGeminiError(err);
          // 404 모델 미지원 에러보다는 실제 원인(할당량 초과, 키 오류 등)을 우선 보존
          if (!geminiErrorReason || !classified.isNotFound) {
            geminiErrorReason = classified.reason;
            geminiErrorDetail = classified.detail;
          }
          console.warn(`Gemini 모델(${modelName}) 호출 실패:`, err?.message || err);

          // API 키 자체가 잘못되었거나 권한이 거부된 경우 다른 모델을 재시도해도 동일하므로 즉시 중단
          if (classified.isFatalKeyError) {
            break;
          }
        }
      }

      console.error("모든 Gemini Vision 모델 파싱 실패:", lastGeminiError?.message || lastGeminiError);
    }

    // 2. Gemini API Key가 없거나 호출 실패 시: 클라이언트 OCR 또는 클립보드에서 추출된 텍스트(ocrText)로 실제 파싱 수행
    if (ocrText && ocrText.trim().length > 0) {
      if (detailsOnly) {
        const details = parseLectureText({ description: ocrText });
        // 라벨이 있는 단일 정보 이미지: 날짜가 없어도 값 자체를 추출한다.
        const labels: [keyof LectureItem, string][] = [
          ["organization", "기관명|기관이름|학교명"], ["orgAddress", "기관주소|주소"],
          ["contactPhone1", "담당자 연락처|담당자연락처|연락처|전화번호"],
          ["contactPerson", "담당자 이름|담당자명|담당자"],
          ["lectureLocation", "강의장소"], ["visitLocation", "방문장소(?:\\(대기장소\\))?|대기장소"],
        ];
        for (const [field, label] of labels) {
          const match = ocrText.match(new RegExp(`(?:^|\\n)\\s*(?:\\d+[.)]\\s*)?(?:${label})\\s*[:：]\\s*([^\\n]+)`, "i"));
          if (match) Object.assign(details, { [field]: match[1].trim() });
        }
        const useful = [details.organization, details.orgAddress, details.contactPerson, details.contactPhone1, details.lectureLocation, details.visitLocation].some(Boolean);
        return NextResponse.json({ success: useful, items: useful ? [details] : [], source: "local-ocr", message: useful ? "이미지의 세부정보를 추출했습니다." : "기관명·주소·담당자 정보를 인식하지 못했습니다. 더 선명한 이미지를 사용해 주세요." });
      }
      const parsedItems = parseScheduleRowsFromText(ocrText).map((it) => ({
        ...it,
        // 4번 판정기준: 사용자가 직접 이미지를 Ctrl+V 해서 업로드한 경우 무조건 강의 일정(isLecture: true)
        isLecture: true,
        isTravelItem: false,
        hasTravelEvent: true,
      }));
      if (parsedItems.length > 0) {
        return NextResponse.json({
          success: true,
          items: parsedItems,
          source: "local-ocr",
          hasApiKey,
          trialExpired: isTrialExpired,
          errorReason: hasApiKey ? geminiErrorReason || "호출 실패" : isTrialExpired ? "기본 키 적용 만료" : undefined,
          message: hasApiKey
            ? geminiErrorDetail || "Gemini API 호출에 실패하여 로컬 OCR 엔진으로 추출했습니다."
            : isTrialExpired
            ? keyResolution.message || "기본 제공 제미나이 API 키 적용 기간(3일)이 만료되어 로컬 OCR로 추출했습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요."
            : "로컬 OCR 엔진으로 이미지에서 추출했습니다. (상단 '출발지/API 설정'에서 Gemini API 키를 등록하시면 훨씬 더 정밀하게 분석됩니다)",
          count: parsedItems.length,
        });
      }
    }

    return NextResponse.json(
      {
        success: false,
        needsOcr: !ocrText,
        hasApiKey,
        trialExpired: isTrialExpired,
        errorReason: hasApiKey ? geminiErrorReason || "호출 실패" : isTrialExpired ? "기본 키 적용 만료" : undefined,
        message: hasApiKey
          ? geminiErrorDetail ||
            "Gemini API 호출에 실패했습니다. 설정된 API 키 또는 호출 할당량을 확인해 주세요."
          : isTrialExpired
          ? keyResolution.message || "기본 제공 제미나이 API 키의 3일 자동 적용 기간이 만료되었습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요."
          : "이미지에서 일정을 추출하지 못했습니다. 상단 설정에서 Gemini API 키를 등록하시거나 더 선명한 이미지를 사용해 주세요.",
      },
      { status: 422 }
    );
  } catch (error: any) {
    console.error("이미지 파싱 API 에러:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "이미지 파싱 실패" },
      { status: 500 }
    );
  }
}
