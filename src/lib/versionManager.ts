// 일정 수정 버전 관리 및 되돌리기(롤백) 매니저 모듈
import { LectureItem } from "@/types/lecture";

export type VersionActionType =
  | "initial_load"    // 초기 로드 시점
  | "sync"            // 양방향 동기화 완료
  | "update"          // 단일 일정 수정 전
  | "delete"          // 일정 삭제 전
  | "toggle_status"   // 완료/수납 상태 변경 전
  | "batch_parse"     // 일괄 자동 파싱 실행 전
  | "batch_tmap"      // 일괄 T맵 계산 실행 전
  | "batch_import"    // 일괄 일정 등록 전
  | "manual_backup"   // 사용자가 직접 수동 백업
  | "rollback";       // 되돌리기(롤백) 실행 직전 상태

export interface CalendarVersionSnapshot {
  id: string; // 고유 버전 ID
  timestamp: string; // ISO 8601 일시 (예: 2026-11-03T09:00:00.000Z)
  formattedTime: string; // 사람이 읽기 편한 한국어 일시 (예: 2026년 11월 3일 오전 09:00:00)
  label: string; // 버전 설명 (예: "강의 수정 전: [강의] OO초등학교")
  actionType: VersionActionType; // 작업 유형
  itemCount: number; // 해당 시점 일정 총 개수
  monthKey: string; // 대상 월 (예: "2026-11")
  lectures: LectureItem[]; // 당시 캘린더 전체 일정 스냅샷
}

const STORAGE_KEY = "lecture_calendar_version_history";
const MAX_VERSIONS = 10; // 로컬 스토리지 5MB 용량 초과(QuotaExceededError) 방지를 위해 최대 보관 버전 수 제한

/**
 * 스냅샷 내 타월 오염 데이터 제거 (해당 스냅샷의 monthKey에 속하는 일정만 유지)
 */
function sanitizeSnapshotLectures(lectures: LectureItem[], monthKey?: string): LectureItem[] {
  if (!Array.isArray(lectures)) return [];
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return lectures;
  return lectures.filter((item) => {
    const s = item?.startDateTime || "";
    const e = item?.endDateTime || "";
    return s.startsWith(monthKey) || e.startsWith(monthKey);
  });
}

/**
 * 로컬 스토리지 용량 부족 시 오래된 버전 스냅샷을 정리하여 여유 공간 확보
 */
export function pruneVersionSnapshots(keepCount: number = 8): void {
  if (typeof window === "undefined") return;
  try {
    if (keepCount <= 0) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const all = getAllVersions();
    if (all.length === 0) return;
    // 먼저 기존 대용량 항목을 비워 여유 공간을 확보한 뒤 정제된 스냅샷만 재저장
    localStorage.removeItem(STORAGE_KEY);
    const trimmed = all.slice(0, keepCount).map((snap) => {
      const cleanedLectures = sanitizeSnapshotLectures(snap.lectures, snap.monthKey);
      return {
        ...snap,
        itemCount: cleanedLectures.length,
        lectures: cleanedLectures,
      };
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 무시
    }
  }
}

/**
 * 한국어 날짜 및 시간 포맷팅 헬퍼
 * 예: "2026년 11월 3일 오전 09:00:00"
 */
export function formatSnapshotDateKorean(dateInput: Date | string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return "";

  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = d.getSeconds();

  const ampm = hours < 12 ? "오전" : "오후";
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${year}년 ${month}월 ${day}일 ${ampm} ${pad(displayHour)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * 간단한 한국어 날짜 및 분 포맷팅 (초 제외)
 * 예: "2026년 11월 3일 오전 09:00"
 */
export function formatSnapshotShortKorean(dateInput: Date | string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return "";

  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();

  const ampm = hours < 12 ? "오전" : "오후";
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${year}년 ${month}월 ${day}일 ${ampm} ${pad(displayHour)}:${pad(minutes)}`;
}

/**
 * 저장소에서 전체 버전 이력 가져오기
 */
export function getAllVersions(): CalendarVersionSnapshot[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const list: CalendarVersionSnapshot[] = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.error("버전 이력 불러오기 실패:", err);
    return [];
  }
}

/**
 * 특정 월(monthKey)에 해당하는 버전 목록 가져오기 (최신순 정렬)
 */
export function getVersionsByMonth(monthKey?: string): CalendarVersionSnapshot[] {
  const all = getAllVersions();
  const filtered = monthKey ? all.filter((v) => !v.monthKey || v.monthKey === monthKey) : all;
  return filtered.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

/**
 * 새 스냅샷 생성 및 저장
 * 만약 직전 스냅샷과 데이터가 완전히 동일하면 중복 저장을 방지합니다.
 */
export function saveVersionSnapshot(
  label: string,
  actionType: VersionActionType,
  lectures: LectureItem[],
  monthKey: string
): CalendarVersionSnapshot | null {
  if (typeof window === "undefined") return null;
  if (!lectures || lectures.length === 0) return null;

  try {
    const all = getAllVersions();
    const now = new Date();

    // 직전 스냅샷과 내용이 완전 동일한지 검사
    if (all.length > 0) {
      const last = all[0];
      if (
        last.monthKey === monthKey &&
        last.itemCount === lectures.length &&
        JSON.stringify(last.lectures) === JSON.stringify(lectures)
      ) {
        // 데이터 변경사항이 없으면 불필요한 스냅샷 생성 건너뜀
        return null;
      }
    }

    const newSnapshot: CalendarVersionSnapshot = {
      id: `ver_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: now.toISOString(),
      formattedTime: formatSnapshotDateKorean(now),
      label,
      actionType,
      itemCount: lectures.length,
      monthKey,
      lectures: JSON.parse(JSON.stringify(lectures)), // 깊은 복사
    };

    const updatedList = [newSnapshot, ...all].slice(0, MAX_VERSIONS);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedList));
    } catch {
      // 용량 초과 시 보관 개수를 단계적으로 줄여 재시도
      const fallbackList = updatedList.slice(0, 5);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fallbackList));
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }

    return newSnapshot;
  } catch (err) {
    console.warn("버전 스냅샷 저장 생략:", err);
    return null;
  }
}

