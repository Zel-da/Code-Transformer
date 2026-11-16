"""JSON 설정 로드/저장 유틸리티 (OCR_EU에서 포팅)."""
import json
import os
from pathlib import Path
from typing import Any

from src.utils.logger import get_logger

logger = get_logger(__name__)


# 비밀값은 Git 으로 관리되는 settings.json 이 아니라 같은 폴더의
# settings.local.json(.gitignore 대상)에 저장한다. 읽을 때는 두 파일을 합친다.
LOCAL_OVERRIDE_NAME = "settings.local.json"
SECRET_KEYS: tuple[tuple[str, str], ...] = (
    ("erp", "login_pw"),
    ("db", "database_url"),
    ("api", "secret"),
)


def _deep_merge(base: dict, override: dict) -> dict:
    out = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def _is_main_settings(path: Path) -> bool:
    return path.name == "settings.json"


class ConfigLoader:
    """JSON 설정 파일을 로드하고 저장하는 클래스."""

    _cache: dict[str, Any] = {}

    @classmethod
    def load(cls, path: str | Path, use_cache: bool = True) -> dict[str, Any]:
        """JSON 설정 파일을 로드한다."""
        path = Path(path)
        key = str(path.resolve())

        if use_cache and key in cls._cache:
            return cls._cache[key]

        if not path.exists():
            logger.error(f"설정 파일을 찾을 수 없습니다: {path}")
            raise FileNotFoundError(f"설정 파일을 찾을 수 없습니다: {path}")

        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)

        if _is_main_settings(path):
            local_path = path.with_name(LOCAL_OVERRIDE_NAME)
            if local_path.exists():
                with open(local_path, "r", encoding="utf-8") as f:
                    data = _deep_merge(data, json.load(f))
                logger.debug(f"로컬 비밀 설정 병합됨: {local_path}")

        if use_cache:
            cls._cache[key] = data

        logger.debug(f"설정 파일 로드됨: {path}")
        return data

    @classmethod
    def save(cls, path: str | Path, data: dict[str, Any]) -> None:
        """설정을 JSON 파일로 원자적으로 저장한다.

        임시 파일에 쓰고 fsync 한 뒤 os.replace 로 원자 교체.
        저장 도중 크래시/전원차단 시에도 기존 JSON 은 손상되지 않는다.
        """
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)

        to_write = data
        if _is_main_settings(path):
            # 비밀값은 settings.local.json 으로 분리하고 settings.json 에서는 비운다.
            local_path = path.with_name(LOCAL_OVERRIDE_NAME)
            local: dict[str, Any] = {}
            if local_path.exists():
                with open(local_path, "r", encoding="utf-8") as f:
                    local = json.load(f)
            to_write = json.loads(json.dumps(data))
            for section, key in SECRET_KEYS:
                sec = to_write.get(section)
                if isinstance(sec, dict) and sec.get(key):
                    local.setdefault(section, {})[key] = sec[key]
                    sec[key] = ""
            cls._atomic_write(local_path, local)

        cls._atomic_write(path, to_write)

        key = str(path.resolve())
        cls._cache[key] = data
        logger.debug(f"설정 파일 저장됨(원자적): {path}")

    @staticmethod
    def _atomic_write(path: Path, data: dict[str, Any]) -> None:
        tmp = path.with_suffix(path.suffix + ".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=4, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)

    @classmethod
    def clear_cache(cls) -> None:
        """캐시를 초기화한다."""
        cls._cache.clear()

    @classmethod
    def get_nested(cls, data: dict, *keys: str, default: Any = None) -> Any:
        """중첩된 딕셔너리에서 값을 가져온다."""
        current = data
        for key in keys:
            if isinstance(current, dict):
                current = current.get(key, default)
            else:
                return default
        return current
