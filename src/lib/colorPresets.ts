// 10가지 가독성 높은 색상 및 폰트쌍 프리셋 정의

export interface ColorFontPreset {
  id: string;
  name: string;
  category: string;
  bgColor: string; // 카드 배경 Tailwind 클래스
  borderColor: string; // 테두리 색상
  textColor: string; // 주요 텍스트 색상
  badgeBg: string; // 뱃지 배경
  badgeText: string; // 뱃지 텍스트
  fontFamily: string; // CSS 폰트 스택
  fontName: string; // 표시용 폰트 이름
  googleColorId: string; // 구글 캘린더 색상 ID 매핑 (1~11)
}

export const COLOR_FONT_PRESETS: ColorFontPreset[] = [
  {
    id: "blue-modern",
    name: "1. 모던 블루 (기본 강의)",
    category: "기본 강의",
    bgColor: "bg-blue-50/70",
    borderColor: "border-blue-300",
    textColor: "text-blue-950",
    badgeBg: "bg-blue-600",
    badgeText: "text-white",
    fontFamily: "'Pretendard', -apple-system, sans-serif",
    fontName: "프리텐다드 (Pretendard)",
    googleColorId: "9", // Bold blue
  },
  {
    id: "gray-travel",
    name: "2. 슬레이트 그레이 (이동/출발)",
    category: "출발/이동",
    bgColor: "bg-slate-100/90",
    borderColor: "border-slate-300",
    textColor: "text-slate-800",
    badgeBg: "bg-slate-500",
    badgeText: "text-white",
    fontFamily: "'Pretendard', -apple-system, sans-serif",
    fontName: "프리텐다드 (Pretendard)",
    googleColorId: "8", // Gray
  },
  {
    id: "emerald-clean",
    name: "3. 에메랄드 그린 (수납 완료/정산)",
    category: "수납/정산",
    bgColor: "bg-emerald-50/80",
    borderColor: "border-emerald-300",
    textColor: "text-emerald-950",
    badgeBg: "bg-emerald-600",
    badgeText: "text-white",
    fontFamily: "'Noto Sans KR', sans-serif",
    fontName: "본고딕 (Noto Sans)",
    googleColorId: "2", // Sage/Green
  },
  {
    id: "violet-elegant",
    name: "4. 바이올렛 퍼플 (특강/대학원)",
    category: "특별 강의",
    bgColor: "bg-purple-50/80",
    borderColor: "border-purple-300",
    textColor: "text-purple-950",
    badgeBg: "bg-purple-600",
    badgeText: "text-white",
    fontFamily: "'Gmarket Sans', sans-serif",
    fontName: "Gmarket Sans (깔끔한 제목체)",
    googleColorId: "3", // Grape
  },
  {
    id: "amber-warm",
    name: "5. 앰버 오렌지 (미수납/주의)",
    category: "주의/미수납",
    bgColor: "bg-amber-50/80",
    borderColor: "border-amber-300",
    textColor: "text-amber-950",
    badgeBg: "bg-amber-500",
    badgeText: "text-white",
    fontFamily: "'Pretendard', sans-serif",
    fontName: "프리텐다드 (Pretendard)",
    googleColorId: "5", // Banana/Yellow
  },
  {
    id: "rose-friendly",
    name: "6. 로즈 핑크 (초등/체험/청소년)",
    category: "체험/청소년",
    bgColor: "bg-rose-50/80",
    borderColor: "border-rose-300",
    textColor: "text-rose-950",
    badgeBg: "bg-rose-500",
    badgeText: "text-white",
    fontFamily: "'Nanum Gothic', sans-serif",
    fontName: "나눔고딕 (부드러운 고딕)",
    googleColorId: "4", // Flamingo
  },
  {
    id: "indigo-pro",
    name: "7. 인디고 네이비 (기업/공공기관)",
    category: "기업 출강",
    bgColor: "bg-indigo-50/80",
    borderColor: "border-indigo-300",
    textColor: "text-indigo-950",
    badgeBg: "bg-indigo-700",
    badgeText: "text-white",
    fontFamily: "'Pretendard', -apple-system, sans-serif",
    fontName: "프리텐다드 (신뢰감 있는 고딕)",
    googleColorId: "1", // Lavender
  },
  {
    id: "teal-fresh",
    name: "8. 틸 민트 (온라인/화상강의)",
    category: "온라인/화상",
    bgColor: "bg-teal-50/80",
    borderColor: "border-teal-300",
    textColor: "text-teal-950",
    badgeBg: "bg-teal-600",
    badgeText: "text-white",
    fontFamily: "'Noto Sans KR', sans-serif",
    fontName: "본고딕 (Noto Sans)",
    googleColorId: "7", // Peacock
  },
  {
    id: "charcoal-vip",
    name: "9. 딥 차콜 (VIP/중요 행사)",
    category: "VIP/핵심",
    bgColor: "bg-zinc-100",
    borderColor: "border-zinc-400",
    textColor: "text-zinc-900",
    badgeBg: "bg-zinc-800",
    badgeText: "text-white",
    fontFamily: "'Pretendard', sans-serif",
    fontName: "프리텐다드 (고대비 차콜)",
    googleColorId: "11", // Graphite
  },
  {
    id: "sunset-coral",
    name: "10. 선셋 코랄 (주말/야간 강의)",
    category: "주말/야간",
    bgColor: "bg-orange-50/80",
    borderColor: "border-orange-300",
    textColor: "text-orange-950",
    badgeBg: "bg-orange-600",
    badgeText: "text-white",
    fontFamily: "'Nanum Square', sans-serif",
    fontName: "나눔스퀘어 (또렷한 가독성)",
    googleColorId: "6", // Tangerine
  },
];

export function getPresetById(id?: string): ColorFontPreset {
  return (
    COLOR_FONT_PRESETS.find((p) => p.id === id) ||
    COLOR_FONT_PRESETS[0] // 기본 모던 블루
  );
}