/**
 * 사용자가 입력한 특정 날짜/시간(예: 2026-11-03 09:00)에 해당하는
 * 가장 적절한 스냅샷 탐색 (해당 일시 이전 또는 가장 가까운 시점의 스냅샷)
 */
export function findClosestSnapshot(
  targetDate: Date,
  monthKey?: string
): CalendarVersionSnapshot | null {
  const versions = getVersionsByMonth(monthKey);
  if (versions.length === 0) return null;

  const targetTime = targetDate.getTime();

  // 1차: 지정 일시보다 이전에 생성된 스냅샷 중 가장 최근의 것 (해당 일시 당시의 상태)
  const beforeSnapshots = versions.filter((v) => new Date(v.timestamp).getTime() <= targetTime);
  if (beforeSnapshots.length > 0) {
    // timestamp 내림차순 정렬되어 있으므로 첫 번째 항목이 직전 상태
    return beforeSnapshots[0];
  }

  // 2차: 만약 지정 일시 이전의 스냅샷이 없다면, 시간 오차가 가장 적은(가장 가까운) 스냅샷 반환
  let closest = versions[0];
  let minDiff = Math.abs(new Date(closest.timestamp).getTime() - targetTime);

  for (let i = 1; i < versions.length; i++) {
    const diff = Math.abs(new Date(versions[i].timestamp).getTime() - targetTime);
    if (diff < minDiff) {
      minDiff = diff;
      closest = versions[i];
    }
  }

  return closest;
}

/**
 * 특정 버전 삭제
 */
export function deleteVersionSnapshot(id: string): void {
  if (typeof window === "undefined") return;
  try {
    const all = getAllVersions().filter((v) => v.id !== id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch (err) {
    console.error("스냅샷 삭제 실패:", err);
  }
}

/**
 * 전체 버전 이력 초기화
 */
export function clearAllVersionSnapshots(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.error("버전 이력 초기화 실패:", err);
  }
}

/**
 * 액션 유형별 한글 라벨 및 색상 스타일 정의
 */
export function getActionBadgeInfo(actionType: VersionActionType): {
  text: string;
  badgeClass: string;
} {
  switch (actionType) {
    case "initial_load":
      return { text: "초기 로드", badgeClass: "bg-blue-100 text-blue-700 border-blue-200" };
    case "sync":
      return { text: "동기화", badgeClass: "bg-sky-100 text-sky-700 border-sky-200" };
    case "update":
      return { text: "일정 수정 전", badgeClass: "bg-amber-100 text-amber-700 border-amber-200" };
    case "delete":
      return { text: "일정 삭제 전", badgeClass: "bg-red-100 text-red-700 border-red-200" };
    case "toggle_status":
      return { text: "상태 변경 전", badgeClass: "bg-purple-100 text-purple-700 border-purple-200" };
    case "batch_parse":
      return { text: "일괄 파싱 전", badgeClass: "bg-indigo-100 text-indigo-700 border-indigo-200" };
    case "batch_tmap":
      return { text: "T맵 계산 전", badgeClass: "bg-cyan-100 text-cyan-700 border-cyan-200" };
    case "batch_import":
      return { text: "일괄 등록 전", badgeClass: "bg-emerald-100 text-emerald-700 border-emerald-200" };
    case "manual_backup":
      return { text: "수동 백업", badgeClass: "bg-teal-100 text-teal-700 border-teal-200" };
    case "rollback":
      return { text: "되돌리기 직전", badgeClass: "bg-rose-100 text-rose-700 border-rose-200" };
    default:
      return { text: "백업", badgeClass: "bg-gray-100 text-gray-700 border-gray-200" };
  }
}
