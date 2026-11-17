import { useState } from "react";
import { ChevronLeft, ChevronRight, Video, X, ZoomIn } from "lucide-react";
import { attachmentSrc } from "@/lib/attachments";

type ReportAttachments = {
  imageUrl?: string | null;
  imageUrls?: string[] | null;
  videoUrls?: string[] | null;
};

export function getReportPhotos(report: ReportAttachments): string[] {
  if (report.imageUrls && report.imageUrls.length > 0) return report.imageUrls;
  return report.imageUrl ? [report.imageUrl] : [];
}

export function getReportVideos(report: ReportAttachments): string[] {
  return report.videoUrls ?? [];
}

/**
 * 보고서 첨부 사진·동영상 표시.
 * 사진은 눌러서 크게 보고, 동영상은 썸네일(첫 프레임)에서 바로 재생한다.
 */
export function AttachmentGallery({
  report,
  compact = false,
}: {
  report: ReportAttachments;
  compact?: boolean;
}) {
  const photos = getReportPhotos(report);
  const videos = getReportVideos(report);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  if (photos.length === 0 && videos.length === 0) return null;

  const gridCls = compact ? "grid-cols-2" : photos.length + videos.length === 1 ? "grid-cols-1" : "grid-cols-2";

  return (
    <div className="space-y-3">
      {videos.length > 0 && (
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8B95A1] mb-2">
            <Video className="h-3.5 w-3.5" /> 동영상 {videos.length}개
          </p>
          <div className={`grid gap-2 ${videos.length === 1 && !compact ? "grid-cols-1" : "grid-cols-2"}`}>
            {videos.map((url, i) => (
              <video
                key={url}
                // #t=0.1 → 첫 프레임을 썸네일로 표시 (서버 썸네일 생성 없이)
                src={`${attachmentSrc(url)}#t=0.1`}
                controls
                playsInline
                preload="metadata"
                aria-label={`첨부 동영상 ${i + 1}`}
                className="w-full max-h-64 rounded-xl border border-[#E5E8EB] bg-black"
                data-testid={`attachment-video-${i}`}
              />
            ))}
          </div>
        </div>
      )}

      {photos.length > 0 && (
        <div>
          {videos.length > 0 && (
            <p className="text-[11px] font-semibold text-[#8B95A1] mb-2">사진 {photos.length}장</p>
          )}
          <div className={`grid gap-2 ${gridCls}`}>
            {photos.map((url, i) => (
              <button
                key={url + i}
                type="button"
                onClick={() => setLightboxIdx(i)}
                className="relative overflow-hidden rounded-xl border border-[#E5E8EB] group"
              >
                <img
                  src={attachmentSrc(url)}
                  alt={`첨부 사진 ${i + 1}`}
                  className="w-full object-cover max-h-52 group-hover:opacity-90 transition-opacity"
                />
                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/20">
                  <ZoomIn className="h-8 w-8 text-white drop-shadow-lg" />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
          onClick={() => setLightboxIdx(null)}
        >
          <button
            type="button"
            className="absolute top-4 right-4 p-2 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors"
            onClick={() => setLightboxIdx(null)}
            aria-label="닫기"
          >
            <X className="h-6 w-6" />
          </button>
          {photos.length > 1 && (
            <>
              <button
                type="button"
                className="absolute left-4 p-2 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors"
                onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => ((i ?? 0) - 1 + photos.length) % photos.length); }}
                aria-label="이전 사진"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
              <button
                type="button"
                className="absolute right-16 p-2 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors"
                onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => ((i ?? 0) + 1) % photos.length); }}
                aria-label="다음 사진"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
              <div className="absolute bottom-4 text-white text-sm font-medium bg-black/40 px-3 py-1 rounded-full">
                {lightboxIdx + 1} / {photos.length}
              </div>
            </>
          )}
          <img
            src={attachmentSrc(photos[lightboxIdx]!)}
            alt={`첨부 사진 ${lightboxIdx + 1}`}
            className="max-w-[90vw] max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
