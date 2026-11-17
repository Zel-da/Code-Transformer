"""부적합 보고 첨부(사진·동영상) 내려받기.

2026-11-12 화성 미팅: 소음·작동 상태 확인용 동영상을 사진과 함께(합산 10개) 첨부.

UNIERP 첨부 대화상자는 아직 캘리브레이션되지 않아 RPA 가 ERP 에 직접 첨부하지는 않는다.
대신 ERP 입력이 끝난 보고마다 첨부 파일을 PC 의 폴더에 내려받아 두고,
운영자가 ERP 화면에서 해당 폴더의 파일을 첨부한다.

- 저장 위치: settings.attachments.download_dir (기본: <프로젝트>/attachments/<NCR 번호 또는 id>/)
- 동영상 한도: settings.attachments.max_video_mb (기본 100MB) — ERP 첨부 기준이 정해지면 조정
- 허용 동영상 형식: mp4 / mov / webm. 그 외 형식·한도 초과는 내려받지 않고 사유를 로그에 남긴다.
- 사진 한도: settings.attachments.max_image_mb (기본 20MB)
- 서버 주소: settings.attachments.base_url → settings.api.base_url → env NCR_API_BASE 순
- 보안: 설정된 NCR 서버의 저장소 경로(/api/storage/objects/...)만 내려받고 리다이렉트는 따르지 않는다.
  보고서에 임의 주소가 들어 있어도 운영자 PC 가 내부망·외부 주소로 요청하지 않게 하기 위함.

이 단계에서 나는 오류는 ERP 입력 결과에 영향을 주지 않는다 (로그만 남김).
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from urllib.parse import urlsplit

import requests

from src.data_source.report_model import NcrReport
from src.utils.file_utils import get_project_root
from src.utils.logger import get_logger

logger = get_logger(__name__)

DEFAULT_MAX_VIDEO_MB = 100
DEFAULT_MAX_IMAGE_MB = 20
# 저장소 객체 경로만 허용 (예전 모바일 앱은 /objects/... 로 저장)
_STORAGE_PATH_RE = re.compile(r"^(?:/api/storage)?/objects/[A-Za-z0-9/_-]+$")
ALLOWED_VIDEO_TYPES = {"video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm"}
_IMAGE_EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic"}
_CHUNK = 1024 * 256


@dataclass
class AttachmentResult:
    folder: Path | None = None
    saved: list[Path] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)

    def summary(self) -> str:
        if not self.saved and not self.skipped:
            return "첨부 없음"
        parts = [f"{len(self.saved)}개 저장"]
        if self.folder:
            parts.append(f"폴더: {self.folder}")
        if self.skipped:
            parts.append(f"건너뜀 {len(self.skipped)}개")
        return " · ".join(parts)


def _as_list(val: Any) -> list[str]:
    if not val:
        return []
    if isinstance(val, str):
        # DB 드라이버가 text[] 를 "{a,b}" 문자열로 줄 때 대비
        s = val.strip()
        if s.startswith("{") and s.endswith("}"):
            return [x.strip('"') for x in s[1:-1].split(",") if x]
        return [s]
    return [str(x) for x in val if x]


def collect_urls(report: NcrReport) -> tuple[list[str], list[str]]:
    """(사진 URL 목록, 동영상 URL 목록). 예전 단일 imageUrl 도 포함한다."""
    images = _as_list(report.get("imageUrls"))
    if not images:
        images = _as_list(report.get("imageUrl"))
    videos = _as_list(report.get("videoUrls"))
    return images, videos


def _base_url(settings: dict[str, Any]) -> str:
    att = settings.get("attachments", {}) or {}
    base = (
        att.get("base_url")
        or (settings.get("api", {}) or {}).get("base_url")
        or os.getenv("NCR_API_BASE", "")
    )
    return str(base).rstrip("/")


def _safe_url(url: str, base: str) -> str | None:
    """설정된 NCR 서버의 저장소 객체 URL 로 바꾼다. 허용 범위 밖이면 None."""
    url = (url or "").strip()
    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", url) or url.startswith("//"):
        # 절대 URL 은 NCR 서버와 같은 출처일 때만 경로 부분을 사용
        parts = urlsplit(url)
        b = urlsplit(base)
        if (parts.scheme, parts.netloc.lower()) != (b.scheme, b.netloc.lower()) or parts.query or parts.fragment:
            return None
        url = parts.path
    if not _STORAGE_PATH_RE.match(url) or ".." in url:
        return None
    path = url if url.startswith("/api/") else f"/api/storage{url}"
    return f"{base}{path}"


def _folder_for(report: NcrReport, settings: dict[str, Any]) -> Path:
    att = settings.get("attachments", {}) or {}
    root = Path(att.get("download_dir") or (get_project_root() / "attachments"))
    name = report.get_str("ncrNumber") or f"report-{report.id}"
    safe = re.sub(r'[\\/:*?"<>|]+', "_", name)
    return root / safe


def _download(
    session: requests.Session,
    url: str,
    dest_stem: Path,
    kind: str,
    max_bytes: int,
    timeout: float,
) -> tuple[Path | None, str | None]:
    """한 파일 내려받기. (저장 경로, 건너뛴 사유) 중 하나를 돌려준다."""
    label = "동영상" if kind == "video" else "사진"
    try:
        # 리다이렉트를 따르지 않는다 — 허용 경로 검사를 우회하지 못하게
        with session.get(url, stream=True, timeout=timeout, allow_redirects=False) as resp:
            if resp.status_code != 200:
                return None, f"서버 응답 {resp.status_code}"
            ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            try:
                length = int(resp.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if kind == "video":
                if ctype not in ALLOWED_VIDEO_TYPES:
                    return None, f"지원하지 않는 동영상 형식({ctype or '알 수 없음'})"
                ext = ALLOWED_VIDEO_TYPES[ctype]
            else:
                if not ctype.startswith("image/"):
                    return None, f"사진 형식이 아님({ctype or '알 수 없음'})"
                ext = _IMAGE_EXT.get(ctype, ".jpg")
            if length and length > max_bytes:
                return None, (
                    f"{label} 용량 {length / 1024 / 1024:.1f}MB > 한도 "
                    f"{max_bytes / 1024 / 1024:.0f}MB"
                )

            dest = dest_stem.with_suffix(ext)
            tmp = dest.with_suffix(ext + ".part")
            written = 0
            with open(tmp, "wb") as fh:
                for chunk in resp.iter_content(_CHUNK):
                    written += len(chunk)
                    if written > max_bytes:
                        fh.close()
                        tmp.unlink(missing_ok=True)
                        return None, f"{label} 용량이 한도 {max_bytes / 1024 / 1024:.0f}MB 초과"
                    fh.write(chunk)
            tmp.replace(dest)
            return dest, None
    except requests.RequestException as e:
        return None, f"다운로드 오류: {e}"
    except OSError as e:
        return None, f"파일 저장 오류: {e}"


def prepare_attachments(
    report: NcrReport,
    settings: dict[str, Any],
    log: Callable[[str], None] | None = None,
) -> AttachmentResult:
    """보고서 첨부를 로컬 폴더에 내려받는다. 예외를 밖으로 던지지 않는다."""
    emit = log or (lambda m: logger.info(m))
    result = AttachmentResult()
    att_cfg = settings.get("attachments", {}) or {}
    if att_cfg.get("enabled") is False:
        return result

    images, videos = collect_urls(report)
    if not images and not videos:
        return result

    base = _base_url(settings)
    if not base:
        msg = f"#{report.id} 첨부 {len(images) + len(videos)}개 건너뜀 — 서버 주소(api.base_url) 미설정"
        result.skipped.append(msg)
        emit(f"⚠ {msg}")
        return result

    def _mb(key: str, default: float) -> int:
        try:
            v = float(att_cfg.get(key) or default)
        except (TypeError, ValueError):
            v = default
        return int((v if v > 0 else default) * 1024 * 1024)

    max_video_bytes = _mb("max_video_mb", DEFAULT_MAX_VIDEO_MB)
    max_image_bytes = _mb("max_image_mb", DEFAULT_MAX_IMAGE_MB)
    timeout = float(att_cfg.get("timeout_seconds") or 120)

    folder = _folder_for(report, settings)
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        msg = f"#{report.id} 첨부 폴더 생성 실패: {e}"
        result.skipped.append(msg)
        emit(f"⚠ {msg}")
        return result
    result.folder = folder

    session = requests.Session()
    jobs = [("image", u, f"사진{i + 1:02d}") for i, u in enumerate(images)]
    jobs += [("video", u, f"동영상{i + 1:02d}") for i, u in enumerate(videos)]
    for kind, url, stem in jobs:
        target = _safe_url(url, base)
        if target is None:
            saved, reason = None, "NCR 서버 저장소 주소가 아님 (보안상 내려받지 않음)"
        else:
            saved, reason = _download(
                session, target, folder / stem, kind,
                max_video_bytes if kind == "video" else max_image_bytes, timeout,
            )
        if saved:
            result.saved.append(saved)
        else:
            label = "동영상" if kind == "video" else "사진"
            msg = f"#{report.id} {label} {stem} 건너뜀 — {reason}"
            result.skipped.append(msg)
            emit(f"⚠ {msg}")
            logger.warning(msg)

    emit(f"📎 #{report.id} 첨부 {result.summary()} — ERP 첨부 탭에 직접 올려주세요")
    return result
