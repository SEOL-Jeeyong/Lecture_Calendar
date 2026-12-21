#!/usr/bin/env node
/**
 * 커밋 전(pre-commit) 비밀정보·민감 파일 유출 차단 스크립트
 * - 탐지 시 매칭된 원문(비밀값)은 출력하지 않고 파일명과 유형만 출력합니다.
 */
const { execFileSync } = require("child_process");

// 커밋 금지 파일 목록(정규식)
const BLOCKED_FILES = [
  /^data\/user_settings\.json$/,
  /^data\/users_profiles\.json$/,
  /^\.env(\..+)?$/,
  /^client_secret_.*\.json$/,
];

// 허용되는 예외 파일
const ALLOWED_FILES = [/^\.env\.example$/];

// 추가된 코드 라인(+)에서 탐지할 비밀정보 패턴
const SECRET_PATTERNS = [
  { name: "Google/Gemini AQ API 키", regex: /AQ\.[0-9A-Za-z_.-]{20,}/ },
  { name: "Google AIza API 키", regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: "Google OAuth Client Secret", regex: /GOCSPX-[0-9A-Za-z_-]{10,}/ },
  {
    name: "GitHub 토큰",
    regex: /(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}/,
  },
  { name: "OpenAI/Anthropic API 키", regex: /sk-[0-9A-Za-z_-]{20,}/ },
  { name: "Slack 토큰", regex: /xox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "AWS Access Key", regex: /AKIA[0-9A-Z]{16}/ },
  { name: "개인키(Private Key) 헤더", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

function runGit(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
}

function main() {
  const violations = [];

  // 1) 스테이징된 추가/수정/이름변경 파일명 검사 (삭제 제외: ACMR)
  const stagedFilesRaw = runGit([
    "-c",
    "core.quotePath=false",
    "diff",
    "--cached",
    "--name-only",
    "--diff-filter=ACMR",
  ]);
  const stagedFiles = stagedFilesRaw
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter(Boolean);

  for (const file of stagedFiles) {
    if (ALLOWED_FILES.some((re) => re.test(file))) continue;
    if (BLOCKED_FILES.some((re) => re.test(file))) {
      violations.push(`[금지 파일] ${file}`);
    }
  }

  // 2) 스테이징된 추가(+) 라인 내용 검사
  const diffRaw = runGit([
    "-c",
    "core.quotePath=false",
    "diff",
    "--cached",
    "-U0",
    "--diff-filter=ACMR",
  ]);

  let currentFile = "";
  for (const line of diffRaw.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    const added = line.slice(1);
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(added)) {
        violations.push(`[${pattern.name}] ${currentFile}`);
      }
    }
  }

  if (violations.length > 0) {
    console.error("\n[보안 차단] 커밋에 민감 파일 또는 API 키 패턴이 감지되어 차단했습니다:");
    for (const v of [...new Set(violations)]) {
      console.error(`  - ${v}`);
    }
    console.error("\n조치: 해당 파일/키를 제거하고 환경변수(.env.local 등)로 옮긴 뒤 다시 커밋하세요.");
    process.exit(1);
  }
}

main();
