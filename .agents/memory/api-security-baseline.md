---
name: API 보안 기본 원칙
description: API 기본 차단(로그인 필요) 정책, 공개 예외, RPA 공유 비밀, 노출된 비밀값 처리 원칙
---

- /api 아래 모든 경로는 기본적으로 로그인이 필요하다(라우터 맨 앞의 공통 게이트). 새 공개 경로가 필요하면 게이트의 공개 목록에 명시적으로 추가한다.
  **Why:** 운영 앱이 공개 상태이고, 예전에 보고서·마스터·업로드 API가 로그인 없이 열려 있었다.
  **How to apply:** 라우트별 requireAuth 누락에 의존하지 말 것. 공개 예외는 healthz, 로그인/SSO, HMAC 웹훅, 첨부 이미지 GET뿐.
- RPA API 모드는 X-RPA-Secret(env NCR_API_SECRET, 16자 이상)일 때만 pending/sync-status 접근 허용, 미설정이면 차단. 운영 RPA는 DB 직결 모드.
- 비밀값을 .replit [userenv] 에 평문으로 두지 않는다(저장소에 커밋됨). 수산톡 버튼 HMAC 키는 SESSION_SECRET 에서 파생.
  **Why:** 웹훅 비밀값과 시드 토큰이 .replit 으로 GitHub 에 노출된 적이 있다.
- 저장소에 노출됐던 기본 비밀번호(admin1234, soosan2024!)로는 내부 폴백 로그인을 막는다. 기본 admin 시드는 개발 환경 전용.
- rpa-ncr 비밀값(ERP 로그인 비번, DB URL, API secret)은 settings.local.json(gitignore)에 둔다.
