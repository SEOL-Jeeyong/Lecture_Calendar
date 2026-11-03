// AI 일정 분류 결과 로컬 스토리지 캐시 및 비동기 질의 헬퍼

import { LectureItem } from "@/types/lecture";

const CACHE_STORAGE_KEY = "AI_LECTURE_CLASSIFICATION_CACHE_V2";

export interface CachedAiClassification {
  isLecture: boolean;
  organization: string;
  lectureTopic?: string;
  reason?: string;
  contentHash: string;
  timestamp: number;
}

/**
 * 일정 내용 변경 감지용 간단 해시 생성
 */
function createContentHash(item: Partial<LectureItem>): string {
  const s = (item.summary || "").trim();
  const d = (item.rawDescription || item.notes || "").trim();
  const l = (item.rawLocation || item.lectureLocation || "").trim();
  const f = item.fee || 0;
  return `${s}___${d}___${l}___${f}`;
}

/**
 * 로컬 스토리지에서 전체 AI 캐시 맵 읽기
 */
export function loadAiClassificationCache(): Record<string, CachedAiClassification> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (e) {
    console.warn("[AI Cache] 캐시 로드 실패:", e);
    return {};
  }
}

/**
 * 로컬 스토리지에 AI 판정 결과 저장
 */
export function saveAiClassificationCache(
  newEntries: Record<string, { isLecture: boolean; organization: string; lectureTopic?: string; reason?: string; contentHash: string }>
) {
  if (typeof window === "undefined") return;
  try {
    const current = loadAiClassificationCache();
    const updated = { ...current };
    const now = Date.now();

    for (const [id, data] of Object.entries(newEntries)) {
      updated[id] = {
        ...data,
        timestamp: now,
      };
    }

    // 캐시 크기 관리 (최대 500개 유지, 오래된 항목 삭제)
    const keys = Object.keys(updated);
    if (keys.length > 500) {
      const sortedKeys = keys.sort((a, b) => (updated[a]?.timestamp || 0) - (updated[b]?.timestamp || 0));
      const deleteCount = keys.length - 500;
      for (let i = 0; i < deleteCount; i++) {
        delete updated[sortedKeys[i]];
      }
    }

    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(updated));
  } catch (e) {
    console.warn("[AI Cache] 캐시 저장 실패:", e);
  }
}

/**
 * 일정이 AI의 문맥 정밀 판정이 필요한 '모호한 일정'인지 판별
 * - 강사료가 0원이거나
 * - 제목/설명에 의심 키워드(병원, 검사, 수술, 개발, 자동화, 보고서, 단독 고/초/중/대/유 등)가 있거나
 * - 과거에 허위 학교명('고등학교')이 붙었을 가능성이 있는 일정
 */
export function isAmbiguousLectureItem(item: LectureItem): boolean {
  if (item.isTravelItem) return false;
  // 사용자가 수동으로 강의 여부를 직접 고정한 경우는 제외
  if (item.manualLectureOverride !== undefined) return false;

  const s = (item.summary || "").trim();
  const d = (item.rawDescription || item.notes || "").trim();
  const org = (item.organization || "").trim();
  const combined = `${s} ${d} ${org}`;

  // 1. 병원/수술/검사/의료 키워드가 섞여 있는 경우
  if (/(?:뇌파|심리|검사|수술|병원|시술|진료|입원|퇴원|혈관종|치료|건강검진)/i.test(combined)) {
    return true;
  }

  // 2. 개발/업무 자동화/프로그래밍 키워드가 섞여 있는 경우
  if (/(?:자동화|개발|보고서|프로그램|시스템|프롬프트|GPT|코딩|API)/i.test(combined)) {
    return true;
  }

  // 3. 서술어/어미('겪고', '끝난다고', '하고' 등) 또는 허위 학교명이 의심되는 경우
  if (
    /(?:겪고|끝난다고|하려고|개발하려고|하고|되고|있고|없고)/.test(combined) ||
    org.includes("겪고") ||
    org.includes("끝난다고")
  ) {
    return true;
  }

  // 4. 강사료가 0원이면서 기관명이 명확한 정규 학교가 아닌 경우
  if (!item.fee || item.fee === 0) {
    if (!/(?:초등학교|중학교|고등학교|대학교|유치원|어린이집)$/.test(org)) {
      return true;
    }
  }

  return false;
}

/**
 * 모호한 일정들을 선별하여 AI(/api/ai-classify)로 배치 질의하고 결과를 적용
 */
export async function enhanceLecturesWithAi(
  lectures: LectureItem[],
  apiKey?: string
): Promise<{ updatedLectures: LectureItem[]; changedCount: number }> {
  if (!lectures || lectures.length === 0) {
    return { updatedLectures: lectures, changedCount: 0 };
  }

  const cache = loadAiClassificationCache();
  const targetItems: LectureItem[] = [];
  const newCacheEntries: Record<string, any> = {};

  let changedCount = 0;
  const lectureMap = new Map<string, LectureItem>();

  // 1단계: 캐시에 있는 판정 결과 즉시 반영
  const preProcessed = lectures.map((item) => {
    const hash = createContentHash(item);
    const cached = cache[item.id];

    if (cached && cached.contentHash === hash) {
      const isChanged =
        item.isLecture !== cached.isLecture ||
        (cached.organization && item.organization !== cached.organization);

      if (isChanged) {
        changedCount++;
        return {
          ...item,
          isLecture: cached.isLecture,
          organization: cached.organization || item.organization,
        };
      }
      return item;
    }

    // 캐시에 없고 모호한 일정이면 AI 질의 대상에 추가
    if (isAmbiguousLectureItem(item)) {
      targetItems.push(item);
    }
    return item;
  });

  preProcessed.forEach((it) => lectureMap.set(it.id, it));

  // 2단계: 질의 대상이 없거나 API 키가 없으면 캐시 반영본 즉시 반환
  if (targetItems.length === 0) {
    return { updatedLectures: Array.from(lectureMap.values()), changedCount };
  }

  // 한 번에 최대 20개까지만 배치 질의 (과부하 방지)
  const batchTargets = targetItems.slice(0, 20);

  try {
    const res = await fetch("/api/ai-classify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: batchTargets.map((t) => ({
          id: t.id,
          summary: t.summary,
          description: t.rawDescription || t.notes || "",
          location: t.rawLocation || t.lectureLocation || "",
          fee: t.fee || 0,
          organization: t.organization || "",
        })),
        apiKey: apiKey || "",
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.success && data.results) {
        for (const [id, aiRes] of Object.entries(data.results as Record<string, any>)) {
          const original = lectureMap.get(id);
          if (original) {
            const nextIsLecture = Boolean(aiRes.isLecture);
            const nextOrg = (aiRes.organization || "").trim() || original.organization;

            if (original.isLecture !== nextIsLecture || original.organization !== nextOrg) {
              changedCount++;
              lectureMap.set(id, {
                ...original,
                isLecture: nextIsLecture,
                organization: nextOrg,
              });
            }

            // 캐시 엔트리 준비
            newCacheEntries[id] = {
              isLecture: nextIsLecture,
              organization: nextOrg,
              lectureTopic: aiRes.lectureTopic || "",
              reason: aiRes.reason || "",
              contentHash: createContentHash(original),
            };
          }
        }

        // 캐시 저장
        if (Object.keys(newCacheEntries).length > 0) {
          saveAiClassificationCache(newCacheEntries);
        }
      }
    }
  } catch (err) {
    console.warn("[AI Classify] 백그라운드 질의 중 통신 오류:", err);
  }

  return {
    updatedLectures: Array.from(lectureMap.values()),
    changedCount,
  };
}
