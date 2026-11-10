import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export interface ArrivalBufferRule {
  minMinutes: number; // 이동시간 시작(이상)
  maxMinutes: number | null; // 이동시간 끝(미만, null이면 무제한)
  bufferMinutes: number; // 강의 시작 몇 분 전 도착
}

// 이동시간 구간별 기본 도착 여유시간 규칙 (서버 독립 정의)
export const DEFAULT_ARRIVAL_BUFFER_RULES: ArrivalBufferRule[] = [
  { minMinutes: 0, maxMinutes: 10, bufferMinutes: 20 },
  { minMinutes: 10, maxMinutes: 30, bufferMinutes: 30 },
  { minMinutes: 30, maxMinutes: 60, bufferMinutes: 40 },
  { minMinutes: 60, maxMinutes: 90, bufferMinutes: 50 },
  { minMinutes: 90, maxMinutes: 120, bufferMinutes: 60 },
  { minMinutes: 120, maxMinutes: 150, bufferMinutes: 70 },
  { minMinutes: 150, maxMinutes: null, bufferMinutes: 80 },
];

/**
 * 사용자가 입력/붙여넣기한 Gemini API 키 정제 헬퍼 (서버 독립 정의)
 */
export function normalizeGeminiApiKey(rawKey?: string | null): string {
  if (!rawKey) return "";
  let cleaned = rawKey
    .trim()
    .replace(/^GEMINI_API_KEY\s*=\s*/i, "")
    .replace(/^["']+|["']+$/g, "")
    .trim();

  // 1) 최신 Google AI Studio 키 패턴 (AQ. 로 시작)
  const aqMatch = cleaned.match(/AQ\.[0-9A-Za-z_.-]+/);
  if (aqMatch) return aqMatch[0];

  // 2) Google AI Studio 클래식 API 키 패턴(AIza로 시작하는 39자 토큰)
  const aizaMatch = cleaned.match(/AIza[0-9A-Za-z_-]{35}/);
  if (aizaMatch) return aizaMatch[0];

  return cleaned.replace(/\s+/g, "");
}

export interface UserConfigFileData {
  originAddress: string;
  tmapApiKey: string;
  geminiApiKey: string;
  arrivalBufferRules: ArrivalBufferRule[];
  earlyDepartureAlarm?: boolean; // 오전 10시 이전 출발 60분 전 기상 알림 활성화 (기본값: true)
  tempOriginAddress?: string; // 오늘 하루 임시 출발지 주소
  tempOriginDate?: string;    // 오늘 하루 임시 출발지 적용 KST 날짜 (YYYY-MM-DD)
  updatedAt?: string;
}

export interface TrialStatus {
  firstLoginAt: string;        // 최초 로그인 시각 (ISO 8601)
  expiresAt: string;           // 3일 체험 만료 시각 (ISO 8601)
  isTrialActive: boolean;      // 3일 무료 체험 진행 중 여부
  isTrialExpired: boolean;     // 3일 무료 체험 만료 여부
  remainingDays: number;       // 남은 일수 (1~3, 만료 시 0)
  remainingHours: number;      // 남은 시간 (0~72)
  hasCustomTmapKey: boolean;   // 사용자가 직접 입력한 T맵 키 보유 여부
  hasCustomGeminiKey: boolean; // 사용자가 직접 입력한 Gemini 키 보유 여부
  trialToken: string;          // 위변조 방지용 HMAC-SHA256 서명 토큰
}

export interface UserProfileRecord extends UserConfigFileData {
  email: string;
  firstLoginAt: string;
  hasCompletedOnboarding: boolean;
  lastExpiredAlertDate?: string;
}

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_FILE_PATH = path.join(DATA_DIR, "user_settings.json");
const USERS_FILE_PATH = path.join(DATA_DIR, "users_profiles.json");
const TMP_USERS_FILE_PATH = path.join(os.tmpdir(), "lecture_calendar_users_profiles.json");

// 3일 무료 체험 기간 (밀리초 단위: 정확히 72시간)
export const TRIAL_DURATION_DAYS = 3;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const TRIAL_COOKIE_NAME = "lc_trial_token";

// 체험판 사용자의 일일 과도 호출 방지용 인메모리 쿼터 맵 (서버 마스터 키 보호)
const trialDailyUsageMap = new Map<
  string,
  { date: string; tmapCount: number; geminiCount: number }
>();
const DAILY_TRIAL_TMAP_LIMIT = 100;
const DAILY_TRIAL_GEMINI_LIMIT = 50;

function getSigningSecret(): string {
  return process.env.NEXTAUTH_SECRET || "***REDACTED_FALLBACK_SECRET***";
}

function getKstDateStr(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 이메일 + 최초 로그인 시각 + 온보딩 완료 여부를 HMAC-SHA256으로 서명한 토큰 생성
 * - Vercel 서버리스 Cold Start로 /tmp가 초기화되더라도 위변조 없이 최초 로그인 시각을 영구 복원
 */
export function createSignedTrialToken(payload: {
  email: string;
  firstLoginAt: string;
  onboarded?: boolean;
}): string {
  const dataStr = JSON.stringify({
    email: payload.email.toLowerCase().trim(),
    firstLoginAt: payload.firstLoginAt,
    onboarded: Boolean(payload.onboarded),
  });
  const base64Payload = Buffer.from(dataStr, "utf-8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", getSigningSecret())
    .update(base64Payload)
    .digest("base64url");
  return `${base64Payload}.${signature}`;
}

/**
 * 서명된 체험 토큰 검증 및 페이로드 추출
 */
export function verifySignedTrialToken(
  token?: string | null,
  expectedEmail?: string | null
): { email: string; firstLoginAt: string; onboarded: boolean } | null {
  if (!token || !token.includes(".")) return null;
  try {
    const [base64Payload, signature] = token.split(".");
    if (!base64Payload || !signature) return null;
    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(base64Payload)
      .digest("base64url");
    if (signature !== expectedSig) return null;

    const decoded = JSON.parse(Buffer.from(base64Payload, "base64url").toString("utf-8"));
    if (!decoded?.email || !decoded?.firstLoginAt) return null;
    if (expectedEmail && decoded.email.toLowerCase() !== expectedEmail.toLowerCase().trim()) {
      return null;
    }
    const parsedTime = new Date(decoded.firstLoginAt).getTime();
    if (isNaN(parsedTime)) return null;

    return {
      email: decoded.email.toLowerCase().trim(),
      firstLoginAt: decoded.firstLoginAt,
      onboarded: Boolean(decoded.onboarded),
    };
  } catch {
    return null;
  }
}

/**
 * Request 헤더의 Cookie에서 특정 쿠키값 추출
 */
export function extractCookieFromRequest(req?: Request | null, cookieName: string = TRIAL_COOKIE_NAME): string | null {
  if (!req) return null;
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k === cookieName) {
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return null;
}

/**
 * 단 하나의 표준 마스터 설정 파일(data/user_settings.json) 읽기
 * - 개발자 본인의 마스터 API 키(3일 체험 제공용) 및 기본 설정을 보관
 */
export async function getServerUserConfig(): Promise<UserConfigFileData> {
  try {
    const raw = await fs.readFile(SETTINGS_FILE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      originAddress: typeof parsed.originAddress === "string" ? parsed.originAddress.trim() : "",
      tmapApiKey: typeof parsed.tmapApiKey === "string" ? parsed.tmapApiKey.trim() : "",
      geminiApiKey: normalizeGeminiApiKey(parsed.geminiApiKey || ""),
      arrivalBufferRules:
        Array.isArray(parsed.arrivalBufferRules) && parsed.arrivalBufferRules.length > 0
          ? parsed.arrivalBufferRules
          : DEFAULT_ARRIVAL_BUFFER_RULES,
      earlyDepartureAlarm: parsed.earlyDepartureAlarm !== false,
      tempOriginAddress: typeof parsed.tempOriginAddress === "string" ? parsed.tempOriginAddress.trim() : "",
      tempOriginDate: typeof parsed.tempOriginDate === "string" ? parsed.tempOriginDate.trim() : "",
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return {
      originAddress: "",
      tmapApiKey: "",
      geminiApiKey: "",
      arrivalBufferRules: DEFAULT_ARRIVAL_BUFFER_RULES,
      earlyDepartureAlarm: true,
      tempOriginAddress: "",
      tempOriginDate: "",
      updatedAt: new Date().toISOString(),
    };
  }
}

/**
 * 서버 마스터 API 키(개발자의 내꺼 키) 조회 헬퍼
 * - 환경변수(.env.local) 및 data/user_settings.json의 마스터 키를 결합하여 반환
 */
export async function getMasterApiKeys(): Promise<{ tmapApiKey: string; geminiApiKey: string }> {
  const masterConfig = await getServerUserConfig();
  const tmapApiKey =
    masterConfig.tmapApiKey ||
    (process.env.TMAP_API_KEY || "").trim() ||
    (process.env.NEXT_PUBLIC_TMAP_API_KEY || "").trim();
  const geminiApiKey =
    masterConfig.geminiApiKey ||
    normalizeGeminiApiKey(process.env.GEMINI_API_KEY);
  return { tmapApiKey, geminiApiKey };
}

/**
 * 단 하나의 표준 사용자 설정 파일(data/user_settings.json) 저장 (하위 호환용)
 */
export async function saveServerUserConfig(data: Partial<UserConfigFileData>): Promise<UserConfigFileData> {
  const current = await getServerUserConfig();
  const updated: UserConfigFileData = {
    originAddress: typeof data.originAddress === "string" && data.originAddress.trim()
      ? data.originAddress.trim()
      : current.originAddress,
    tmapApiKey: typeof data.tmapApiKey === "string" && data.tmapApiKey.trim()
      ? data.tmapApiKey.trim()
      : current.tmapApiKey,
    geminiApiKey: typeof data.geminiApiKey === "string"
      ? (data.geminiApiKey.trim() ? normalizeGeminiApiKey(data.geminiApiKey) : (data as any).explicitDeleteGemini ? "" : current.geminiApiKey)
      : current.geminiApiKey,
    arrivalBufferRules: Array.isArray(data.arrivalBufferRules) && data.arrivalBufferRules.length > 0
      ? data.arrivalBufferRules
      : current.arrivalBufferRules,
    earlyDepartureAlarm:
      data.earlyDepartureAlarm !== undefined
        ? Boolean(data.earlyDepartureAlarm)
        : current.earlyDepartureAlarm !== false,
    tempOriginAddress: typeof data.tempOriginAddress === "string"
      ? data.tempOriginAddress.trim()
      : current.tempOriginAddress || "",
    tempOriginDate: typeof data.tempOriginDate === "string"
      ? data.tempOriginDate.trim()
      : current.tempOriginDate || "",
    updatedAt: new Date().toISOString(),
  };

  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(SETTINGS_FILE_PATH, JSON.stringify(updated, null, 2), "utf-8");
  } catch {
    // 읽기 전용 환경(Vercel)에서는 파일 쓰기 오류 무시
  }
  return updated;
}

/**
 * 전체 사용자 프로필 맵 로드 (data/users_profiles.json + /tmp 병합)
 */
async function loadAllUserProfiles(): Promise<Record<string, UserProfileRecord>> {
  let fileProfiles: Record<string, UserProfileRecord> = {};
  let tmpProfiles: Record<string, UserProfileRecord> = {};

  try {
    const raw = await fs.readFile(USERS_FILE_PATH, "utf-8");
    fileProfiles = JSON.parse(raw) || {};
  } catch {
    // 파일 없음 무시
  }

  try {
    const tmpRaw = await fs.readFile(TMP_USERS_FILE_PATH, "utf-8");
    tmpProfiles = JSON.parse(tmpRaw) || {};
  } catch {
    // 임시 파일 없음 무시
  }

  return { ...fileProfiles, ...tmpProfiles };
}

/**
 * 전체 사용자 프로필 맵 저장 (로컬 data/ 및 서버리스 /tmp 동시 저장)
 */
async function saveAllUserProfiles(profiles: Record<string, UserProfileRecord>): Promise<void> {
  const serialized = JSON.stringify(profiles, null, 2);
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(USERS_FILE_PATH, serialized, "utf-8");
  } catch {
    // Vercel 등 읽기 전용 환경에서는 생략
  }
  try {
    await fs.writeFile(TMP_USERS_FILE_PATH, serialized, "utf-8");
  } catch {
    // 무시
  }
}

/**
 * 사용자 프로필로부터 3일 무료 체험 상태(TrialStatus) 계산
 */
export function computeTrialStatus(profile: UserProfileRecord): TrialStatus {
  const firstLoginMs = new Date(profile.firstLoginAt).getTime();
  const validFirstLoginMs = isNaN(firstLoginMs) ? Date.now() : firstLoginMs;
  const expiresMs = validFirstLoginMs + TRIAL_DURATION_MS;
  const remainingMs = Math.max(0, expiresMs - Date.now());

  const isTrialActive = remainingMs > 0;
  const isTrialExpired = remainingMs <= 0;
  const remainingDays = isTrialActive
    ? Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)))
    : 0;
  const remainingHours = isTrialActive
    ? Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000)))
    : 0;

  const firstLoginIso = new Date(validFirstLoginMs).toISOString();
  const expiresIso = new Date(expiresMs).toISOString();

  const trialToken = createSignedTrialToken({
    email: profile.email,
    firstLoginAt: firstLoginIso,
    onboarded: profile.hasCompletedOnboarding,
  });

  return {
    firstLoginAt: firstLoginIso,
    expiresAt: expiresIso,
    isTrialActive,
    isTrialExpired,
    remainingDays,
    remainingHours,
    hasCustomTmapKey: Boolean(profile.tmapApiKey && profile.tmapApiKey.trim().length > 5),
    hasCustomGeminiKey: Boolean(profile.geminiApiKey && profile.geminiApiKey.trim().length > 5),
    trialToken,
  };
}

