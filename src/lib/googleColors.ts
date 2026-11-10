// 구글 캘린더(Google Calendar) 색상 팔레트 완벽 매핑
export const GOOGLE_CALENDAR_COLORS: Record<string, { bg: string; text: string; name: string }> = {
  "1": { bg: "#659ef5", text: "#ffffff", name: "라벤더 (하늘파랑)" },
  "2": { bg: "#18cd88", text: "#ffffff", name: "세이지 (에메랄드 초록)" },
  "3": { bg: "#9e6bf8", text: "#ffffff", name: "포도 (보라)" },
  "4": { bg: "#f36a94", text: "#ffffff", name: "플라밍고 (분홍)" },
  "5": { bg: "#ffc001", text: "#1f2937", name: "바나나 (노랑)" },
  "6": { bg: "#fc871d", text: "#ffffff", name: "귤 (주황)" },
  "7": { bg: "#2ed0d3", text: "#ffffff", name: "공작 (청록/민트)" },
  "8": { bg: "#b1b1b1", text: "#ffffff", name: "흑연 (회색)" },
  "9": { bg: "#3068e1", text: "#ffffff", name: "블루베리 (진파랑)" },
  "10": { bg: "#5ac517", text: "#ffffff", name: "바질 (연두/초록)" },
  "11": { bg: "#f14f4d", text: "#ffffff", name: "토마토 (빨강)" },
  "teal": { bg: "#2ed0d3", text: "#ffffff", name: "공작 (청록/민트)" },
};

// 구글 캘린더 공식 12색 팔레트 (위 6개, 아래 6개 2행 배열 - 첨부 이미지와 위치 및 색상 100% 일치)
export const GOOGLE_CALENDAR_12_PALETTE = [
  // 1행 (6개): 파랑 -> 빨강 -> 분홍 -> 주황 -> 노랑 -> 에메랄드 초록
  { id: "", bg: "#4b8ffe", text: "#ffffff", name: "캘린더 기본색 (파랑)" },
  { id: "11", bg: "#f14f4d", text: "#ffffff", name: "토마토 (빨강)" },
  { id: "4", bg: "#f36a94", text: "#ffffff", name: "플라밍고 (분홍)" },
  { id: "6", bg: "#fc871d", text: "#ffffff", name: "귤 (주황)" },
  { id: "5", bg: "#ffc001", text: "#1f2937", name: "바나나 (노랑)" },
  { id: "2", bg: "#18cd88", text: "#ffffff", name: "세이지 (에메랄드 초록)" },

  // 2행 (6개): 연두/초록 -> 청록/민트 -> 하늘파랑 -> 진파랑 -> 보라 -> 회색
  { id: "10", bg: "#5ac517", text: "#ffffff", name: "바질 (연두/초록)" },
  { id: "7", bg: "#2ed0d3", text: "#ffffff", name: "공작 (청록/민트)" },
  { id: "1", bg: "#659ef5", text: "#ffffff", name: "라벤더 (하늘파랑)" },
  { id: "9", bg: "#3068e1", text: "#ffffff", name: "블루베리 (진파랑)" },
  { id: "3", bg: "#9e6bf8", text: "#ffffff", name: "포도 (보라)" },
  { id: "8", bg: "#b1b1b1", text: "#ffffff", name: "흑연 (회색)" },
];

export const MASTER_EMAIL = "mr7035@gmail.com";

export const COLOR_LABELS_STORAGE_KEY = "google_calendar_color_labels";
export const USER_COLOR_LABELS_STORAGE_KEY = "google_calendar_color_labels_user_v2";

// 마스터/개발자(mr7035@gmail.com) 전용 기본 색상 라벨 (기존 설정 100% 영구 보존)
export const MASTER_COLOR_LABELS: Record<string, string> = {
  default: "강의", // 기본 파랑
  "11": "중요",   // 빨강 (토마토)
  "6": "당근",    // 주황 (귤)
  "5": "가족",    // 노랑 (바나나)
  "10": "레몬",   // 연두 (바질)
  "7": "SW",      // 청록/민트 (공작)
  "9": "학회",    // 진파랑 (블루베리)
  "3": "싫음",    // 보라 (포도)
  "8": "ToDo",    // 회색 (흑연)
};

