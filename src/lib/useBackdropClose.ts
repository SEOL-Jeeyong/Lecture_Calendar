"use client";

import { useRef, useCallback } from "react";

/**
 * 모달 배경(Backdrop) 클릭 시 닫힘 처리 커스텀 훅
 *
 * [해결하는 문제]
 * 모달 내부에서 텍스트 선택 등을 위해 마우스 왼쪽 버튼을 누른(클릭on / mousedown) 상태로 드래그하다가,
 * 마우스 커서가 모달 외부(배경 오버레이)로 벗어난 상태에서 마우스 버튼을 떼면(클릭off / mouseup),
 * 브라우저의 이벤트 버블링 메커니즘상 공통 조상인 배경에서 'click' 이벤트가 발생하여
 * 원치 않게 팝업창이 닫히는 현상을 원천 방지합니다.
 *
 * [원리]
 * 1. 마우스/터치 다운이 '배경 오버레이 자체'(e.target === e.currentTarget)에서 시작되었을 때만 플래그를 true로 설정합니다.
 * 2. 모달 내부 콘텐츠에서 마우스/터치 다운이 발생하면 플래그를 즉시 false로 설정하고 버블링을 방지합니다.
 * 3. 최종 'click' 이벤트 발생 시 플래그가 true이고 타깃도 배경 자체일 때만 onClose 콜백을 실행합니다.
 */
export function useBackdropClose(onClose?: () => void) {
  const isBackdropPointerDownRef = useRef(false);

  // 배경 오버레이에서 포인터(마우스/터치)를 눌렀을 때
  const handleBackdropMouseDown = useCallback((e: React.MouseEvent) => {
    isBackdropPointerDownRef.current = e.target === e.currentTarget;
  }, []);

  const handleBackdropTouchStart = useCallback((e: React.TouchEvent) => {
    isBackdropPointerDownRef.current = e.target === e.currentTarget;
  }, []);

  // 배경 오버레이 클릭 완료 시
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      // 마우스다운과 클릭(업) 모두 배경 오버레이 자체에서 일어난 경우에만 닫기 실행
      if (isBackdropPointerDownRef.current && e.target === e.currentTarget) {
        onClose?.();
      }
      isBackdropPointerDownRef.current = false;
    },
    [onClose]
  );

  // 모달 내부 콘텐츠에서 포인터를 눌렀을 때
  const handleContentMouseDown = useCallback((e: React.MouseEvent) => {
    isBackdropPointerDownRef.current = false;
    e.stopPropagation();
  }, []);

  const handleContentTouchStart = useCallback((e: React.TouchEvent) => {
    isBackdropPointerDownRef.current = false;
  }, []);

  // 모달 내부 콘텐츠 클릭 시 배경으로의 이벤트 전파 차단
  const handleContentClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return {
    backdropProps: {
      onMouseDown: handleBackdropMouseDown,
      onTouchStart: handleBackdropTouchStart,
      onClick: handleBackdropClick,
    },
    contentProps: {
      onMouseDown: handleContentMouseDown,
      onTouchStart: handleContentTouchStart,
      onClick: handleContentClick,
    },
    handleBackdropMouseDown,
    handleBackdropTouchStart,
    handleBackdropClick,
    handleContentMouseDown,
    handleContentTouchStart,
    handleContentClick,
  };
}
