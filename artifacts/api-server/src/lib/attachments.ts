// 부적합 보고 첨부(사진·동영상) 한도.
// 2026-11-12 화성 미팅: 소음·작동 상태 확인용 동영상 첨부, 개수는 사진과 합산 10개.
// 동영상 용량은 ERP 첨부 기준에 맞춰 환경변수 MAX_VIDEO_UPLOAD_MB 로 조정한다.

export const MAX_ATTACHMENTS = 10;

export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;

const DEFAULT_MAX_VIDEO_MB = 100;
const DEFAULT_MAX_IMAGE_MB = 20;

function readMb(envKey: string, fallback: number): number {
  const raw = process.env[envKey];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getUploadLimits() {
  return {
    maxAttachments: MAX_ATTACHMENTS,
    maxVideoBytes: Math.floor(readMb("MAX_VIDEO_UPLOAD_MB", DEFAULT_MAX_VIDEO_MB) * 1024 * 1024),
    maxImageBytes: Math.floor(readMb("MAX_IMAGE_UPLOAD_MB", DEFAULT_MAX_IMAGE_MB) * 1024 * 1024),
    allowedVideoTypes: [...ALLOWED_VIDEO_TYPES],
  };
}

function toMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

/**
 * 업로드 요청(파일 메타데이터) 검증. 문제가 있으면 사용자에게 보여줄 한국어 메시지를 반환한다.
 * 서명 URL 은 실제 업로드 크기를 강제하지 못하므로 이 검사는 정직한 클라이언트를 위한 1차 방어선이다.
 */
export function validateUploadRequest(contentType: string, size: number): string | null {
  const type = contentType.toLowerCase().split(";")[0]!.trim();
  const limits = getUploadLimits();
  if (type.startsWith("image/")) {
    if (size > limits.maxImageBytes) {
      return `사진 용량이 너무 큽니다 (최대 ${toMb(limits.maxImageBytes)}).`;
    }
    return null;
  }
  if (type.startsWith("video/")) {
    if (!(ALLOWED_VIDEO_TYPES as readonly string[]).includes(type)) {
      return "지원하지 않는 동영상 형식입니다. MP4, MOV, WEBM 파일만 올릴 수 있습니다.";
    }
    if (size > limits.maxVideoBytes) {
      return `동영상 용량이 너무 큽니다 (1개당 최대 ${toMb(limits.maxVideoBytes)}). 짧게 다시 촬영해 주세요.`;
    }
    return null;
  }
  // 그 외(피드백 페이지의 PDF·오피스 문서 등)는 사진과 같은 용량 한도만 적용
  if (size > limits.maxImageBytes) {
    return `파일 용량이 너무 큽니다 (최대 ${toMb(limits.maxImageBytes)}).`;
  }
  return null;
}

// 첨부 URL 은 이 서버 저장소 경로만 허용 (예전 모바일 앱은 /objects/... 형태로 보냄).
// 외부·내부 주소를 넣어 RPA PC 가 엉뚱한 곳에 요청하게 만드는 것을 막는다.
const STORAGE_URL_RE = /^(\/api\/storage)?\/objects\/[A-Za-z0-9/_-]+$/;

/** 보고서에 저장할 첨부 URL 목록 검증 (개수 합산·경로 형식). */
export function validateReportAttachments(
  imageUrls: string[] | null | undefined,
  videoUrls: string[] | null | undefined,
  imageUrl?: string | null,
): string | null {
  const images = imageUrls ?? [];
  const videos = videoUrls ?? [];
  if (images.length + videos.length > MAX_ATTACHMENTS) {
    return `사진과 동영상은 합쳐서 최대 ${MAX_ATTACHMENTS}개까지 첨부할 수 있습니다.`;
  }
  if (images.some((u) => !STORAGE_URL_RE.test(u)) || (imageUrl && !STORAGE_URL_RE.test(imageUrl))) {
    return "사진 첨부 경로가 올바르지 않습니다.";
  }
  if (videos.some((u) => !STORAGE_URL_RE.test(u))) {
    return "동영상 첨부 경로가 올바르지 않습니다.";
  }
  return null;
}