// 신규 로그인 계정 및 일반 사용자를 위한 기본 색상 라벨 ('강의'만 기본 표기, 나머지는 모두 빈칸)
export const DEFAULT_COLOR_LABELS: Record<string, string> = {
  default: "강의", // 기본 파랑만 '강의'로 표시되고 그 외는 전부 빈칸("")
};

// 구글 캘린더 기본 색상: 사용자의 캘린더 기본 색상 (#4b8ffe)
export const DEFAULT_GOOGLE_COLOR = { bg: "#4b8ffe", text: "#ffffff", name: "캘린더 기본색 (파랑)" };

/**
 * HEX 색상(#RRGGBB)을 흰색(#ffffff)과 지정 비율로 혼합하여 흐린(파스텔) HEX 색상으로 변환
 * - 불투명(Opaque) 색상을 유지하므로 타임테이블 배경 가로줄이 비치지 않으면서도 날짜가 지난 일정을 흐리게 표시함
 */
function blendHexWithWhite(hex: string, colorRatio: number = 0.48): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return hex;

  const mix = (channel: number) =>
    Math.round(channel * colorRatio + 255 * (1 - colorRatio))
      .toString(16)
      .padStart(2, "0");

  return `#${mix(r)}${mix(g)}${mix(b)}`;
}

/**
 * HEX 색상(#RRGGBB)을 지정 비율만큼 진하게(어둡게) 변환하여 배지 경계선(border) 색상 생성
 * - 동일 색상의 일정이 연속해서 나올 때도 테두리가 뚜렷하게 구분되도록 배경색 대비 약 25~28% 진한 톤 적용
 */
function darkenHex(hex: string, factor: number = 0.72): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return hex;

  const darken = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel * factor)))
      .toString(16)
      .padStart(2, "0");

  return `#${darken(r)}${darken(g)}${darken(b)}`;
}

/**
 * 구글 캘린더의 실제 색상을 100% 그대로 복원하여 반환
 * - 1순위: 구글 캘린더에 지정된 고유 색상(colorId: 1~11, teal)이 있는 경우 -> 100% 구글 원본 색상 그대로 반영!
 * - 2순위: 시스템 자동생성 출발/이동 안내 블록이고 색상 미지정인 경우 -> 회색 칼럼 (#616161)
 * - 3순위: 기본 색상 -> 구글 캘린더 주 캘린더 기본 색상(#4b8ffe) 100% 일치 적용
 * - isPastDate가 true(일정 종료시간이 지난 경우)인 경우 색상을 흰색과 배합하여 흐리게 반환
 */
export function resolveEventColors(
  item: {
    isTravelItem?: boolean;
    isLecture?: boolean;
    googleColorId?: string;
    summary?: string;
    calendarDefaultBg?: string;
  },
  isPastDate: boolean = false
) {
  let base: { bg: string; border: string; text: string; badge: string };

  // 1. 구글 캘린더에 지정된 고유 색상이 있는 경우 -> 무조건 해당 색상 유지! (최우선)
  if (item.googleColorId && GOOGLE_CALENDAR_COLORS[item.googleColorId]) {
    const gc = GOOGLE_CALENDAR_COLORS[item.googleColorId];
    base = {
      bg: gc.bg,
      border: darkenHex(gc.bg, 0.72),
      text: gc.text,
      badge: item.isTravelItem ? "출발/이동" : item.isLecture ? "강의" : "일정",
    };
  } else if (item.isTravelItem) {
    // 2. 시스템 자동생성 출발/이동 안내 블록이고 고유 색상이 없는 경우 -> 회색 칼럼
    base = {
      bg: "#616161",
      border: "#424242",
      text: "#ffffff",
      badge: "출발/이동",
    };
  } else {
    // 3. 색상 미지정(기본색 선택) 시 -> 팔레트 첫 번째 '캘린더 기본색 (파랑)'(#4b8ffe) 100% 일치 적용
    base = {
      bg: DEFAULT_GOOGLE_COLOR.bg,
      border: darkenHex(DEFAULT_GOOGLE_COLOR.bg, 0.72),
      text: DEFAULT_GOOGLE_COLOR.text,
      badge: item.isLecture ? "강의" : "일정",
    };
  }

  if (!isPastDate) {
    return base;
  }

  const fadedBg = blendHexWithWhite(base.bg, 0.48);
  return {
    bg: fadedBg,
    border: darkenHex(fadedBg, 0.75),
    text: base.text === "#ffffff" ? "#ffffff" : blendHexWithWhite(base.text, 0.55),
    badge: base.badge,
  };
}
