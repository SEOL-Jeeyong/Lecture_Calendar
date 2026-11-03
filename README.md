# 강의 캘린더 (Lecture Calendar PWA)

> 구글 캘린더 연동 강사 전용 일정·상세 정보 자동 추출 및 수납 관리 PWA 웹 애플리케이션

![Next.js](https://img.shields.io/badge/Next.js-14-black)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-3-blue)
![PWA](https://img.shields.io/badge/PWA-Supported-green)
![Gemini AI](https://img.shields.io/badge/Gemini_Vision-Multimodal-orange)

---

## 📌 주요 핵심 기능

1. **Google Calendar 실시간 연동**:
   - Google OAuth 2.0으로 로그인하여 구글 캘린더의 일정을 안전하게 동기화합니다.
   - 외부 DB 없이 구글 캘린더의 `extendedProperties.private`를 활용하여 11개 필드 및 상태값을 클라우드에 영구 보관합니다.
2. **캡처 이미지 & 배정표 다중 일정 AI 자동 파싱**:
   - 엑셀 배정표 캡처본이나 카카오톡 대화 캡처본을 **`Ctrl + V`로 붙여넣거나 드래그앤드롭**하면 Gemini Multimodal AI가 이미지 내 여러 행의 일정을 즉시 분리 인식합니다.
   - **일괄 확인 및 구글 캘린더 등록 모달(`BatchImportModal`)**을 통해 한 번의 클릭으로 여러 일정을 캘린더에 동시 생성합니다.
3. **11개 상세 항목 스키마 관리**:
   - 1. 기관명 / 2. 기관주소 / 3. 담당자 / 4. 담당자연락처1 / 5. 담당자연락처2
   - 6. 방문장소 / 7. 강의장소 / 8. 강사료(원) / 9. 주차 정보 / 10. 준비물 / 11. 참고사항
4. **강의 완료 및 수납 상태 실시간 정산**:
   - [강의 완료], [수납 완료] 토글 버튼을 원클릭으로 변경
   - 상단 대시보드 3대 핵심 지표 자동 계산:
     - 1) 이번 달 총 예정 강의료 (전체 강의 합계)
     - 2) 이번 달 수납 완료 금액 (수납 완료 항목 합계)
     - 3) 미수납 금액 (미수납 항목 합계)
5. **모바일/PC 반응형 PWA 지원**:
   - 모바일 브라우저(사파리/크롬)에서 '홈 화면에 추가' 시 앱처럼 독립 실행(standalone) 가능.

---

## 🚀 빠른 시작 가이드 (Getting Started)

### 1. 패키지 설치
```bash
npm install
```

### 2. 환경 변수 설정 (`.env.local`)
`.env.example` 파일을 복사하여 `.env.local`을 생성하고 키를 입력합니다:
```env
# Google Cloud Console OAuth 2.0 클라이언트
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret

# NextAuth 설정
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=your_random_secret_string

# Gemini AI (캡처 이미지 및 비정형 텍스트 멀티모달 파싱)
GEMINI_API_KEY=your_gemini_api_key
```

> **TIP**: `GOOGLE_CLIENT_ID`나 `GEMINI_API_KEY`가 아직 설정되지 않은 상태에서도 기본 로컬 모의(Mock) 데이터 및 휴리스틱 파서로 모든 UI와 정산 기능, 로컬스토리지 저장을 100% 체험하실 수 있습니다.

### 3. 로컬 개발 서버 실행
```bash
npm run dev
```
브라우저에서 `http://localhost:3000`에 접속합니다.

### 4. 프로덕션 빌드
```bash
npm run build
npm start
```