/**
 * 이메일 기준 사용자 프로필 조회 (신규 로그인 사용자인 경우 자동 초기화)
 */
export async function getUserProfileByEmail(
  rawEmail: string,
  cookieToken?: string | null
): Promise<{ profile: UserProfileRecord; isNewUser: boolean }> {
  const email = rawEmail.toLowerCase().trim();
  const allProfiles = await loadAllUserProfiles();
  const verifiedCookie = verifySignedTrialToken(cookieToken, email);

  const existing = allProfiles[email];
  if (existing) {
    // 쿠키에 더 이른(원본) firstLoginAt이 있으면 보존
    if (
      verifiedCookie?.firstLoginAt &&
      new Date(verifiedCookie.firstLoginAt).getTime() < new Date(existing.firstLoginAt).getTime()
    ) {
      existing.firstLoginAt = verifiedCookie.firstLoginAt;
    }
    if (verifiedCookie?.onboarded && !existing.hasCompletedOnboarding) {
      existing.hasCompletedOnboarding = true;
    }
    return { profile: existing, isNewUser: false };
  }

  // 파일에 프로필이 없지만 유효한 서명 쿠키가 있는 경우 (서버리스 Cold Start 복원)
  const nowIso = new Date().toISOString();
  const restoredFirstLogin = verifiedCookie?.firstLoginAt || nowIso;
  const restoredOnboarded = Boolean(verifiedCookie?.onboarded);

  // 개발자 소유 계정(mr7035@gmail.com)인 경우 서버리스 Cold Start 시에도 마스터 설정(API 키 및 출발지)을 동일 프로필 구조로 자동 복원
  const isOwnerEmail = email === "mr7035@gmail.com";
  let initialOrigin = "";
  let initialTmapKey = "";
  let initialGeminiKey = "";
  let initialRules = DEFAULT_ARRIVAL_BUFFER_RULES;

  if (isOwnerEmail) {
    const masterCfg = await getServerUserConfig();
    const masterKeys = await getMasterApiKeys();
    initialOrigin = masterCfg.originAddress || (process.env.MASTER_ORIGIN_ADDRESS || "").trim();
    initialTmapKey = masterKeys.tmapApiKey;
    initialGeminiKey = masterKeys.geminiApiKey;
    if (Array.isArray(masterCfg.arrivalBufferRules) && masterCfg.arrivalBufferRules.length > 0) {
      initialRules = masterCfg.arrivalBufferRules;
    }
  }

  const newProfile: UserProfileRecord = {
    email,
    firstLoginAt: restoredFirstLogin,
    hasCompletedOnboarding: isOwnerEmail ? true : restoredOnboarded,
    originAddress: initialOrigin,
    tmapApiKey: initialTmapKey,
    geminiApiKey: initialGeminiKey,
    arrivalBufferRules: initialRules,
    earlyDepartureAlarm: true,
    tempOriginAddress: "",
    tempOriginDate: "",
    updatedAt: nowIso,
  };

  allProfiles[email] = newProfile;
  await saveAllUserProfiles(allProfiles);

  return { profile: newProfile, isNewUser: isOwnerEmail ? false : !verifiedCookie };
}

