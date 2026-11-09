// 강의일정 핵심정보(8대 항목) 및 상세 필드 자동 추출/정리 API

import { NextRequest, NextResponse } from "next/server";
import {
  parseLectureText,
  extractLectureCoreInfo,
  mapCoreInfoToLectureItem,
  isValidOrganizationName,
  isValidContactPerson,
  cleanLectureRoomField,
} from "@/lib/parser";
import { resolveShortLocationName, sanitizeAddressField, normalizeGeminiApiKey } from "@/lib/traffic";
import { resolveAvailableGeminiModels } from "@/lib/geminiModelResolver";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ExtractedLectureCoreInfo } from "@/types/lecture";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, title, location } = body;

    // 1차 정규식/휴리스틱 파싱 및 8대 핵심정보 추출
    const heuristicResult = parseLectureText({
      title: title || "",
      description: text || "",
      location: location || "",
    });
    const heuristicCoreInfo = extractLectureCoreInfo({
      title: title || "",
      description: text || "",
      location: location || "",
    });

    // 만약 GEMINI_API_KEY가 환경변수 또는 요청에 설정되어 있다면 Gemini LLM으로 2차 정밀 추출
    const apiKey =
      normalizeGeminiApiKey(body.apiKey) ||
      normalizeGeminiApiKey(process.env.GEMINI_API_KEY);
    if (apiKey && apiKey.length > 5) {
      const genAI = new GoogleGenerativeAI(apiKey);
      const { models } = await resolveAvailableGeminiModels(apiKey);

      const prompt = `당신은 유능한 일정 관리 및 데이터 추출 비서입니다.
제공된 강의 일정의 [제목(Summary)]과 [메모(Description)] 텍스트를 분석하여 다음 8가지 핵심 항목과 보조 항목을 추출해 주세요.

[추출할 핵심 항목 (8대 핵심정보)]
1. 기관이름 (institution_name): 학교, 복지관, 기업 등 기관명 (예: 현민초등학교, 초월중학교. 주의: '겪고', '끝난다고', '하고' 등 문장 서술어/어미는 절대 기관명이 아닙니다. 학교 약칭(예: '현민초'->'현민초등학교')은 정식 명칭으로 변환)
2. 기관주소 (institution_address): 도로명 주소 또는 지번 주소 (예: 경기도 화성시 동탄구 동탄신리천로3길 11)
3. 강의장소 (venue): 교내/사내 구체적 장소 (예: 후관 1층 시청각실, 2층 방송실, 강당, 강의실 등. 안내문에 '교육장소 : 강의실', '장소 : 3층 강당' 등 명시적 장소가 있으면 반드시 그 값을 그대로 추출하고, '교육방식 : 학급'을 임의로 '교실'로 변환하지 마세요.)
4. 담당자 이름 (contact_name): 교육 담당자 또는 담당 교사 성함 (예: 김정서, 박민혜 선생님, 도준호 경사님)
5. 담당자 전화번호 (contact_phone): 010으로 시작하는 휴대전화 또는 지역번호 유선전화 (예: 010-4549-8885)
6. 강의대상연령/학년 (target_age_or_grade): 대상 학년 또는 연령 (예: 초등 5학년, 전교생, 중등 1~3학년 등)
7. 강의대상인원 (target_headcount): 교육 대상 인원수 (예: 64명, 1,137명)
8. 강사료 (fee): 명시된 강사료 금액 (예: 200,000원)

[추출 규칙]
- 메모에 정보가 슬래시(/)나 특수기호로 섞여 있거나, 학교 안내문 형태로 되어 있어도 문맥을 분석하여 각 항목에 맞게 값을 찾아내세요.
- 텍스트에 명시되지 않은 항목은 null로 처리하여, 아래의 JSON 형식으로만 응답하세요(다른 마크다운이나 인사말 생략):

{
  "institution_name": "현민초등학교",
  "institution_address": "경기도 화성시 동탄구 동탄신리천로3길 11",
  "venue": "후관 1층 시청각실",
  "contact_name": "김정서",
  "contact_phone": "010-4549-8885",
  "target_age_or_grade": "초등 5학년",
  "target_headcount": "64명",
  "fee": "200,000원",
  "contact_phone_secondary": null,
  "visit_location": null,
  "parking": null,
  "supplies": null,
  "notes": null
}

[분석할 일정 텍스트]
[제목(Summary)]: ${title || ""}
${location ? `[위치(Location)]: ${location}\n` : ""}[메모(Description)]:
${text || ""}`;

      for (const modelName of models) {
        try {
          const model = genAI.getGenerativeModel({ model: modelName });
          const aiResponse = await model.generateContent(prompt);
          const aiText = aiResponse.response.text();
          const jsonMatch = aiText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            const aiParsed = JSON.parse(jsonMatch[0]);

            const normalizeNullStr = (val: unknown): string | null => {
              if (val === null || val === undefined) return null;
              const s = String(val).trim();
              if (!s || s.toLowerCase() === "null" || s.toLowerCase() === "none" || s === "없음" || s === "미정") {
                return null;
              }
              return s;
            };

            const coreInfo: ExtractedLectureCoreInfo = {
              institution_name:
                normalizeNullStr(aiParsed.institution_name ?? aiParsed.organization) ||
                heuristicCoreInfo.institution_name,
              institution_address:
                normalizeNullStr(aiParsed.institution_address ?? aiParsed.orgAddress) ||
                heuristicCoreInfo.institution_address,
              venue: (() => {
                const aiVenue = normalizeNullStr(aiParsed.venue ?? aiParsed.lectureLocation);
                const hVenue = heuristicCoreInfo.venue;
                // 본문에 '교실'이라는 단어가 없는데 AI가 '교육방식: 학급' 등을 보고 '교실'로 임의 추론한 경우 정규식 추출값(예: '강의실') 우선
                if (aiVenue && aiVenue.includes("교실") && !String(text || "").includes("교실") && hVenue) {
                  return hVenue;
                }
                return aiVenue || hVenue;
              })(),
              contact_name:
                normalizeNullStr(aiParsed.contact_name ?? aiParsed.contactPerson) ||
                heuristicCoreInfo.contact_name,
              contact_phone:
                normalizeNullStr(aiParsed.contact_phone ?? aiParsed.contactPhone1) ||
                heuristicCoreInfo.contact_phone,
              target_age_or_grade:
                normalizeNullStr(aiParsed.target_age_or_grade ?? aiParsed.targetAgeOrGrade) ||
                heuristicCoreInfo.target_age_or_grade,
              target_headcount:
                normalizeNullStr(aiParsed.target_headcount ?? aiParsed.targetHeadcount) ||
                heuristicCoreInfo.target_headcount,
              fee:
                normalizeNullStr(aiParsed.fee) ||
                heuristicCoreInfo.fee,
            };

            const mappedFromCore = mapCoreInfoToLectureItem(coreInfo, heuristicResult);

            const rawOrg = mappedFromCore.organization || heuristicResult.organization || "";
            const mergedOrg = isValidOrganizationName(rawOrg)
              ? resolveShortLocationName(rawOrg)
              : (isValidOrganizationName(heuristicResult.organization) ? resolveShortLocationName(heuristicResult.organization!) : "");

            const sanitizedAddr = sanitizeAddressField(
              mappedFromCore.orgAddress || heuristicResult.orgAddress || ""
            );
            const cleanedRoom =
              cleanLectureRoomField(mappedFromCore.lectureLocation || "") ||
              mappedFromCore.lectureLocation ||
              heuristicResult.lectureLocation ||
              "";
            const rawContact = mappedFromCore.contactPerson || heuristicResult.contactPerson || "";
            const mergedContact = isValidContactPerson(rawContact)
              ? rawContact
              : (isValidContactPerson(heuristicResult.contactPerson) ? heuristicResult.contactPerson || "" : "");

            const p1 = (mappedFromCore.contactPhone1 || heuristicResult.contactPhone1 || "").trim();
            let p2 = (
              normalizeNullStr(aiParsed.contact_phone_secondary ?? aiParsed.contactPhone2) ||
              mappedFromCore.contactPhone2 ||
              heuristicResult.contactPhone2 ||
              ""
            ).trim();
            if (p1 && p2 && p1.replace(/\D/g, "") === p2.replace(/\D/g, "")) {
              p2 = "";
            }

            return NextResponse.json({
              success: true,
              coreInfo: {
                ...coreInfo,
                institution_name: mergedOrg || null,
                institution_address: sanitizedAddr || null,
                venue: cleanedRoom || null,
                contact_name: mergedContact || null,
                contact_phone: p1 || p2 || null,
              },
              data: {
                ...heuristicResult,
                ...mappedFromCore,
                organization: mergedOrg,
                orgAddress: sanitizedAddr,
                contactPerson: mergedContact,
                contactPhone1: p1,
                contactPhone2: p2,
                visitLocation:
                  normalizeNullStr(aiParsed.visit_location ?? aiParsed.visitLocation) ||
                  heuristicResult.visitLocation ||
                  "",
                lectureLocation: cleanedRoom,
                targetAgeOrGrade:
                  mappedFromCore.targetAgeOrGrade || heuristicResult.targetAgeOrGrade || "",
                targetHeadcount:
                  mappedFromCore.targetHeadcount || heuristicResult.targetHeadcount || "",
                parking:
                  normalizeNullStr(aiParsed.parking) ||
                  heuristicResult.parking ||
                  "",
                supplies:
                  normalizeNullStr(aiParsed.supplies) ||
                  heuristicResult.supplies ||
                  "",
                notes:
                  heuristicResult.notes ||
                  normalizeNullStr(aiParsed.notes) ||
                  "",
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
      coreInfo: heuristicCoreInfo,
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
