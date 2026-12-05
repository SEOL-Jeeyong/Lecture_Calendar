"use client";
import { useUserRole } from "@/components/UserRoleProvider";

import React, { useState, useEffect, useMemo } from "react";
import {
  History,
  RotateCcw,
  Camera,
  Calendar,
  Clock,
  Trash2,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  X,
  Search,
  Sparkles,
  Layers,
  ArrowRight,
  CheckCircle,
} from "lucide-react";
import { LectureItem } from "@/types/lecture";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";
import {
  CalendarVersionSnapshot,
  getVersionsByMonth,
  deleteVersionSnapshot,
  clearAllVersionSnapshots,
  findClosestSnapshot,
  saveVersionSnapshot,
  getActionBadgeInfo,
  formatSnapshotDateKorean,
  formatSnapshotShortKorean,
} from "@/lib/versionManager";

interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentMonthKey: string;
  currentLectures: LectureItem[];
  onRestore: (snapshot: CalendarVersionSnapshot, syncToGoogle: boolean) => Promise<void>;
  onManualBackup: (label: string) => void;
}

export function VersionHistoryModal({
  isOpen,
  onClose,
  currentMonthKey,
  currentLectures,
  onRestore,
  onManualBackup,
}: VersionHistoryModalProps) {
  const { roleText } = useUserRole();
  const [versions, setVersions] = useState<CalendarVersionSnapshot[]>([]);
  const [selectedSnapshot, setSelectedSnapshot] = useState<CalendarVersionSnapshot | null>(null);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [syncToGoogle, setSyncToGoogle] = useState<boolean>(true);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);

  // 특정 일시 검색/되돌리기 입력 상태
  // 기본값: 현재 날짜의 오전 09:00:00 (사용자 예시: '2026년 11월 3일 오전 9시')
  const [targetDateStr, setTargetDateStr] = useState<string>(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, "0");
    const d = String(today.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}T09:00`;
  });
  const [searchedSnapshot, setSearchedSnapshot] = useState<CalendarVersionSnapshot | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  // 수동 백업 메모 입력 상태
  const [manualBackupNote, setManualBackupNote] = useState<string>("");
  const [isManualBackupOpen, setIsManualBackupOpen] = useState(false);

  // 모달 오픈 시 버전 목록 새로고침
  const loadVersions = () => {
    const list = getVersionsByMonth(currentMonthKey);
    setVersions(list);
  };

  useEffect(() => {
    if (isOpen) {
      loadVersions();
      setSearchedSnapshot(null);
      setHasSearched(false);
      setExpandedVersionId(null);
    }
  }, [isOpen, currentMonthKey]);

  // Esc 키 입력 시 버전 이력 모달 닫기
  useModalEscape(isOpen, onClose, 10);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  if (!isOpen) return null;

  // 특정 일시 기준 가장 가까운 스냅샷 찾기
  const handleSearchClosestSnapshot = () => {
    if (!targetDateStr) return;
    const d = new Date(targetDateStr);
    if (isNaN(d.getTime())) {
      alert(roleText(String("유효한 날짜 및 시간을 입력해 주세요.")));
      return;
    }
    const found = findClosestSnapshot(d, currentMonthKey);
    setSearchedSnapshot(found);
    setHasSearched(true);
  };

  // 특정 빠른 프리셋 (오늘 오전 9시, 어제 오전 9시, 1시간 전 등)
  const handleQuickSetTime = (preset: "today_9am" | "yesterday_9am" | "one_hour_ago") => {
    const now = new Date();
    let target = new Date();
    if (preset === "today_9am") {
      target.setHours(9, 0, 0, 0);
    } else if (preset === "yesterday_9am") {
      target.setDate(target.getDate() - 1);
      target.setHours(9, 0, 0, 0);
    } else if (preset === "one_hour_ago") {
      target.setHours(target.getHours() - 1);
    }

    const y = target.getFullYear();
    const m = String(target.getMonth() + 1).padStart(2, "0");
    const d = String(target.getDate()).padStart(2, "0");
    const hh = String(target.getHours()).padStart(2, "0");
    const mm = String(target.getMinutes()).padStart(2, "0");
    const str = `${y}-${m}-${d}T${hh}:${mm}`;
    setTargetDateStr(str);

    // 자동 검색 실행
    const found = findClosestSnapshot(target, currentMonthKey);
    setSearchedSnapshot(found);
    setHasSearched(true);
  };

  // 되돌리기 실행
  const handleExecuteRestore = async (snapshot: CalendarVersionSnapshot) => {
    const confirmMsg = `🕒 [${snapshot.formattedTime}] 상태로 되돌리시겠습니까?\n\n- 사유: ${snapshot.label}\n- 복원될 일정 개수: ${snapshot.itemCount}개\n- 구글 캘린더 동기화: ${syncToGoogle ? "예 (구글 캘린더에도 즉시 반영)" : "아니오 (로컬 화면만 복원)"}\n\n※ 되돌리기 직전의 현재 상태는 '되돌리기 직전 백업'으로 자동 보관되므로 언제든 다시 원상복구할 수 있습니다.`;
    if (!window.confirm(roleText(String(confirmMsg)))) return;

    try {
      setIsRestoring(true);
      await onRestore(snapshot, syncToGoogle);
      loadVersions();
      alert(roleText(String(`✅ 성공적으로 [${snapshot.formattedTime}] 상태로 복원되었습니다!`)));
      onClose();
    } catch (err: any) {
      alert(roleText(String(`되돌리기 실패: ${err?.message || err}`)));
    } finally {
      setIsRestoring(false);
    }
  };

  // 수동 백업 생성
  const handleCreateManualBackup = () => {
    const note = manualBackupNote.trim() || "사용자 수동 백업";
    onManualBackup(note);
    setManualBackupNote("");
    setIsManualBackupOpen(false);
    loadVersions();
    alert(roleText(String("📸 현재 캘린더 상태가 새 버전 스냅샷으로 안전하게 백업되었습니다.")));
  };

  // 스냅샷 삭제
  const handleDeleteSnapshot = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(roleText(String("이 버전 스냅샷 기록을 삭제하시겠습니까?")))) return;
    deleteVersionSnapshot(id);
    loadVersions();
  };

  // 전체 기록 삭제
  const handleClearAll = () => {
    if (!window.confirm(roleText(String("모든 버전 이력 기록을 삭제하시겠습니까?\n(현재 캘린더 일정 자체는 삭제되지 않습니다.)")))) return;
    clearAllVersionSnapshots();
    loadVersions();
  };

  return (
    <div
      {...backdropProps}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-2.5 sm:p-4 overflow-hidden overscroll-contain cursor-pointer"
    >
      <div
        {...contentProps}
        className="bg-white rounded-2xl shadow-2xl border border-gray-100 max-w-3xl w-full max-h-[90dvh] sm:max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in duration-200 cursor-default"
      >
        {/* 헤더 */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-gray-100 bg-gradient-to-r from-blue-50/80 to-indigo-50/50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                일정 수정 버전 관리 & 되돌리기
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-semibold border border-blue-200">
                  {versions.length}개 보관 중
                </span>
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                일정 수정을 잘못했을 때, 원하는 과거 시점의 상태로 안전하게 복원할 수 있습니다.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 영역 */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-6 space-y-6"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          {/* 1. 특정 일시 상태로 빠른 되돌리기 (사용자 핵심 요구사항) */}
          <div className="bg-gradient-to-br from-indigo-50/90 via-blue-50/60 to-purple-50/40 rounded-xl p-5 border border-indigo-100/80 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-600" />
                <h3 className="font-bold text-sm text-indigo-950">
                  특정 일시 상태로 되돌리기 (Time-Travel)
                </h3>
              </div>
              {/* 빠른 프리셋 버튼 */}
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleQuickSetTime("today_9am")}
                  className="px-2 py-1 rounded bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-medium transition-colors"
                >
                  오늘 오전 9시
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickSetTime("yesterday_9am")}
                  className="px-2 py-1 rounded bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-medium transition-colors"
                >
                  어제 오전 9시
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickSetTime("one_hour_ago")}
                  className="px-2 py-1 rounded bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-medium transition-colors"
                >
                  1시간 전
                </button>
              </div>
            </div>

            <p className="text-xs text-indigo-700 mb-3">
              원하는 과거 일시(예: <span className="font-semibold underline">2026년 11월 3일 오전 9시</span>)를 지정하시면,
              해당 시점 당시의 캘린더 버전 스냅샷을 즉시 탐색하여 복원합니다.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <input
                type="datetime-local"
                value={targetDateStr}
                onChange={(e) => setTargetDateStr(e.target.value)}
                className="flex-1 px-3.5 py-2 text-sm bg-white border border-indigo-200 rounded-lg text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 font-medium"
              />
              <button
                type="button"
                onClick={handleSearchClosestSnapshot}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap"
              >
                <Search className="w-4 h-4" />
                이 시점 상태 찾기
              </button>
            </div>

            {/* 검색 결과 표시 */}
            {hasSearched && (
              <div className="mt-3 p-3.5 bg-white rounded-lg border border-indigo-200 animate-in fade-in">
                {searchedSnapshot ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <CheckCircle className="w-4 h-4 text-emerald-600" />
                        <span className="text-xs font-bold text-gray-900">
                          지정 시점에 해당하는 버전 스냅샷을 찾았습니다
                        </span>
                      </div>
                      <div className="text-xs text-gray-600">
                        <span className="font-semibold text-indigo-700">
                          {searchedSnapshot.formattedTime}
                        </span>{" "}
                        · {roleText((searchedSnapshot.label) || "")} ({searchedSnapshot.itemCount}개 일정)
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() => handleExecuteRestore(searchedSnapshot)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      이 상태로 즉시 되돌리기
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-amber-700">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>해당 시점 주변에 저장된 버전 이력이 없습니다.</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 옵션 및 수동 백업 바 */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-gray-50 rounded-xl border border-gray-200">
            {/* 구글 캘린더 동기화 옵션 */}
            <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-gray-700">
              <input
                type="checkbox"
                checked={syncToGoogle}
                onChange={(e) => setSyncToGoogle(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
              />
              <span className="font-medium">
                되돌리기 시 <strong>구글 캘린더 서버</strong>에도 즉시 반영 동기화
              </span>
            </label>

            {/* 수동 백업 버튼 */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsManualBackupOpen(!isManualBackupOpen)}
                className="px-3 py-1.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
              >
                <Camera className="w-3.5 h-3.5 text-blue-600" />
                지금 상태 스냅샷 저장
              </button>
              {versions.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="px-2.5 py-1.5 text-xs text-gray-400 hover:text-red-600 transition-colors"
                  title="버전 이력 전체 삭제"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 수동 백업 인라인 입력 폼 */}
          {isManualBackupOpen && (
            <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl flex items-center gap-2 animate-in fade-in">
              <input
                type="text"
                placeholder="백업 메모 입력 (예: 대규모 일정 수정 전 백업)"
                value={manualBackupNote}
                onChange={(e) => setManualBackupNote(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreateManualBackup()}
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-blue-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={handleCreateManualBackup}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold shadow-sm transition-colors whitespace-nowrap"
              >
                저장하기
              </button>
            </div>
          )}

          {/* 버전 타임라인 리스트 */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              버전 히스토리 타임라인 (최신순)
            </h4>

            {versions.length === 0 ? (
              <div className="py-12 text-center text-gray-400 border-2 border-dashed border-gray-200 rounded-xl">
                <History className="w-10 h-10 mx-auto text-gray-300 mb-2" />
                <p className="text-sm font-medium text-gray-600">아직 저장된 버전 이력이 없습니다.</p>
                <p className="text-xs text-gray-400 mt-1">
                  일정을 수정하거나 [지금 상태 스냅샷 저장]을 누르면 자동으로 버전이 기록됩니다.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm">
                {versions.map((ver, idx) => {
                  const badge = getActionBadgeInfo(ver.actionType);
                  const isExpanded = expandedVersionId === ver.id;
                  const isCurrentLatest = idx === 0;

                  return (
                    <div
                      key={ver.id}
                      className={`p-4 transition-colors ${
                        isCurrentLatest ? "bg-blue-50/30" : "hover:bg-gray-50/80"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          {/* 배지 및 일시 */}
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge.badgeClass}`}
                            >
                              {roleText((badge.text) || "")}
                            </span>
                            <span className="text-sm font-bold text-gray-900">
                              {ver.formattedTime}
                            </span>
                            {isCurrentLatest && (
                              <span className="text-[10px] font-bold bg-green-100 text-green-700 px-2 py-0.5 rounded-full border border-green-200">
                                최신 상태
                              </span>
                            )}
                          </div>

                          {/* 설명 및 정보 */}
                          <div className="text-xs text-gray-700 font-medium">
                            {roleText((ver.label) || "")}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5 flex items-center gap-3">
                            <span>등록된 일정: {ver.itemCount}개</span>
                            <span>대상 월: {ver.monthKey}</span>
                          </div>
                        </div>

                        {/* 작업 액션 버튼들 */}
                        <div className="flex items-center gap-2 self-end sm:self-center">
                          {/* 일정 목록 펼쳐보기 */}
                          <button
                            type="button"
                            onClick={() => setExpandedVersionId(isExpanded ? null : ver.id)}
                            className="px-2.5 py-1.5 text-xs text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg flex items-center gap-1 transition-colors"
                          >
                            <span>미리보기</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {/* 이 버전으로 되돌리기 버튼 */}
                          <button
                            type="button"
                            disabled={isRestoring}
                            onClick={() => handleExecuteRestore(ver)}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            이 시점으로 되돌리기
                          </button>

                          {/* 개별 삭제 */}
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSnapshot(ver.id, e)}
                            className="p-1.5 text-gray-300 hover:text-red-500 rounded transition-colors"
                            title="이 버전 기록 삭제"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* 미리보기 드롭다운 */}
                      {isExpanded && (
                        <div className="mt-3 p-3 bg-gray-50 rounded-lg border border-gray-200 text-xs animate-in fade-in">
                          <div className="font-semibold text-gray-700 mb-2 flex items-center justify-between">
                            <span>해당 버전의 일정 요약 ({ver.lectures.length}건)</span>
                            <span className="text-[11px] text-gray-400">
                              {roleText("강의: ")}{ver.lectures.filter((l) => l.isLecture).length}건 / 기타: {ver.lectures.filter((l) => !l.isLecture).length}건
                            </span>
                          </div>
                          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                            {ver.lectures.map((item, i) => (
                              <div
                                key={item.id || i}
                                className="flex items-center justify-between py-1 px-2 bg-white rounded border border-gray-100 text-gray-700"
                              >
                                <div className="truncate flex-1 font-medium">
                                  {roleText((item.summary || "제목 없음") || "")}
                                </div>
                                <div className="text-[11px] text-gray-400 ml-2 whitespace-nowrap">
                                  {item.startDateTime ? item.startDateTime.replace("T", " ") : ""}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 푸터 */}
        <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex items-center justify-between">
          <div className="text-xs text-gray-500 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              일정을 수정하거나 삭제할 때마다 이전 상태가 자동으로 안전하게 보관됩니다.
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg text-xs font-semibold transition-colors"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
