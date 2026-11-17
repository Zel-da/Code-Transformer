---
name: API codegen orval 버전 호환
description: openapi.yaml 변경 후 클라이언트/zod 재생성 시 orval 버전이 zod 버전과 맞아야 함
---

lib/api-zod 는 zod 3 기반인데, 워크스페이스에 함께 설치된 최신 orval(zod 4 출력)이 codegen 에 잡히면
zod 3 에 없는 API(zod.int, zod.email 등)를 생성해 typecheck:libs 가 깨지고 무관한 대량 diff 가 생긴다.

**Why:** 커밋된 생성물은 구버전 orval(8.5.x)로 만들어졌고, zod 를 4로 올리지 않는 한 그 버전과 맞춰야 한다.
**How to apply:** 재생성 후 git diff --stat 이 바꾼 스키마 분량만큼만 나오는지 확인하고, 대량 diff 면
되돌린 뒤 node_modules/.pnpm 안의 8.5.x orval 바이너리로 직접 실행한다.
