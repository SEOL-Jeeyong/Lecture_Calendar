import Link from "next/link";
import { Calendar } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-6 shadow-xl border border-slate-200 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-600 mx-auto flex items-center justify-center">
          <Calendar className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">페이지를 찾을 수 없습니다</h2>
        <p className="text-xs text-slate-500">
          요청하신 경로가 올바르지 않습니다.
        </p>
        <Link
          href="/"
          className="inline-block py-2.5 px-6 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl transition-all"
        >
          메인 캘린더로 이동
        </Link>
      </div>
    </div>
  );
}
