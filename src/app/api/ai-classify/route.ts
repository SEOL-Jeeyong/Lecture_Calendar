// AI 기반 일정 문맥 분류 및 기관명 추출 API
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { isValidOrganizationName } from "@/lib/parser";
import { resolveShortLocationName, normalizeGeminiApiKey } from "@/lib/traffic";
import { resolveAvailableGeminiModels } from "@/lib/geminiModelResolver";
import { resolveEffectiveServerKey } from "@/lib/serverUserConfig";

interface InputItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  fee?: number;
  organization?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const items: InputItem[] = body.items || [];
    const { apiKey } = await resolveEffectiveServerKey("gemini", body.apiKey, req);

    if (!items || items.length === 0) {
      return NextResponse.json({ success: true, results: {} });
    }

    // Gemini API 키가 없는 경우 빈 결과 반환 (클라이언트는 규칙 기반 유지)
    if (!apiKey || apiKey.length < 10) {
      return NextResponse.json({
        success: false,
        message: "Gemini API 키가 설정되지 않았습니다.",
        results: {},
      });
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    // 백그라운드 대량 분류는 경량 모델(flash-lite 계열)을 우선 호출하여 이미지 파싱용 할당량(Quota) 잠식을 방지
    const { models } = await resolveAvailableGeminiModels(apiKey, { preferLite: true });

    const promptText = `
당신은 강사의 캘린더 일정을 분석하여 각 일정이 '강사 출강 강의'인지 '개인 일정/의료/루틴/개발'인지 정확히 분류하고 기관명을 추출하는 AI 어시스턴트입니다.

[분류 원칙]
1. 출강 강의 (isLecture: true):
   - 학교(초/중/고/대학교), 청소년센터, 복지관, 도서관, 공공기관, 기업체 등에서 학생, 학부모, 직원을 대상으로 진행하는 교육/특강/연수/수업 일정.
   - 단축 명칭(예: '현화초' -> '현화초등학교', '오산고' -> '오산고등학교')은 정식 학교명으로 정제.
   - 주의 1: 한국어 문장 서술어나 어미('겪고', '끝난다고', '하고', '개발하려고' 등)는 절대 학교나 기관명이 아닙니다! 가짜 학교명('겪고등학교', '끝난다고등학교')을 절대 만들지 마세요.
   - 주의 2: '2개기관', '2개 기관', '3개교', '여러기관', '교육기관' 등은 기관의 수량(숫자)이나 보통명사이지 기관명이 절대 아닙니다! 이러한 수량 표현을 organization으로 추출하지 마세요.

2. 비강의 / 개인 일정 (isLecture: false):
   - 강의 사후 정리 및 준비 업무: '개인정보 강의한거 2개기관 사진정리', 사진정리, 자료정리, 결과보고서 작성, 정산, 강의안/PPT 작성 및 수정 등 실제 현장 출강이 아닌 사후 정리·행정·준비 할 일(ToDo).
   - 개인 건강 및 의료: 병원 진료, 수술, 시술, 검사(뇌파검사, 건강검진 등), 약 복용, 운동/러닝 등 (예: '남궁찬 선교사님 뇌파검사', '병원 혈관종 수술').
   - 개발 및 업무 자동화: 프로그램 개발, 코드 작성, 보고서 자동화 개발, GPT 작업 등 (예: '강의 후 보고서 자동화').
   - 일반 생활/약속: 단순 식사, 모임, 전화 통화, 민원, 은행, 할 일 메모 등.
   - 이동/출발: 차량 이동, 출발 시각 블록 등.

다음 일정 목록을 분석하여 오직 유효한 JSON 배열 형태로만 응답하세요 (다른 텍스트나 마크다운 서식 제외):
[
  {
    "id": "일정ID",
    "isLecture": true 또는 false,
    "organization": "출강 기관명 (비강의이거나 기관명이 없으면 빈 문자열 \"\")",
    "lectureTopic": "강의 주제 (비강의인 경우 빈 문자열 \"\")",
    "reason": "판정 사유 (한 문장)"
  }
]

분석할 일정 목록:
${JSON.stringify(
  items.map((it) => ({
    id: it.id,
    summary: it.summary,
    description: (it.description || "").slice(0, 300),
    location: it.location || "",
    fee: it.fee || 0,
    organization: it.organization || "",
  })),
  null,
  2
)}
`;

    for (const modelName of models) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const aiResponse = await model.generateContent(promptText);
        const aiText = aiResponse.response.text();
        const jsonMatch = aiText.match(/\[[\s\S]*\]/);

        if (jsonMatch) {
          const parsedArray: any[] = JSON.parse(jsonMatch[0]);
          const resultsMap: Record<
            string,
            { isLecture: boolean; organization: string; lectureTopic?: string; reason: string }
          > = {};

          for (const item of parsedArray) {
            if (!item || !item.id) continue;
            let org = (item.organization || "").trim();

            // 허위 생성된 고등학교 명칭이나 비기관명 방어
            if (!isValidOrganizationName(org)) {
              org = "";
            } else {
              org = resolveShortLocationName(org);
            }

            resultsMap[item.id] = {
              isLecture: Boolean(item.isLecture),
              organization: org,
              lectureTopic: item.lectureTopic || "",
              reason: item.reason || "",
            };
          }

          return NextResponse.json({
            success: true,
            results: resultsMap,
            model: modelName,
          });
        }
      } catch (err: any) {
        console.warn(`[AI Classify] 모델 ${modelName} 호출 실패:`, err?.message || err);
      }
    }

    return NextResponse.json({
      success: false,
      message: "모든 Gemini 모델 질의에 실패했습니다.",
      results: {},
    });
  } catch (error: any) {
    console.error("[AI Classify] API 오류:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "서버 오류", results: {} },
      { status: 500 }
    );
  }
}
