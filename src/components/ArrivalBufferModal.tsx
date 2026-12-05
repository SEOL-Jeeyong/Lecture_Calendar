"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect } from "react";
import { X, Clock, RotateCcw, Check, Save, Info } from "lucide-react";
import {
  ArrivalBufferRule,
  DEFAULT_ARRIVAL_BUFFER_RULES,
  ARRIVAL_BUFFER_RULES_STORAGE_KEY,
  getSavedArrivalBufferRules,
} from "@/lib/traffic";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

interface ArrivalBufferModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave?: (newRules: ArrivalBufferRule[]) => void;
}

export const ArrivalBufferModal: React.FC<ArrivalBufferModalProps> = ({
  isOpen,
  onClose,
  onSave,
}) => {
  const { roleText } = useUserRole();
  const [rules, setRules] = useState<ArrivalBufferRule[]>(DEFAULT_ARRIVAL_BUFFER_RULES);

  useEffect(() => {
    if (isOpen) {
      setRules(getSavedArrivalBufferRules());
    }
  }, [isOpen]);

  // Esc 키를 누르면 최신(내부) 팝업창인 현재 모달만 닫기
  useModalEscape(isOpen, onClose, 40);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  // 특정 구간의 도착 여유시간 변경
  const handleBufferChange = (index: number, valueStr: string) => {
    const val = parseInt(valueStr, 10);
    const num = isNaN(val) ? 0 : Math.max(0, Math.min(180, val));
    setRules((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], bufferMinutes: num };
      return next;
    });
  };

  // 기본값으로 복원
  const handleResetToDefault = () => {
    if (window.confirm(roleText(String("도착 여유시간 설정을 시스템 기본값으로 초기화하시겠습니까?")))) {
      setRules(DEFAULT_ARRIVAL_BUFFER_RULES);
    }
  };

  // 저장
  const handleSave = () => {
    try {
      localStorage.setItem(ARRIVAL_BUFFER_RULES_STORAGE_KEY, JSON.stringify(rules));
    } catch (e) {
      console.warn("로컬스토리지 저장 실패:", e);
    }
    // 프로젝트 폴더 내 data/user_settings.json에도 도착 여유시간 설정 동기화
    fetch("/api/settings/user-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ arrivalBufferRules: rules }),
    }).catch(() => {});
    if (onSave) {
      onSave(rules);
    }
    onClose();
  };

  const renderRangeLabel = (rule: ArrivalBufferRule) => {
    let text = "";
    if (rule.minMinutes === 0 && rule.maxMinutes !== null) {
      text = `${rule.maxMinutes}분 미만`;
    } else if (rule.maxMinutes === null) {
      text = `${rule.minMinutes}분 이상`;
    } else {
      text = `${rule.minMinutes}분 ~ ${rule.maxMinutes}분`;
    }

    return (
      <span className="flex items-center gap-1">
        <span>{roleText((text) || "")}</span>
        <span className="font-normal text-xs text-slate-400">소요</span>
      </span>
    );
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-4 bg-black/25 overflow-hidden overscroll-contain cursor-pointer animate-in fade-in duration-200"
    >
      <div
        {...contentProps}
        className="relative w-full max-w-lg max-h-[88dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden cursor-default"
      >
        {/* 헤더 */}
        <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {roleText("이동시간별 강의 도착 여유시간 설정\n              ")}</h2>
              <p className="text-xs text-slate-500">
                {roleText("이동 소요시간에 따라 강의 전 도착 여유시간을 자동으로 산출합니다.\n              ")}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 안내문 */}
        <div
          className="p-5 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          <div className="p-3.5 bg-blue-50/70 rounded-2xl border border-blue-100 flex items-start space-x-2 text-xs text-blue-800">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                {roleText("예: 이동시간이 84분인 경우 60~90분 구간(50분 전)이 적용되어, 16:00 강의 시 15:10 도착 목표로 출발시간이 계산됩니다.\n              ")}</p>
              <p className="text-blue-600 text-[11px]">
                각 구간의 도착 여유시간을 원하는 분(min) 단위로 조정할 수 있습니다.
              </p>
            </div>
          </div>

          {/* 구간별 설정 표 */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs divide-y divide-slate-100">
            <div className="grid grid-cols-12 bg-slate-50/80 px-4 py-2.5 text-xs font-bold text-slate-600">
              <div className="col-span-6 flex items-center">T맵 이동 소요시간 구간</div>
              <div className="col-span-6 flex items-center justify-end">{roleText("강의 전 도착 목표")}</div>
            </div>

            {rules.map((rule, idx) => (
              <div
                key={idx}
                className="grid grid-cols-12 items-center px-4 py-3 hover:bg-slate-50/50 transition-colors text-sm"
              >
                <div className="col-span-6 font-semibold text-slate-800 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                  {renderRangeLabel(rule)}
                </div>
                <div className="col-span-6 flex items-center justify-end space-x-2">
                  <span className="text-xs text-slate-500">{roleText("강의 시작")}</span>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={0}
                      max={180}
                      step={5}
                      value={rule.bufferMinutes}
                      onChange={(e) => handleBufferChange(idx, e.target.value)}
                      className="w-16 px-2 py-1 text-center font-bold text-blue-700 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none text-sm"
                    />
                    <span className="ml-1 text-xs font-bold text-slate-700">분 전</span>
                    <span className="ml-1 text-xs font-normal text-slate-400">도착</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 푸터 버튼 */}
        <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={handleResetToDefault}
            className="flex items-center space-x-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 px-3 py-1.5 rounded-lg hover:bg-slate-200/60 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>기본값으로 복원</span>
          </button>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors"
            >
              취소
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center space-x-1 px-5 py-2 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-md shadow-blue-500/20 active:scale-95 transition-all"
            >
              <Save className="w-4 h-4" />
              <span>저장 및 적용</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
