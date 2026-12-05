// API 키별 사용 가능한 Gemini 모델을 동적으로 조회(ListModels)하고 최적의 우선순위로 정렬하는 헬퍼

interface CachedModelList {
  models: string[];
  timestamp: number;
}

const modelCache = new Map<string, CachedModelList>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10분 캐시

const DEFAULT_FALLBACK_MODELS = [
  "gemini-flash-latest",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-1.5-flash-latest",
  "gemini-pro-latest",
];

/**
 * 멀티모달/텍스트 생성(generateContent)에 부적합한 특수 목적 모델 제외 필터
 */
function isSuitableTextVisionModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  if (!lower.includes("gemini")) return false;

  // 임베딩, 이미지 생성, 오디오/TTS 전용, 로보틱스, 컴퓨터 제어 등 제외
  const excludedKeywords = [
    "embedding",
    "imagen",
    "veo",
    "aqa",
    "tts",
    "audio",
    "native-audio",
    "robotics",
    "computer-use",
    "learnlm",
    "thinking",
    "image-generation",
    "bisect",
  ];

  for (const kw of excludedKeywords) {
    if (lower.includes(kw)) return false;
  }

  return true;
}

/**
 * 모델 우선순위 점수 계산 (높을수록 먼저 시도)
 * - preferLite가 true이면 flash-lite 계열을 최우선 배치 (백그라운드 분류용)
 * - 기본값(false)이면 정밀도가 높은 최신 flash -> flash-lite -> pro 순 배치 (이미지 파싱용)
 */
function scoreModel(modelId: string, preferLite: boolean): number {
  const lower = modelId.toLowerCase();
  let score = 0;

  // 버전 가점 (4-hydrogen > 4 > 3.x > 2.5 > 2.0 > latest > 1.5)
  if (lower.includes("gemini-4-hydrogen")) {
    score += 700;
  } else if (lower.includes("gemini-4")) {
    score += 600;
  } else if (lower.includes("3.5") || lower.includes("3.0") || lower.includes("gemini-3")) {
    score += 500;
  } else if (lower.includes("2.5")) {
    score += 400;
  } else if (lower.includes("latest")) {
    score += 350;
  } else if (lower.includes("2.0")) {
    score += 300;
  } else if (lower.includes("1.5")) {
    score += 200;
  }

  // 등급 가점 (flash vs flash-lite vs pro)
  const isLite = lower.includes("lite") || lower.includes("8b");
  const isFlash = lower.includes("flash") && !isLite;
  const isPro = lower.includes("pro");

  if (preferLite) {
    if (isLite) score += 80;
    else if (isFlash) score += 60;
    else if (isPro) score += 30;
  } else {
    if (isFlash) score += 80;
    else if (isLite) score += 60;
    else if (isPro) score += 50;
  }

  // 안정판(non-preview/exp) 우대
  if (!lower.includes("preview") && !lower.includes("exp")) {
    score += 25;
  }

  return score;
}

/**
 * Google Generative Language API의 ListModels 엔드포인트를 호출하여
 * 해당 API 키에서 실제 호출 가능한 모델 ID 목록을 우선순위순으로 반환
 */
export async function resolveAvailableGeminiModels(
  apiKey: string,
  options?: { preferLite?: boolean; fastVision?: boolean }
): Promise<{ models: string[]; listError?: string }> {
  const preferLite = Boolean(options?.preferLite);
  const score = (model: string) => scoreModel(model, preferLite) +
    (options?.fastVision && /flash/.test(model) ? 2000 : 0);
  const cacheKey = `${apiKey.slice(0, 12)}_${apiKey.slice(-4)}`;
  const cached = modelCache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS && cached.models.length > 0) {
    const sorted = [...cached.models].sort(
      (a, b) => score(b) - score(a)
    );
    return { models: sorted };
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
      apiKey
    )}`;
    const res = await fetch(url, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(3000) });
    const data = await res.json();

    if (!res.ok || data?.error) {
      const errMsg =
        data?.error?.message || `ListModels HTTP ${res.status} (${res.statusText})`;
      return {
        models: DEFAULT_FALLBACK_MODELS,
        listError: `[${data?.error?.status || res.status}] ${errMsg}`,
      };
    }

    if (Array.isArray(data?.models)) {
      const discovered: string[] = [];
      for (const m of data.models) {
        const methods: string[] = m?.supportedGenerationMethods || [];
        if (!methods.includes("generateContent")) continue;

        const rawName = String(m?.name || "").replace(/^models\//, "");
        if (rawName && isSuitableTextVisionModel(rawName)) {
          discovered.push(rawName);
        }
      }

      if (discovered.length > 0) {
        modelCache.set(cacheKey, {
          models: discovered,
          timestamp: Date.now(),
        });

        const sorted = [...discovered].sort(
          (a, b) => score(b) - score(a)
        );
        return { models: sorted.slice(0, 6) };
      }
    }
  } catch (err: any) {
    console.warn("[GeminiModelResolver] ListModels 조회 실패:", err?.message || err);
  }

  return { models: DEFAULT_FALLBACK_MODELS };
}
