"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React from "react";
import { X, Navigation, RefreshCw, CalendarCheck, ArrowRight, Ban, MapPin } from "lucide-react";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

export interface RecalculatePromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  newAddress: string;
  onSelectOption: (option: "all" | "tomorrow") => void;
}

/**
 * 기본 출발지 주소 변경 저장 후 출발시간 재계산 여부 및 범위를 선택하는 모달
 */
export const RecalculatePromptModal: React.FC<RecalculatePromptModalProps> = ({
  isOpen,
  onClose,
  newAddress,
  onSelectOption,
}) => {
  const { roleText } = useUserRole();
  // ESC 키 누르면 취소(닫기)
  useModalEscape(isOpen, onClose, 35);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-4 bg-black/40 backdrop-blur-[2px] overflow-hidden overscroll-contain cursor-pointer animate-in fade-in duration-200"
    >
      <div
        {...contentProps}
        className="relative w-full max-w-md flex flex-col bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default animate-in zoom-in-95 duration-200"
      >
        {/* 상단 헤더 */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/25">
              <Navigation className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 leading-tight">
                {roleText("강의 출발시간 재계산\n              ")}</h2>
              <p className="text-[11px] text-slate-500">기본 출발지 주소 변경 감지</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 transition-colors"
            title="닫기 (취소)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 안내 */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="text-center sm:text-left space-y-1.5">
            <h3 className="text-sm sm:text-base font-bold text-slate-800">
              {roleText("강의 출발시간을 다시 계산하시겠습니까?\n            ")}</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              {roleText("기본 출발지가 새 주소로 변경되었습니다. 변경된 주소를 기준으로 강의 장소까지의 권장 출발시간(🚗)을 다시 계산할 범위를 선택해 주세요.\n            ")}</p>
          </div>

          {/* 변경된 새 주소 미리보기 카드 */}
          {newAddress && (
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-blue-50/70 border border-blue-200/80 text-xs">
              <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="font-semibold text-blue-900 block truncate">
                  새 출발지: {newAddress}
                </span>
              </div>
            </div>
          )}

          {/* 3가지 선택지 옵션 */}
          <div className="space-y-2.5 pt-1">
            {/* 옵션 1: 전체 강의 다시 계산 */}
            <button
              type="button"
              onClick={() => {
                onSelectOption("all");
                onClose();
              }}
              className="w-full flex items-center justify-between p-3.5 rounded-2xl border-2 border-blue-500/80 bg-blue-50/60 hover:bg-blue-100/90 text-left transition-all active:scale-[0.98] group cursor-pointer shadow-xs"
            >
              <div className="flex items-center space-x-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <RefreshCw className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-blue-950 flex items-center gap-1.5">
                    <span>{roleText("전체 강의 다시 계산")}</span>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-blue-600 text-white">
                      전체 일정
                    </span>
                  </div>
                  <div className="text-xs text-blue-700/80 truncate mt-0.5">
                    {roleText("등록된 모든 강의(강의ON)의 출발시간을 다시 계산합니다\n                  ")}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-blue-500 shrink-0 ml-2 group-hover:translate-x-0.5 transition-transform" />
            </button>

            {/* 옵션 2: 내일까지의 강의만 다시 계산 */}
            <button
              type="button"
              onClick={() => {
                onSelectOption("tomorrow");
                onClose();
              }}
              className="w-full flex items-center justify-between p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-100/80 text-left transition-all active:scale-[0.98] group cursor-pointer shadow-xs"
            >
              <div className="flex items-center space-x-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <CalendarCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-indigo-950 flex items-center gap-1.5">
                    <span>{roleText("내일까지의 강의만 다시 계산")}</span>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                      빠른 갱신
                    </span>
                  </div>
                  <div className="text-xs text-indigo-700/80 truncate mt-0.5">
                    {roleText("오늘 및 내일 예정된 강의 일정의 출발시간만 빠르게 다시 계산합니다\n                  ")}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-indigo-500 shrink-0 ml-2 group-hover:translate-x-0.5 transition-transform" />
            </button>

            {/* 옵션 3: 취소 */}
            <button
              type="button"
              onClick={onClose}
              className="w-full flex items-center justify-between p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100/80 text-left transition-all active:scale-[0.98] group cursor-pointer"
            >
              <div className="flex items-center space-x-3 min-w-0">
                <div className="p-2 rounded-xl bg-slate-200 text-slate-600 group-hover:bg-slate-300 transition-colors shrink-0">
                  <Ban className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-700">취소</div>
                  <div className="text-xs text-slate-400 truncate mt-0.5">
                    지금은 다시 계산하지 않고 그대로 둡니다
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-400 group-hover:text-slate-600 transition-colors shrink-0 ml-2">
                닫기
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