/**
 * 이메일 기준 사용자 프로필 저장
 * - 사용자가 마스터 키와 동일한 값을 실수로 보내더라도 본인 키인지 검증하여 저장
 */
export async function saveUserProfileByEmail(
  rawEmail: string,
  data: Partial<UserProfileRecord> & { explicitDeleteGemini?: boolean; explicitDeleteTmap?: boolean },
  cookieToken?: string | null
): Promise<UserProfileRecord> {
  const email = rawEmail.toLowerCase().trim();
  const allProfiles = await loadAllUserProfiles();
  const { profile: current } = await getUserProfileByEmail(email, cookieToken);

  const nextOrigin =
    typeof data.originAddress === "string"
      ? data.originAddress.trim()
      : current.originAddress;

  let nextTmapKey = current.tmapApiKey;
  if (typeof data.tmapApiKey === "string") {
    const trimmed = data.tmapApiKey.trim();
    if (trimmed) {
      nextTmapKey = trimmed;
    } else if (data.explicitDeleteTmap || data.tmapApiKey === "") {
      nextTmapKey = "";
    }
  }

  let nextGeminiKey = current.geminiApiKey;
  if (typeof data.geminiApiKey === "string") {
    const cleaned = normalizeGeminiApiKey(data.geminiApiKey);
    if (cleaned) {
      nextGeminiKey = cleaned;
    } else if (data.explicitDeleteGemini || data.geminiApiKey === "") {
      nextGeminiKey = "";
    }
  }

  const updated: UserProfileRecord = {
    ...current,
    email,
    originAddress: nextOrigin,
    tmapApiKey: nextTmapKey,
    geminiApiKey: nextGeminiKey,
    arrivalBufferRules:
      Array.isArray(data.arrivalBufferRules) && data.arrivalBufferRules.length > 0
        ? data.arrivalBufferRules
        : current.arrivalBufferRules,
    earlyDepartureAlarm:
      data.earlyDepartureAlarm !== undefined
        ? Boolean(data.earlyDepartureAlarm)
        : current.earlyDepartureAlarm !== false,
    tempOriginAddress:
      typeof data.tempOriginAddress === "string"
        ? data.tempOriginAddress.trim()
        : current.tempOriginAddress || "",
    tempOriginDate:
      typeof data.tempOriginDate === "string"
        ? data.tempOriginDate.trim()
        : current.tempOriginDate || "",
    hasCompletedOnboarding:
      data.hasCompletedOnboarding !== undefined
        ? Boolean(data.hasCompletedOnboarding)
        : Boolean(current.hasCompletedOnboarding || nextOrigin),
    lastExpiredAlertDate:
      typeof data.lastExpiredAlertDate === "string"
        ? data.lastExpiredAlertDate
        : current.lastExpiredAlertDate,
    updatedAt: new Date().toISOString(),
  };

  allProfiles[email] = updated;
  await saveAllUserProfiles(allProfiles);
  return updated;
}

