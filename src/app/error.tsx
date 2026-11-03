"use client";

import React, { useEffect } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("화면 렌더링 오류 발생:", error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-6 shadow-xl border border-slate-200 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 mx-auto flex items-center justify-center">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">화면을 불러오는 중 오류가 발생했습니다</h2>
          <p className="text-xs text-slate-500 mt-1 whitespace-pre-wrap break-words">
            {error?.message || "일시적인 데이터 형식 문제일 수 있습니다."}
          </p>
        </div>
        <button
          onClick={() => reset()}
          className="flex items-center justify-center space-x-1.5 w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl shadow-md transition-all active:scale-95"
        >
          <RefreshCw className="w-4 h-4" />
          <span>다시 시도하기</span>
        </button>
      </div>
    </div>
  );
}
