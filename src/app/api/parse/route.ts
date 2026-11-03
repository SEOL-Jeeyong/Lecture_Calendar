// 텍스트 기반 11개 항목 자동 파싱 API

import { NextRequest, NextResponse } from "next/server";
import { parseLectureText, isValidOrganizationName, isValidContactPerson, cleanLectureRoomField } from "@/lib/parser";
import { resolveShortLocationName, sanitizeAddressField, normalizeGeminiApiKey } from "@/lib/traffic";
import { resolveAvailableGeminiModels } from "@/lib/geminiModelResolver";
import { GoogleGenerativeAI } from "@google/generative-ai";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, title, location } = body;

    // 1차 정규식/휴리스틱 파싱
    const heuristicResult = parseLectureText({
      title: title || "",
      description: text || "",
      location: location || "",
    });

    // 만약 GEMINI_API_KEY가 환경변수에 설정되어 있다면 Gemini LLM으로 2차 보강
    const apiKey =
      normalizeGeminiApiKey(body.apiKey) ||
      normalizeGeminiApiKey(process.env.GEMINI_API_KEY);
    if (apiKey && apiKey.length > 5) {
      const genAI = new GoogleGenerativeAI(apiKey);
      const { models } = await resolveAvailableGeminiModels(apiKey);

      const prompt = `
다음 텍스트는 강사에게 전달된 강의 일정 안내문입니다.
이 텍스트에서 다음 11개 필드를 추출하여 오직 유효한 JSON 형식으로만 응답해 주세요. 다른 마크다운이나 인사말은 생략하세요:
{
  "organization": "기관명 (예: OO중학교, OO도서관. 주의: '겪고', '끝난다고', '하고', '개발하려고' 등 문장 서술어나 어미는 절대 학교/기관명이 아닙니다! 가짜 학교명을 만들지 마세요. 학교 약칭(예: '현화초'->'현화초등학교')은 정식 명칭으로 변환하고, 기관명이 없으면 빈 문자열 \"\")",
  "orgAddress": "기관주소 (도로명 또는 지번 주소)",
  "contactPerson": "담당자 성함 및 직함/호칭 (예: '도준호 경사님', '박민혜 선생님', '김철수 주무관'. 안내문에 '도준호 경사님께서 나가신다고 합니다'와 같은 문장이 있다면 담당자는 '도준호 경사님'입니다. 학교명(예: '림중학교')이나 기관명, 단독 직함('교사', '담당자')을 절대 담당자에 넣지 마세요. 없으면 빈 문자열)",
  "contactPhone1": "담당자 연락처1",
  "contactPhone2": "담당자 연락처2 (연락처1과 동일하거나 별도의 번호가 없으면 반드시 빈 문자열 \"\")",
  "visitLocation": "방문 장소 (예: 본관 교무실, 1층 로비 등)",
  "lectureLocation": "강의 장소 (실내 공간 명칭. 예: 본교 3층 강당, 시청각실, 2학년 3반 교실 등. 주의: '4학년', '1~6학년'과 같은 대상/학년은 강의장소가 아닙니다! 안내문에 '장소: 본교 3층 강당'처럼 적혀 있다면 반드시 해당 장소('본교 3층 강당')를 넣으세요)",
  "fee": 0, // 강사료 (숫자만, 원 단위. 예: 30만원 -> 300000)
  "parking": "주차 정보 (주차 가능 여부, 차량등록 등)",
  "supplies": "준비물",
  "notes": "참고사항 또는 특이사항"
}

텍스트:
${title ? `[제목]: ${title}\n` : ""}${location ? `[장소]: ${location}\n` : ""}${text || ""}`;

      for (const modelName of models) {
        try {
          const model = genAI.getGenerativeModel({ model: modelName });
          const aiResponse = await model.generateContent(prompt);
          const aiText = aiResponse.response.text();
          const jsonMatch = aiText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const aiParsed = JSON.parse(jsonMatch[0]);
            const rawOrg = aiParsed.organization || heuristicResult.organization || "";
            const mergedOrg = isValidOrganizationName(rawOrg)
              ? resolveShortLocationName(rawOrg)
              : "";
            const sanitizedAddr = sanitizeAddressField(
              aiParsed.orgAddress || heuristicResult.orgAddress || ""
            );
            const cleanedRoom = cleanLectureRoomField(
              aiParsed.lectureLocation || heuristicResult.lectureLocation || ""
            );
            const rawContact = aiParsed.contactPerson || heuristicResult.contactPerson || "";
            const mergedContact = isValidContactPerson(rawContact)
              ? rawContact
              : (isValidContactPerson(heuristicResult.contactPerson) ? heuristicResult.contactPerson : "");

            const p1 = (aiParsed.contactPhone1 || heuristicResult.contactPhone1 || "").trim();
            let p2 = (aiParsed.contactPhone2 || heuristicResult.contactPhone2 || "").trim();
            if (p1 && p2 && p1.replace(/\D/g, "") === p2.replace(/\D/g, "")) {
              p2 = "";
            }

            return NextResponse.json({
              success: true,
              data: {
                ...heuristicResult,
                ...aiParsed,
                organization: mergedOrg,
                orgAddress: sanitizedAddr,
                contactPerson: mergedContact,
                contactPhone1: p1,
                contactPhone2: p2,
                lectureLocation: cleanedRoom,
              },
              source: "gemini-enhanced",
            });
          }
        } catch (geminiError) {
          console.warn(`Gemini 보강 파싱 실패 (${modelName}):`, geminiError);
        }
      }
    }

    return NextResponse.json({
      success: true,
      data: heuristicResult,
      source: "regex-heuristic",
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || "파싱 오류" },
      { status: 500 }
    );
  }
}