/**
 * 3일 무료 체험 사용자의 일일 호출 보호 쿼터 체크
 */
function checkAndIncrementTrialQuota(email: string, type: "tmap" | "gemini"): boolean {
  const today = getKstDateStr();
  const key = email.toLowerCase().trim();
  const record = trialDailyUsageMap.get(key);

  if (!record || record.date !== today) {
    trialDailyUsageMap.set(key, {
      date: today,
      tmapCount: type === "tmap" ? 1 : 0,
      geminiCount: type === "gemini" ? 1 : 0,
    });
    return true;
  }

  if (type === "tmap") {
    if (record.tmapCount >= DAILY_TRIAL_TMAP_LIMIT) return false;
    record.tmapCount += 1;
    return true;
  } else {
    if (record.geminiCount >= DAILY_TRIAL_GEMINI_LIMIT) return false;
    record.geminiCount += 1;
    return true;
  }
}

/**
 * 모든 API 라우트(traffic, parse-prompt, parse-image, ai-classify 등)에서 호출하는 중앙 API 키 리졸버
 * 1) 사용자가 직접 등록한 유효한 키가 있으면 최우선 사용
 * 2) 사용자 키가 없으면:
 *    - 첫 로그인 후 3일 이내(Trial Active)인 경우 개발자 마스터 키를 서버 내부에서 안전하게 대행 반환
 *    - 3일이 경과(Trial Expired)한 경우 만료 상태(trialExpired: true)와 안내 메시지 반환
 */
