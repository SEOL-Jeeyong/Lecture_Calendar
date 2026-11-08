@echo off
chcp 65001 >nul
REM 배치 파일이 위치한 프로젝트 루트 폴더로 이동합니다.
cd /d "%~dp0"

REM 기존에 3000번 포트를 점유하고 있는 이전/숨김 서버 프로세스가 있다면 먼저 깔끔하게 종료합니다.
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000 " ^| findstr "LISTENING"') do (
    taskkill /F /T /PID %%a >nul 2>&1
)

echo [안내] 로컬 개발 서버 터미널 창을 작업 표시줄에 최소화하여 시작하는 중입니다. 잠시만 기다려 주세요...
start "강의 캘린더 서버 (Port 3000)" /MIN /D "%~dp0" cmd /k "title 강의 캘린더 서버 (Port 3000) && npm run dev"

REM 3000번 포트가 실제로 열릴 때까지 최대 30초 동안 1초 간격으로 대기합니다.
set /a WAIT_COUNT=0
:WAIT_LOOP
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":3000 " | findstr "LISTENING" >nul
if %errorlevel%==0 goto SERVER_READY
set /a WAIT_COUNT+=1
if %WAIT_COUNT% LSS 30 goto WAIT_LOOP

:SERVER_READY
echo [안내] 서버가 준비되었습니다! 브라우저에서 http://localhost:3000 창을 엽니다...
start http://localhost:3000
exit /b 0