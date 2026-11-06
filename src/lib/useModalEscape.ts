"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

interface ModalEscapeEntry {
  id: symbol;
  priority: number;
  openedAt: number;
  onClose: () => void;
}

// 현재 열려 있는 모든 모달/팝업의 닫기 핸들러 스택 (PC Esc 키 및 스마트폰 뒤로가기 버튼 공통)
const modalEscapeStack: ModalEscapeEntry[] = [];
const modalStackListeners = new Set<() => void>();
let sequenceCounter = 0;
let isGlobalListenerAttached = false;

// 스마트폰 뒤로가기 1회 터치 시 popstate/Escape 중복 발생으로 2개 팝업이 동시 닫히는 현상을 막기 위한 쿨다운 타임스탬프
let lastModalClosedAt = 0;
const MODAL_CLOSE_COOLDOWN_MS = 380;

// 브라우저 History API(pushState / back) 스택 깊이 동기화 상태
let pushedHistoryDepth = 0;
let ignorePopStateCount = 0;

function notifyModalStackListeners() {
  modalStackListeners.forEach((listener) => listener());
}

/**
 * 최근 지정 시간(기본 380ms) 이내에 모달 닫기가 실행되었는지 확인
 */
export function wasModalRecentlyClosed(withinMs: number = MODAL_CLOSE_COOLDOWN_MS): boolean {
  return Date.now() - lastModalClosedAt < withinMs;
}

/**
 * 모달이 방금 닫혔음을 기록하여 직후 연쇄 닫힘을 방지
 */
export function markModalClosedNow(): void {
  lastModalClosedAt = Date.now();
}

/**
 * 사용자 클릭(onClick) 이벤트 핸들러 내부에서 동기적으로 브라우저 History 스택을 1단계 추가
 * - Android Chrome의 History Manipulation Intervention(비동기 pushState 스킵 현상)을 원천 방지하기 위해
 *   실제 사용자 터치/클릭 이벤트 흐름 안에서 즉시 pushState를 수행합니다.
 */
export function pushModalHistoryStep(): void {
  if (typeof window === "undefined") return;
  pushedHistoryDepth += 1;
  window.history.pushState(
    { lectureCalendarModalDepth: pushedHistoryDepth },
    ""
  );
}

export function getPushedHistoryDepth(): number {
  return pushedHistoryDepth;
}

export function setPushedHistoryDepth(depth: number): void {
  pushedHistoryDepth = Math.max(0, depth);
}

export function getIgnorePopStateCount(): number {
  return ignorePopStateCount;
}

export function incrementIgnorePopStateCount(): void {
  ignorePopStateCount += 1;
}

export function decrementIgnorePopStateCount(): void {
  ignorePopStateCount = Math.max(0, ignorePopStateCount - 1);
}

/**
 * 현재 열려 있는 모달 중 가장 높은 우선순위(priority) 및 가장 최근에 열린(openedAt) 최상위 모달의 인덱스 반환
 */
function getTopModalIndex(): number {
  if (modalEscapeStack.length === 0) return -1;

  let topIndex = modalEscapeStack.length - 1;
  for (let i = modalEscapeStack.length - 2; i >= 0; i--) {
    const candidate = modalEscapeStack[i];
    const currentTop = modalEscapeStack[topIndex];
    if (
      candidate.priority > currentTop.priority ||
      (candidate.priority === currentTop.priority && candidate.openedAt > currentTop.openedAt)
    ) {
      topIndex = i;
    }
  }

  return topIndex;
}

/**
 * 현재 열려 있는 모달 중 가장 최상위(내부/최근) 팝업창 1개만 닫기
 * - PC Esc 키 및 스마트폰 뒤로가기(popstate) 버튼에서 공통 사용
 */