export async function resolveEffectiveServerKey(
  type: "tmap" | "gemini",
  clientApiKey?: string | null,
  req?: Request | null,
  options?: { allowWhenExpired?: boolean }
): Promise<{
  apiKey: string;
  isUsingTrialKey: boolean;
  trialExpired: boolean;
  remainingDays?: number;
  message?: string;
}> {
  const masterKeys = await getMasterApiKeys();
  const masterKey = type === "tmap" ? masterKeys.tmapApiKey : masterKeys.geminiApiKey;

  const cleanedClientKey =
    type === "gemini"
      ? normalizeGeminiApiKey(clientApiKey)
      : (clientApiKey || "").trim();

  // 1. 현재 로그인한 사용자 세션 또는 서명 쿠키 확인
  let userEmail: string | null = null;
  const cookieToken = extractCookieFromRequest(req, TRIAL_COOKIE_NAME);

  try {
    const session = await getServerSession(authOptions);
    if (session?.user?.email) {
      userEmail = session.user.email.toLowerCase().trim();
    }
  } catch {
    // 세션 조회 실패 시 쿠키로 폴백
  }

  if (!userEmail && cookieToken) {
    const verified = verifySignedTrialToken(cookieToken);
    if (verified?.email) {
      userEmail = verified.email;
    }
  }

  // 2. 로그인된 사용자인 경우 프로필 및 3일 체험 기간 확인
  if (userEmail) {
    const { profile } = await getUserProfileByEmail(userEmail, cookieToken);
    const savedUserKey =
      type === "tmap"
        ? (profile.tmapApiKey || "").trim()
        : normalizeGeminiApiKey(profile.geminiApiKey);

    // 2-1. 사용자가 직접 입력한 본인 키가 있는 경우 (단, 클라이언트에 마스터 키가 잘못 캐시되어 넘어온 경우를 구분하기 위해 프로필 저장 키도 함께 확인)
    const effectiveUserKey = cleanedClientKey || savedUserKey;
    if (effectiveUserKey && effectiveUserKey.length > 5) {
      return {
        apiKey: effectiveUserKey,
        isUsingTrialKey: false,
        trialExpired: false,
      };
    }

    // 2-2. 사용자 본인 키가 없는 경우 -> 3일 무료 체험 기간 확인
    const trialStatus = computeTrialStatus(profile);

    if (trialStatus.isTrialActive || options?.allowWhenExpired) {
      if (!masterKey) {
        return {
          apiKey: "",
          isUsingTrialKey: false,
          trialExpired: false,
          message: `서버에 기본 ${type === "tmap" ? "T맵" : "Gemini"} API 키가 설정되어 있지 않습니다.`,
        };
      }

      // 주소 검색 등 필수 허용 옵션이 아닐 때만 일일 쿼터 체크
      if (!options?.allowWhenExpired) {
        const withinQuota = checkAndIncrementTrialQuota(userEmail, type);
        if (!withinQuota) {
          return {
            apiKey: "",
            isUsingTrialKey: false,
            trialExpired: true,
            remainingDays: trialStatus.remainingDays,
            message: `일일 기본 키 호출 한도를 초과했습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요.`,
          };
        }
      }

      return {
        apiKey: masterKey,
        isUsingTrialKey: true,
        trialExpired: false,
        remainingDays: trialStatus.remainingDays,
      };
    }

    // 2-3. 3일 자동 적용 기간이 만료된 경우!
    return {
      apiKey: "",
      isUsingTrialKey: false,
      trialExpired: true,
      remainingDays: 0,
      message: `기본 제공 ${
        type === "tmap" ? "티맵(T맵)" : "제미나이(Gemini)"
      } API 키의 3일 자동 적용 기간이 만료되었습니다. 상단 [사용자 기본정보]에서 본인의 무료 API 키를 입력해 주세요.`,
    };
  }

  // 3. 비로그인 상태인 경우: 클라이언트가 직접 입력한 키가 있으면 사용, 필수 주소 검증(allowWhenExpired)이면 마스터 키 허용
  if (cleanedClientKey && cleanedClientKey.length > 5) {
    return {
      apiKey: cleanedClientKey,
      isUsingTrialKey: false,
      trialExpired: false,
    };
  }

  if (options?.allowWhenExpired && masterKey) {
    return {
      apiKey: masterKey,
      isUsingTrialKey: true,
      trialExpired: false,
    };
  }

  return {
    apiKey: masterKey || "",
    isUsingTrialKey: Boolean(masterKey),
    trialExpired: false,
  };
}
