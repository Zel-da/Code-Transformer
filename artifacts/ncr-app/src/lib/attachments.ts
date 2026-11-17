// 사진·동영상 첨부 공용 유틸 (등록 화면·조회 화면 공용).

export const DEFAULT_UPLOAD_LIMITS = {
  maxAttachments: 10,
  maxVideoBytes: 100 * 1024 * 1024,
  maxImageBytes: 20 * 1024 * 1024,
  allowedVideoTypes: ["video/mp4", "video/quicktime", "video/webm"],
};

export type UploadLimitsLike = typeof DEFAULT_UPLOAD_LIMITS;

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/");
}

/**
 * 브라우저가 type 을 비워 주는 경우(일부 안드로이드의 .mov 등)를 확장자로 보정한다.
 */
export function resolveVideoType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "mov") return "video/quicktime";
  if (ext === "webm") return "video/webm";
  return "video/mp4";
}

/** 동영상 파일이 한도에 맞는지 검사. 문제가 있으면 안내 문구를 반환한다. */
export function checkVideo(file: File, limits: UploadLimitsLike): string | null {
  const type = resolveVideoType(file);
  if (!limits.allowedVideoTypes.includes(type)) {
    return `${file.name}: 지원하지 않는 형식입니다 (MP4, MOV, WEBM만 가능).`;
  }
  if (file.size > limits.maxVideoBytes) {
    return `${file.name}: ${formatBytes(file.size)} — 1개당 최대 ${formatBytes(limits.maxVideoBytes)}까지 올릴 수 있습니다. 짧게 다시 촬영해 주세요.`;
  }
  return null;
}

/**
 * 서명 URL 로 PUT 업로드하면서 진행률(올린 바이트)을 알려준다.
 * fetch 는 업로드 진행률을 주지 않아 XMLHttpRequest 를 쓴다.
 */
export function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress: (loadedBytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(body.size);
        resolve();
      } else {
        reject(new Error(`업로드 실패 (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("네트워크 오류로 업로드에 실패했습니다."));
    xhr.send(body);
  });
}

/** 저장된 첨부 경로를 브라우저에서 열 수 있는 URL 로 바꾼다. */
export function attachmentSrc(url: string): string {
  if (/^https?:\/\//.test(url)) return url;
  const path = url.startsWith("/api") ? url : `/api/storage${url.startsWith("/") ? "" : "/"}${url}`;
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return `${base}${path}`;
}