export function closeTopmostModal(): boolean {
  const now = Date.now();
  // 스마트폰 뒤로가기 1회 입력 시 중복 이벤트(Escape + popstate 등)로 인해 하위 팝업까지 한꺼번에 꺼지는 현상 원천 차단
  if (now - lastModalClosedAt < MODAL_CLOSE_COOLDOWN_MS) {
    return true;
  }

  const topIndex = getTopModalIndex();
  if (topIndex === -1) return false;

  const targetModal = modalEscapeStack[topIndex];
  if (!targetModal) return false;

  lastModalClosedAt = now;

  // 연속 입력 시 동일한 팝업이 중복 호출되지 않도록 스택에서 즉시 제거 후 닫기 실행
  modalEscapeStack.splice(topIndex, 1);
  removeGlobalListenerIfEmpty();
  targetModal.onClose();
  notifyModalStackListeners();

  return true;
}

function handleGlobalModalKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (modalEscapeStack.length === 0) return;

  // 다른 모달이나 하위 컴포넌트의 Esc 이벤트 리스너가 중복 실행되지 않도록 즉시 전파 차단
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  closeTopmostModal();
}

function ensureGlobalListener() {
  if (typeof window === "undefined") return;
  if (!isGlobalListenerAttached) {
    // 캡처(capture) 단계에서 최우선으로 가로채어 하위 팝업/캘린더의 중복 닫힘을 원천 차단
    window.addEventListener("keydown", handleGlobalModalKeyDown, true);
    isGlobalListenerAttached = true;
  }
}

function removeGlobalListenerIfEmpty() {
  if (typeof window === "undefined") return;
  if (isGlobalListenerAttached && modalEscapeStack.length === 0) {
    window.removeEventListener("keydown", handleGlobalModalKeyDown, true);
    isGlobalListenerAttached = false;
  }
}

/**
 * 현재 열려 있는 모달이 존재하는지 확인
 */
export function hasActiveModal(): boolean {
  return modalEscapeStack.length > 0;
}

/**
 * 현재 열려 있는 모든 모달/팝업의 총 개수 반환
 */
export function getActiveModalCount(): number {
  return modalEscapeStack.length;
}

function subscribeModalStack(listener: () => void): () => void {
  modalStackListeners.add(listener);
  return () => {
    modalStackListeners.delete(listener);
  };
}

function getServerModalCountSnapshot(): number {
  return 0;
}

/**
 * 현재 열려 있는 모든 중첩 모달/팝업의 총 개수를 실시간 구독하는 훅
 * - 스마트폰 앱/브라우저에서 팝업창이 2개 이상 겹쳐 열렸을 때 뒤로가기 버튼으로 1개씩 닫히도록 History 스택 깊이와 연동
 */
export function useActiveModalCount(): number {
  return useSyncExternalStore(
    subscribeModalStack,
    getActiveModalCount,
    getServerModalCountSnapshot
  );
}

/**
 * 중첩 모달/팝업 환경에서 Esc 키 및 스마트폰 뒤로가기 버튼 입력 시 가장 최근에 열린(최상위) 팝업창 1개만 닫히도록 관리하는 훅
 * @param isOpen 모달 열림 여부
 * @param onClose 모달 닫기 콜백
 * @param priority 중첩 우선순위 (기본값 10, 상위/내부 팝업일수록 높은 값 지정 가능)
 */
export function useModalEscape(
  isOpen: boolean,
  onClose: () => void,
  priority: number = 10
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const entryId = Symbol("modal-escape-entry");
    const entry: ModalEscapeEntry = {
      id: entryId,
      priority,
      openedAt: ++sequenceCounter,
      onClose: () => {
        onCloseRef.current();
      },
    };

    modalEscapeStack.push(entry);
    ensureGlobalListener();
    notifyModalStackListeners();

    return () => {
      const idx = modalEscapeStack.findIndex((item) => item.id === entryId);
      if (idx !== -1) {
        modalEscapeStack.splice(idx, 1);
        removeGlobalListenerIfEmpty();
        notifyModalStackListeners();
      } else {
        removeGlobalListenerIfEmpty();
      }
    };
  }, [isOpen, priority]);
}
