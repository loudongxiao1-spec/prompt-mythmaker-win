# -*- coding: utf-8 -*-
"""
（土豆姐版）提示词翻译器 v3.0 · 本地核心服务后端（安全加固 + 抗漂移自适应语音 + 仅中英硬过滤）
特性：
1. 本地高精度实时语音识别（Faster-Whisper Small + SenseVoiceSmall 双引擎，采集与推理线程解耦 + 有界队列）
2. 抗漂移低百分位自适应底噪滞回门限 + 0.4s 预缓冲 + 纯噪防死循环重校准 + 会话隔离防尾句串入
3. 严控仅中文与英文（锁定 language="zh" + 白名单字符过滤 + 粤语专用字净化 + 静音幻觉拦截）
4. Windows DPAPI 本地加密保存 API Key + 原子落盘（tmp + os.replace）+ 接口脱敏 + Host/Origin/SSRF 安全防护
"""

import base64
import collections
import ctypes
import gc
import importlib.util
import json
import os
import queue
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import winreg
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from glossary_engine import GlossaryManager
from habit_engine import HabitManager
from net_transport import RETRYABLE_NET_ERRORS, get_network_summary, open_with_smart_routes, safe_http_json
from snippets_engine import SnippetsManager
from updater import APP_VERSION, UpdateManager


def _resolve_data_dir() -> Path:
    """跨机 Win10/11 数据目录解析：支持 --data-dir、安装版隔离至 %LOCALAPPDATA%\\PromptMythmaker\\data、开发目录兼容便携模式"""
    for i, arg in enumerate(sys.argv):
        if arg == "--data-dir" and i + 1 < len(sys.argv) and sys.argv[i + 1].strip():
            p = Path(sys.argv[i + 1].strip())
            p.mkdir(parents=True, exist_ok=True)
            return p
    local_app = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    installed_mode = (ROOT_DIR / "installed.flag").exists()
    if installed_mode:
        p = Path(local_app) / "PromptMythmaker" / "data"
        p.mkdir(parents=True, exist_ok=True)
        return p
    portable = ROOT_DIR / "data"
    try:
        portable.mkdir(parents=True, exist_ok=True)
        probe = portable / f".wtest.{os.getpid()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return portable
    except Exception:
        p = Path(local_app) / "PromptMythmaker" / "data"
        p.mkdir(parents=True, exist_ok=True)
        return p


DATA_DIR = _resolve_data_dir()
MODELS_DIR = ROOT_DIR / "runtime" / "models"
SETTINGS_FILE = DATA_DIR / "settings.json"
HISTORY_FILE = DATA_DIR / "history.json"
GLOSSARY_FILE = DATA_DIR / "glossary.json"
SNIPPETS_FILE = DATA_DIR / "snippets.json"
HABIT_STATS_FILE = DATA_DIR / "habit_stats.json"
MODEL_GUIDE_FILE = ROOT_DIR / "knowledge" / "model_guide.json"
REMOTE_PACKS_BASE = "https://raw.githubusercontent.com/loudongxiao1-spec/prompt-mythmaker-win/main/packs"
ASR_LOG_FILE = DATA_DIR / "asr.log"
RUN_REG_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_REG_NAME = "PromptMythmakerWin"
MAX_JSON_BODY_BYTES = 2 * 1024 * 1024  # 2MB 请求体上限

DATA_DIR.mkdir(parents=True, exist_ok=True)

settings_lock = threading.RLock()
history_lock = threading.RLock()
log_lock = threading.Lock()
server_ref = {"server": None, "port": 18765}


# -------------------- 原子写入 & 线程安全日志 --------------------
def atomic_write_text(path: Path, text: str):
    tmp = path.with_name(f"{path.name}.tmp.{os.getpid()}.{threading.get_ident()}")
    try:
        with tmp.open("w", encoding="utf-8") as fp:
            fp.write(text)
            fp.flush()
            try:
                os.fsync(fp.fileno())
            except Exception:
                pass
        for retry in range(3):
            try:
                os.replace(str(tmp), str(path))
                return
            except PermissionError:
                if retry == 2:
                    raise
                time.sleep(0.05)
    finally:
        if tmp.exists():
            try:
                tmp.unlink(missing_ok=True)
            except Exception:
                pass


def _backup_corrupt_file(path: Path):
    try:
        if path.is_file():
            bak = path.with_name(f"{path.name}.corrupt.{int(time.time())}.bak")
            bak.write_bytes(path.read_bytes())
            append_asr_log(f"Backed up corrupt file {path.name} -> {bak.name}")
    except Exception:
        pass


glossary_manager = GlossaryManager(GLOSSARY_FILE, atomic_write_text)
snippets_manager = SnippetsManager(SNIPPETS_FILE, atomic_write_text, corrupt_backup=_backup_corrupt_file)
update_manager = UpdateManager(ROOT_DIR, DATA_DIR, APP_VERSION)


def load_model_guide() -> dict:
    """读取单一事实源科普文档 knowledge/model_guide.json（支持热更新缓存覆盖）"""
    cached = DATA_DIR / "model_guide.cache.json"
    for fp in (cached, MODEL_GUIDE_FILE):
        if fp.is_file():
            try:
                obj = json.loads(fp.read_text(encoding="utf-8-sig"))
                if isinstance(obj, dict) and isinstance(obj.get("providers"), list):
                    return obj
            except Exception:
                pass
    return {"schemaVersion": 1, "lastUpdated": "2026-12-31", "providers": []}


_PACK_ALLOWED_HOSTS = frozenset({"raw.githubusercontent.com", "api.github.com", "loudongxiao1-spec.github.io"})
_SAFE_PACK_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _validate_pack_url(url: str) -> str:
    parsed = urllib.parse.urlparse((url or "").strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme.lower() != "https" or host not in _PACK_ALLOWED_HOSTS:
        raise ValueError(f"远端词库包不在官方 HTTPS 白名单内：{host}")
    if parsed.username or parsed.password:
        raise ValueError("远端词库包 URL 非法。")
    return url


def _fetch_verified_remote_pack_bytes(url: str, expected_sha256: str = "", max_bytes: int = 512 * 1024, require_sha256: bool = False) -> bytes:
    _validate_pack_url(url)
    exp = str(expected_sha256 or "").strip()
    if require_sha256 and not re.fullmatch(r"[A-Fa-f0-9]{64}", exp):
        raise ValueError("远端词库包缺少有效的 SHA-256 校验值。")
    req = urllib.request.Request(url, headers={"User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"})
    resp, _route = open_with_smart_routes(req, timeout_sec=5.0, app_version=APP_VERSION, url_validator=_validate_pack_url)
    with resp:
        raw = resp.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError("远端词库包体积超过 512KB 安全上限。")
    if exp:
        import hashlib, hmac
        actual = hashlib.sha256(raw).hexdigest().upper()
        if not hmac.compare_digest(actual, exp.upper()):
            raise ValueError("远端词库包 SHA-256 完整性校验失败。")
    return raw


def check_remote_packs() -> dict:
    try:
        raw = _fetch_verified_remote_pack_bytes(f"{REMOTE_PACKS_BASE}/manifest.json", max_bytes=128 * 1024)
        manifest = json.loads(raw.decode("utf-8-sig"))
        if not isinstance(manifest, dict):
            raise ValueError("manifest 格式无效")
        gl_local_ver = str(glossary_manager.snapshot().get("remoteBaseVersion") or "")
        sn_local_ver = str(snippets_manager.snapshot().get("remoteBaseVersion") or "")
        remote_ver = str(manifest.get("version") or "")
        return {
            "ok": True,
            "remoteVersion": remote_ver,
            "localGlossaryVersion": gl_local_ver,
            "localSnippetsVersion": sn_local_ver,
            "hasUpdate": bool(remote_ver and (remote_ver != gl_local_ver or remote_ver != sn_local_ver)),
            "manifest": manifest,
        }
    except Exception as e:
        return {"ok": False, "message": f"检查线上词库失败（已保留本地可用状态）：{e}"}


def sync_remote_packs() -> dict:
    chk = check_remote_packs()
    if not chk.get("ok"):
        return chk
    manifest = chk.get("manifest") or {}
    rver = str(manifest.get("version") or "")
    files = manifest.get("files") or {}
    summary = {"ok": True, "remoteVersion": rver}
    try:
        def _safe_rel_pack_path(finfo: dict, default_name: str) -> str:
            rel = str(finfo.get("path") or default_name).strip()
            if not _SAFE_PACK_FILENAME_RE.fullmatch(rel) or ".." in rel:
                raise ValueError(f"远端词库包文件名非法：{rel}")
            return rel

        if "glossary" in files and isinstance(files["glossary"], dict):
            finfo = files["glossary"]
            raw = _fetch_verified_remote_pack_bytes(
                f"{REMOTE_PACKS_BASE}/{_safe_rel_pack_path(finfo, 'glossary-pack.json')}",
                expected_sha256=str(finfo.get("sha256") or ""),
                require_sha256=True,
            )
            obj = json.loads(raw.decode("utf-8-sig"))
            entries = obj.get("entries") if isinstance(obj, dict) else (obj if isinstance(obj, list) else [])
            summary["glossary"] = glossary_manager.merge_remote_pack(entries, remote_version=rver)
        if "snippets" in files and isinstance(files["snippets"], dict):
            finfo = files["snippets"]
            raw = _fetch_verified_remote_pack_bytes(
                f"{REMOTE_PACKS_BASE}/{_safe_rel_pack_path(finfo, 'snippets-pack.json')}",
                expected_sha256=str(finfo.get("sha256") or ""),
                require_sha256=True,
            )
            obj = json.loads(raw.decode("utf-8-sig"))
            entries = obj.get("entries") if isinstance(obj, dict) else (obj if isinstance(obj, list) else [])
            summary["snippets"] = snippets_manager.merge_remote_pack(entries, remote_version=rver)
        if "model_guide" in files and isinstance(files["model_guide"], dict):
            finfo = files["model_guide"]
            raw = _fetch_verified_remote_pack_bytes(
                f"{REMOTE_PACKS_BASE}/{_safe_rel_pack_path(finfo, 'model_guide.json')}",
                expected_sha256=str(finfo.get("sha256") or ""),
                require_sha256=True,
            )
            obj = json.loads(raw.decode("utf-8-sig"))
            if isinstance(obj, dict) and isinstance(obj.get("providers"), list):
                atomic_write_text(DATA_DIR / "model_guide.cache.json", json.dumps(obj, ensure_ascii=False, indent=2))
                summary["modelGuideUpdated"] = True
        gl_s = summary.get("glossary") or {}
        sn_s = summary.get("snippets") or {}
        summary["message"] = (
            f"线上同步完成（{rver}）：词库新增 {gl_s.get('added', 0)} / 更新 {gl_s.get('updated', 0)} / 保留个人记忆 {gl_s.get('keptUser', 0)} 条；"
            f"常用库新增 {sn_s.get('added', 0)} / 保留个人习惯 {sn_s.get('keptUser', 0)} 条。"
        )
        return summary
    except Exception as e:
        return {"ok": False, "message": f"线上词库同步中止（本地数据未受影响）：{e}"}


def append_asr_log(msg: str):
    with log_lock:
        try:
            line = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n"
            existing = ""
            if ASR_LOG_FILE.exists():
                raw = ASR_LOG_FILE.read_text(encoding="utf-8", errors="ignore")
                lines = raw.splitlines(keepends=True)
                existing = "".join(lines[-240:]) if len(lines) > 300 else raw
            atomic_write_text(ASR_LOG_FILE, existing + line)
        except Exception:
            pass


# -------------------- Windows DPAPI 本地加密保护 API Key --------------------
class _DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_byte))]


_crypt32 = None
_kernel32 = None
try:
    _crypt32 = ctypes.windll.crypt32
    _kernel32 = ctypes.windll.kernel32
    _crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB), ctypes.c_wchar_p, ctypes.c_void_p,
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(_DATA_BLOB)
    ]
    _crypt32.CryptProtectData.restype = ctypes.c_int
    _crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB), ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(_DATA_BLOB)
    ]
    _crypt32.CryptUnprotectData.restype = ctypes.c_int
    _kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    _kernel32.LocalFree.restype = ctypes.c_void_p
except Exception:
    _crypt32 = None
    _kernel32 = None

_unreadable_dpapi_blobs = {}


def _dpapi_protect(plain: str) -> str:
    if not plain:
        return ""
    if plain.startswith("dpapi:"):
        return plain
    if _crypt32 is None or _kernel32 is None:
        return plain
    try:
        raw = plain.encode("utf-8")
        buf = (ctypes.c_byte * len(raw)).from_buffer_copy(raw)
        in_blob = _DATA_BLOB(len(raw), buf)
        out_blob = _DATA_BLOB()
        ok = _crypt32.CryptProtectData(
            ctypes.byref(in_blob), "PromptMythmakerKey", None, None, None, 0x01, ctypes.byref(out_blob)
        )
        if not ok:
            append_asr_log("DPAPI CryptProtectData failed")
            return plain
        try:
            enc = ctypes.string_at(out_blob.pbData, out_blob.cbData)
            return "dpapi:" + base64.b64encode(enc).decode("ascii")
        finally:
            _kernel32.LocalFree(out_blob.pbData)
    except Exception as e:
        append_asr_log(f"DPAPI protect error: {e}")
        return plain


def _dpapi_unprotect(stored: str, field_name: str = "") -> str:
    if not stored:
        return ""
    if not stored.startswith("dpapi:"):
        return stored
    if stored == "dpapi:" or _crypt32 is None or _kernel32 is None:
        return ""
    try:
        raw = base64.b64decode(stored[6:].encode("ascii"))
        if not raw:
            return ""
        buf = (ctypes.c_byte * len(raw)).from_buffer_copy(raw)
        in_blob = _DATA_BLOB(len(raw), buf)
        out_blob = _DATA_BLOB()
        ok = _crypt32.CryptUnprotectData(
            ctypes.byref(in_blob), None, None, None, None, 0x01, ctypes.byref(out_blob)
        )
        if not ok:
            if field_name:
                _unreadable_dpapi_blobs[field_name] = stored
            return ""
        try:
            if field_name:
                _unreadable_dpapi_blobs.pop(field_name, None)
            return ctypes.string_at(out_blob.pbData, out_blob.cbData).decode("utf-8", errors="ignore")
        finally:
            _kernel32.LocalFree(out_blob.pbData)
    except Exception:
        if field_name:
            _unreadable_dpapi_blobs[field_name] = stored
        return ""


def mask_api_key(key: str) -> str:
    k = (key or "").strip()
    if not k:
        return ""
    if len(k) <= 8:
        return "•" * max(4, len(k))
    return f"{k[:3]}••••••••{k[-4:]}"


def is_masked_placeholder(val: str) -> bool:
    s = str(val or "").strip()
    if not s:
        return False
    return ("••••" in s) or bool(re.fullmatch(r"•+", s))


# -------------------- 预设模型与默认配置（基于可核对官方文档整理） --------------------
PRESET_MODELS = {
    "deepseek": [
        {"id": "deepseek-flash", "label": "DeepSeek-V4.1-Flash (deepseek-flash · 极速推荐)"},
        {"id": "deepseek-v4-pro", "label": "DeepSeek-V4-Pro (deepseek-v4-pro · 深度推理)"},
        {"id": "deepseek-v4-flash", "label": "DeepSeek-V4-Flash (deepseek-v4-flash · 兼容路由)"},
        {"id": "deepseek-chat", "label": "DeepSeek Chat (deepseek-chat · 兼容旧中转)"},
        {"id": "deepseek-reasoner", "label": "DeepSeek Reasoner (deepseek-reasoner · 兼容推理)"}
    ],
    "openai": [
        {"id": "gpt-6-luna", "label": "GPT-6 Luna (gpt-6-luna · 极速性价比推荐)"},
        {"id": "gpt-6-sol", "label": "GPT-6 Sol (gpt-6-sol · 均衡主力)"},
        {"id": "gpt-6.3-astra", "label": "GPT-6.3 Astra (gpt-6.3-astra · 旗舰推理/编码)"},
        {"id": "gpt-5.6-luna", "label": "GPT-5.6 Luna (gpt-5.6-luna · 轻量稳定)"},
        {"id": "gpt-5.6-sol", "label": "GPT-5.6 Sol (gpt-5.6-sol · 稳定兼容)"},
        {"id": "gpt-4.1-mini", "label": "GPT-4.1 Mini (gpt-4.1-mini · 兼容旧中转)"},
        {"id": "gpt-4.1", "label": "GPT-4.1 (gpt-4.1 · 兼容旧中转)"},
        {"id": "gpt-4o-mini", "label": "GPT-4o Mini (gpt-4o-mini · 兼容旧中转)"}
    ],
    "gemini": [
        {"id": "gemini-3.5-flash-lite", "label": "Gemini 3.5 Flash Lite (gemini-3.5-flash-lite · 极速推荐/免费可用)"},
        {"id": "gemini-3.1-flash-lite", "label": "Gemini 3.1 Flash Lite (gemini-3.1-flash-lite · 1.5s 超快稳定)"},
        {"id": "gemini-flash-lite-latest", "label": "Gemini Flash-Lite 最新版 (gemini-flash-lite-latest · 动态极速)"},
        {"id": "gemini-3-flash-preview", "label": "Gemini 3 Flash Preview (gemini-3-flash-preview · 深度平衡)"},
        {"id": "gemini-3.7-flash", "label": "Gemini 3.7 Flash (gemini-3.7-flash · 进阶推理)"}
    ],
    "claude": [
        {"id": "claude-sonnet-5-6", "label": "Claude Sonnet 5.6 (claude-sonnet-5-6 · 平衡主力)"},
        {"id": "claude-opus-5-6", "label": "Claude Opus 5.6 (claude-opus-5-6 · 旗舰深度)"},
        {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5 (claude-haiku-5-5 · 极速轻量)"}
    ],
    "qwen": [
        {"id": "qwen-plus", "label": "通义千问 Plus (qwen-plus · 均衡推荐)"},
        {"id": "qwen-max", "label": "通义千问 Max (qwen-max · 旗舰)"},
        {"id": "qwen-flash", "label": "通义千问 Flash (qwen-flash · 极速)"},
        {"id": "qwen-coder-plus", "label": "通义千问 Coder Plus (qwen-coder-plus · 代码)"}
    ],
    "kimi": [
        {"id": "k3.2-flash", "label": "Kimi K3.2 Flash (k3.2-flash · 极速推荐)"},
        {"id": "kimi-k3", "label": "Kimi K3 (kimi-k3 · 主力旗舰)"},
        {"id": "k3.1-pro", "label": "Kimi K3.1 Pro (k3.1-pro · 深度推理)"},
        {"id": "kimi-k2.6", "label": "Kimi K2.6 (kimi-k2.6 · 稳定兼容)"}
    ],
    "glm": [
        {"id": "glm-5.3-flash", "label": "智谱 GLM-5.3 Flash (glm-5.3-flash · 极速推荐)"},
        {"id": "glm-5.3", "label": "智谱 GLM-5.3 (glm-5.3 · 主力强推理)"},
        {"id": "glm-4.5", "label": "智谱 GLM-4.5 (glm-4.5 · 稳定兼容)"},
        {"id": "glm-4-flash", "label": "智谱 GLM-4 Flash (glm-4-flash · 免费轻量)"}
    ],
    "custom": []
}

PROVIDER_SPEC = {
    "deepseek": ("deepseekApiKey", "deepseekBaseUrl", "deepseekModel", "https://api.deepseek.com", "deepseek-flash", "DeepSeek 官方"),
    "openai":   ("openaiApiKey",   "openaiBaseUrl",   "openaiModel",   "https://api.openai.com/v1", "gpt-6-luna", "OpenAI / Codex"),
    "gemini":   ("geminiApiKey",   "geminiBaseUrl",   "geminiModel",   "https://generativelanguage.googleapis.com", "gemini-3.5-flash-lite", "Google Gemini"),
    "claude":   ("claudeApiKey",   "claudeBaseUrl",   "claudeModel",   "https://api.anthropic.com", "claude-sonnet-5-6", "Anthropic Claude"),
    "qwen":     ("qwenApiKey",     "qwenBaseUrl",     "qwenModel",     "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus", "阿里云百炼 (Qwen)"),
    "kimi":     ("kimiApiKey",     "kimiBaseUrl",     "kimiModel",     "https://api.moonshot.cn/v1", "k3.2-flash", "月之暗面 (Kimi)"),
    "glm":      ("glmApiKey",      "glmBaseUrl",      "glmModel",      "https://open.bigmodel.cn/api/paas/v4", "glm-5.3-flash", "智谱 BigModel (GLM)"),
    "custom":   ("customApiKey",   "customBaseUrl",   "customModel",   "https://api.openai.com/v1", "", "自定义接口")
}

DEFAULT_SETTINGS = {
    "provider": "deepseek",
    "rewriteMode": "auto",
    "deepseekApiKey": "", "deepseekBaseUrl": "https://api.deepseek.com", "deepseekModel": "deepseek-flash", "deepseekThinking": False,
    "openaiApiKey": "",   "openaiBaseUrl": "https://api.openai.com/v1",  "openaiModel": "gpt-6-luna",
    "geminiApiKey": "",   "geminiBaseUrl": "https://generativelanguage.googleapis.com", "geminiModel": "gemini-3.5-flash-lite",
    "claudeApiKey": "",   "claudeBaseUrl": "https://api.anthropic.com",  "claudeModel": "claude-sonnet-5-6",
    "qwenApiKey": "",     "qwenBaseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwenModel": "qwen-plus",
    "kimiApiKey": "",     "kimiBaseUrl": "https://api.moonshot.cn/v1",   "kimiModel": "k3.2-flash",
    "glmApiKey": "",      "glmBaseUrl": "https://open.bigmodel.cn/api/paas/v4", "glmModel": "glm-5.3-flash",
    "customApiKey": "",   "customBaseUrl": "https://api.openai.com/v1",  "customModel": "", "customModelsCache": [],
    "apiKey": "",
    "apiBaseUrl": "https://api.deepseek.com",
    "model": "deepseek-flash",
    # 外观与形象设置（皮肤 / 角色形象 / 宽度 / 字号 / 字体 / 原话展示模式）
    "skin": "midnight",
    "avatar": "potato",
    "windowWidthPreset": "standard",
    "fontSizePreset": "standard",
    "fontFamilyPreset": "apple",
    "originDisplayMode": "full",
    # 低内存省电模式（非高配电脑优化：按需懒加载 + 空闲 5 分钟自动释放语音模型）
    "lowMemoryMode": True,
    "asrEngine": "whisper",
    "micDeviceIndex": -1,
    "realtimeDanmaku": True,
    "autoTranslateAfterVoice": False,
    "autoCopy": True,
    "alwaysOnTop": True,
    "autoPetOnBlur": False,
    "gameMode": False,
    "reduceMotion": False,
    "hotkeyToggle": "Alt+Space",
    "hotkeyVoice": "Alt+V",
    "launchAtStartup": False,
    "windowX": -1,
    "windowY": -1,
    "miniBall": False,
    "quickSamples": [
        {"id": "perf", "label": "程序太卡提速", "sample": "现在这个程序有点卡，我想让它运行速度更快一点"},
        {"id": "crash", "label": "修复闪退防复发", "sample": "检查一下这个闪退问题并优化"},
        {"id": "ppt", "label": "做汇报 PPT", "sample": "帮我做个汇报 PPT"},
        {"id": "ui", "label": "界面太挤优化", "sample": "这个页面的字也太多了，我就想让人一眼看到价格，购买按钮先别动。"}
    ]
}

KEY_FIELDS = ("deepseekApiKey", "openaiApiKey", "geminiApiKey", "claudeApiKey", "qwenApiKey", "kimiApiKey", "glmApiKey", "customApiKey", "apiKey")
URL_FIELDS = ("deepseekBaseUrl", "openaiBaseUrl", "geminiBaseUrl", "claudeBaseUrl", "qwenBaseUrl", "kimiBaseUrl", "glmBaseUrl", "customBaseUrl", "apiBaseUrl")


def validate_base_url(url: str) -> str:
    u = (url or "").strip().rstrip("/")
    if not u:
        return ""
    parsed = urllib.parse.urlparse(u)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if scheme == "https" and host:
        return u
    if scheme == "http" and host in ("127.0.0.1", "localhost"):
        return u
    raise ValueError("接口地址仅允许 https:// 协议（或本机 http://127.0.0.1 / localhost）。")


def _same_origin(url_a: str, url_b: str) -> bool:
    try:
        pa = urllib.parse.urlparse((url_a or "").strip())
        pb = urllib.parse.urlparse((url_b or "").strip())
        sa, sb = pa.scheme.lower(), pb.scheme.lower()
        pa_port = pa.port or (443 if sa == "https" else (80 if sa == "http" else None))
        pb_port = pb.port or (443 if sb == "https" else (80 if sb == "http" else None))
        return (sa, (pa.hostname or "").lower(), pa_port) == (sb, (pb.hostname or "").lower(), pb_port)
    except Exception:
        return False


def load_settings(include_secrets: bool = True):
    with settings_lock:
        data = dict(DEFAULT_SETTINGS)
        has_file = SETTINGS_FILE.exists()
        if has_file:
            try:
                saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8-sig"))
                if isinstance(saved, dict):
                    for k, v in saved.items():
                        if k not in DEFAULT_SETTINGS:
                            continue
                        default_v = DEFAULT_SETTINGS[k]
                        if isinstance(default_v, bool):
                            data[k] = v if isinstance(v, bool) else (str(v).strip().lower() in ("1", "true", "yes"))
                        elif isinstance(default_v, int):
                            try:
                                data[k] = int(v)
                            except (ValueError, TypeError):
                                pass
                        elif isinstance(default_v, str):
                            data[k] = str(v) if isinstance(v, str) else default_v
                        elif isinstance(default_v, list):
                            data[k] = v if isinstance(v, list) else default_v
                        else:
                            data[k] = v
                else:
                    _backup_corrupt_file(SETTINGS_FILE)
            except Exception:
                _backup_corrupt_file(SETTINGS_FILE)
        # 解密 DPAPI 保护的密钥（解密失败时在内存中保留原密文映射，绝不静默覆盖为空）
        for kf in KEY_FIELDS:
            data[kf] = _dpapi_unprotect(str(data.get(kf) or ""), field_name=kf).strip()
        if (data.get("provider") or "deepseek") == "deepseek" and data.get("apiKey") and not data.get("deepseekApiKey"):
            data["deepseekApiKey"] = data["apiKey"]
        # 老版本平滑迁移：官方域名下已下线/卡超时的旧默认模型自动升级到最新稳定默认模型
        gem_host = (urllib.parse.urlparse(str(data.get("geminiBaseUrl") or "")).hostname or "").lower()
        if "googleapis.com" in gem_host and str(data.get("geminiModel") or "").strip().lower() in (
            "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-flash-latest", "gemini-pro-latest"
        ):
            data["geminiModel"] = "gemini-3.5-flash-lite"
        oai_host = (urllib.parse.urlparse(str(data.get("openaiBaseUrl") or "")).hostname or "").lower()
        if oai_host == "api.openai.com" and str(data.get("openaiModel") or "").strip().lower() in ("gpt-5-mini", "gpt-5"):
            data["openaiModel"] = "gpt-6-luna"
        if not has_file:
            if not data.get("deepseekApiKey") and os.environ.get("DEEPSEEK_API_KEY"):
                data["deepseekApiKey"] = os.environ.get("DEEPSEEK_API_KEY", "").strip()
            if not data.get("geminiApiKey") and os.environ.get("GEMINI_API_KEY"):
                data["geminiApiKey"] = os.environ.get("GEMINI_API_KEY", "").strip()
        data["launchAtStartup"] = get_startup_enabled()
        if include_secrets:
            return data
        return redact_settings(data)


def redact_settings(data: dict) -> dict:
    safe = dict(data)
    safe["hasDeepSeekKey"] = bool(data.get("deepseekApiKey"))
    safe["hasOpenAIKey"] = bool(data.get("openaiApiKey"))
    safe["hasGeminiKey"] = bool(data.get("geminiApiKey"))
    safe["hasClaudeKey"] = bool(data.get("claudeApiKey"))
    safe["hasQwenKey"] = bool(data.get("qwenApiKey"))
    safe["hasKimiKey"] = bool(data.get("kimiApiKey"))
    safe["hasGlmKey"] = bool(data.get("glmApiKey"))
    safe["hasCustomKey"] = bool(data.get("customApiKey"))
    for kf in KEY_FIELDS:
        safe[kf] = mask_api_key(data.get(kf, ""))
    return safe


def save_settings(patch: dict):
    with settings_lock:
        current = load_settings(include_secrets=True)
        data = dict(current)
        explicit_key_touched = set()
        for k, v in (patch or {}).items():
            if k not in DEFAULT_SETTINGS:
                continue
            if k in KEY_FIELDS:
                if not isinstance(v, str):
                    continue
                sval = v.strip()
                if is_masked_placeholder(sval):
                    continue
                data[k] = sval
                explicit_key_touched.add(k)
                _unreadable_dpapi_blobs.pop(k, None)
            elif k in URL_FIELDS:
                if not isinstance(v, str):
                    continue
                sval = v.strip()
                data[k] = validate_base_url(sval) if sval else ""
            elif k == "skin":
                data[k] = v if v in ("midnight", "daylight", "amber", "graphite") else "midnight"
            elif k == "avatar":
                data[k] = v if v in ("potato", "cat", "shiba", "bot", "fox", "labubu_pink", "labubu_mint", "collie", "husky") else "potato"
            elif k == "windowWidthPreset":
                data[k] = v if v in ("compact", "standard", "wide") else "standard"
            elif k == "fontSizePreset":
                data[k] = v if v in ("compact", "standard", "large") else "standard"
            elif k == "fontFamilyPreset":
                data[k] = v if v in ("apple", "yahei", "mono") else "apple"
            elif k == "originDisplayMode":
                data[k] = v if v in ("full", "compact", "hidden") else "full"
            elif k == "customModelsCache":
                if isinstance(v, list):
                    data[k] = [{"id": str(x.get("id") or "")[:80], "label": str(x.get("label") or x.get("id") or "")[:100]}
                               for x in v[:120] if isinstance(x, dict) and str(x.get("id") or "").strip()]
            else:
                def_v = DEFAULT_SETTINGS[k]
                if isinstance(def_v, bool):
                    data[k] = v if isinstance(v, bool) else (str(v).strip().lower() in ("1", "true", "yes"))
                elif isinstance(def_v, int):
                    try:
                        data[k] = int(v)
                    except (ValueError, TypeError):
                        pass
                elif isinstance(def_v, str):
                    if isinstance(v, str):
                        data[k] = v
                elif isinstance(def_v, list):
                    if isinstance(v, list):
                        data[k] = v
                else:
                    data[k] = v

        # 跨域名密钥外泄保护（堵死先清空 URL 再改陌生域两步绕过）
        for _p, (key_k, url_k, _mk, def_u, _dm, _lbl) in PROVIDER_SPEC.items():
            if url_k in (patch or {}):
                old_u = (current.get(url_k) or def_u).strip()
                new_u = (data.get(url_k) or def_u).strip()
                if current.get(key_k):
                    if not (data.get(url_k) or "").strip() and key_k not in explicit_key_touched:
                        data[url_k] = def_u
                    if old_u and new_u and not _same_origin(new_u, old_u):
                        supplied_k = str((patch or {}).get(key_k) or "").strip() if isinstance((patch or {}).get(key_k), str) else ""
                        if not supplied_k or is_masked_placeholder(supplied_k):
                            raise ValueError("更改接口域名后，为防止已保存密钥外泄，请同时重新填写该域名对应的 API Key（或先清空原密钥）。")

        prov = (data.get("provider") or "deepseek").strip().lower()
        if prov not in PROVIDER_SPEC:
            prov = "deepseek"
            data["provider"] = prov
        key_k, url_k, mod_k, def_u, def_m, _lbl = PROVIDER_SPEC[prov]
        data["apiKey"] = data.get("deepseekApiKey", "") if prov == "deepseek" else ""
        data["apiBaseUrl"] = data.get(url_k) or def_u
        data["model"] = data.get(mod_k) or def_m

        if "launchAtStartup" in (patch or {}):
            set_startup_enabled(bool(data["launchAtStartup"]))

        disk_obj = dict(data)
        for kf in KEY_FIELDS:
            if not disk_obj.get(kf) and kf not in explicit_key_touched and kf in _unreadable_dpapi_blobs:
                disk_obj[kf] = _unreadable_dpapi_blobs[kf]
            else:
                disk_obj[kf] = _dpapi_protect(disk_obj.get(kf, ""))
        atomic_write_text(SETTINGS_FILE, json.dumps(disk_obj, ensure_ascii=False, indent=2))
        return redact_settings(data)


def get_active_credentials(s: dict):
    prov = (s.get("provider") or "deepseek").strip().lower()
    if prov not in PROVIDER_SPEC:
        prov = "deepseek"
    key_k, url_k, mod_k, def_u, def_m, _lbl = PROVIDER_SPEC[prov]
    key_val = (s.get(key_k) or (s.get("apiKey") if prov == "deepseek" else "") or "").strip()
    url_val = validate_base_url(s.get(url_k) or def_u)
    mod_val = (s.get(mod_k) or def_m).strip()
    return prov, key_val, url_val, mod_val


def merge_test_credentials(patch: dict):
    """安全合并测试/拉取模型时的临时覆盖参数：禁止用旧密钥请求陌生域名（防 SSRF 密钥外泄）"""
    saved = load_settings(include_secrets=True)
    merged = dict(saved)
    prov = (patch.get("provider") or saved.get("provider") or "deepseek").strip().lower()
    if prov not in PROVIDER_SPEC:
        prov = "deepseek"
    merged["provider"] = prov
    key_field, url_field, model_field, _du, _dm, _lbl = PROVIDER_SPEC[prov]

    user_supplied_new_key = False
    if key_field in (patch or {}):
        raw_k = str(patch.get(key_field) or "").strip()
        if raw_k and not is_masked_placeholder(raw_k):
            merged[key_field] = raw_k
            user_supplied_new_key = True
        elif raw_k == "":
            merged[key_field] = ""

    if url_field in (patch or {}):
        raw_u = str(patch.get(url_field) or "").strip()
        if raw_u:
            valid_u = validate_base_url(raw_u)
            old_u = (saved.get(url_field) or PROVIDER_SPEC[prov][3]).strip()
            if old_u and not _same_origin(valid_u, old_u) and not user_supplied_new_key and saved.get(key_field):
                raise ValueError("更改接口域名后，为防止密钥外泄，请重新填写或先保存新配置后再测试。")
            merged[url_field] = valid_u

    if model_field in (patch or {}) and patch.get(model_field):
        merged[model_field] = str(patch.get(model_field)).strip()

    return get_active_credentials(merged)


def get_startup_enabled():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_REG_PATH, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, RUN_REG_NAME)
            return bool(val)
    except Exception:
        return False


def set_startup_enabled(enabled: bool):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_REG_PATH, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                exe_path = ROOT_DIR / "PromptMythmaker.exe"
                vbs_path = ROOT_DIR / "启动土豆姐提示词翻译器.vbs"
                cmd = f'"{exe_path}"' if exe_path.exists() else f'wscript.exe "{vbs_path}"'
                winreg.SetValueEx(key, RUN_REG_NAME, 0, winreg.REG_SZ, cmd)
            else:
                try:
                    winreg.DeleteValue(key, RUN_REG_NAME)
                except FileNotFoundError:
                    pass
    except Exception:
        pass


# -------------------- 历史记录持久化（原子落盘 + 损坏保护） --------------------
def load_history():
    with history_lock:
        if not HISTORY_FILE.exists():
            return []
        try:
            items = json.loads(HISTORY_FILE.read_text(encoding="utf-8-sig"))
            if isinstance(items, list):
                return [x for x in items if isinstance(x, dict)]
            _backup_corrupt_file(HISTORY_FILE)
            return []
        except Exception:
            _backup_corrupt_file(HISTORY_FILE)
            return []


def save_history(items):
    with history_lock:
        trimmed = items[:1000]
        atomic_write_text(HISTORY_FILE, json.dumps(trimmed, ensure_ascii=False, indent=2))
        return trimmed


def add_history_entry(entry):
    with history_lock:
        items = load_history()
        record = {
            "id": entry.get("id") or uuid.uuid4().hex[:12],
            "timestamp": entry.get("timestamp") or time.strftime("%Y-%m-%d %H:%M:%S"),
            "ts": int(time.time() * 1000),
            "mode": entry.get("mode") or "offline",
            "model": entry.get("model") or "本机规则引擎",
            "source": entry.get("source") or "",
            "title": entry.get("title") or "",
            "coreBody": entry.get("coreBody") or entry.get("body") or "",
            "appliedSnippetIds": entry.get("appliedSnippetIds") or [],
            "body": entry.get("body") or "",
            "disposition": entry.get("disposition") or "rewritten",
            "referenceIDs": entry.get("referenceIDs") or [],
            "referenceApplications": entry.get("referenceApplications") or {},
            "starred": bool(entry.get("starred", False)),
            "needsTuning": bool(entry.get("needsTuning", False)),
            "note": entry.get("note") or ""
        }
        items.insert(0, record)
        save_history(items)
        if not entry.get("isRetranslate"):
            try:
                habit_manager.enqueue(
                    record["source"],
                    raw_text=record["source"],
                    source_kind="manual",
                    is_bulk_paste=bool(entry.get("isBulkPaste", False)),
                    session_id=str(entry.get("sessionId") or time.strftime("%Y%m%d%H%M")),
                )
            except Exception:
                pass
        return record


def update_history_entry(entry_id, patch):
    with history_lock:
        items = load_history()
        updated = None
        for item in items:
            if item.get("id") == entry_id:
                for field in ("starred", "needsTuning", "note", "body", "title"):
                    if field in patch:
                        item[field] = patch[field]
                updated = item
                break
        if updated is not None:
            save_history(items)
        return updated


def delete_history_entry(entry_id):
    with history_lock:
        items = load_history()
        next_items = [x for x in items if x.get("id") != entry_id]
        save_history(next_items)
        return len(items) != len(next_items)


def compute_analytics():
    """实时从真实历史库与配置计算可视化仪表盘统计数据（零假数据）"""
    items = load_history()
    total = len(items)
    starred = sum(1 for x in items if x.get("starred"))
    tuning = sum(1 for x in items if x.get("needsTuning"))
    noted = sum(1 for x in items if str(x.get("note") or "").strip())
    online_cnt = sum(1 for x in items if x.get("mode") == "online")
    offline_cnt = total - online_cnt

    # 近 7 天每日改写柱状图数据
    today_struct = time.localtime()
    today_epoch = time.mktime((today_struct.tm_year, today_struct.tm_mon, today_struct.tm_mday, 0, 0, 0, 0, 0, -1))
    day_keys = []
    day_counts = {}
    for offset in range(6, -1, -1):
        t_s = time.localtime(today_epoch - offset * 86400)
        key = time.strftime("%Y-%m-%d", t_s)
        lbl = time.strftime("%m/%d", t_s)
        day_keys.append((key, lbl))
        day_counts[key] = 0

    method_counts = {}
    src_chars_total = 0
    body_chars_total = 0
    model_counts = {}

    for it in items:
        ts_str = str(it.get("timestamp") or "")[:10]
        if ts_str in day_counts:
            day_counts[ts_str] += 1
        src_chars_total += len(str(it.get("source") or "").strip())
        body_chars_total += len(str(it.get("body") or "").strip())
        m = str(it.get("model") or it.get("mode") or "未知").split(" (")[0].strip()
        model_counts[m] = model_counts.get(m, 0) + 1
        for rid in (it.get("referenceIDs") or []):
            method_counts[rid] = method_counts.get(rid, 0) + 1

    avg_src = round(src_chars_total / total) if total else 0
    avg_body = round(body_chars_total / total) if total else 0
    gain_ratio = round(body_chars_total / max(1, src_chars_total), 2) if total and src_chars_total else 0.0

    top_methods = sorted(method_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    top_models = sorted(model_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:5]

    hist_bytes = HISTORY_FILE.stat().st_size if HISTORY_FILE.exists() else 0
    cfg_bytes = SETTINGS_FILE.stat().st_size if SETTINGS_FILE.exists() else 0
    log_tail = []
    with log_lock:
        if ASR_LOG_FILE.exists():
            try:
                log_tail = ASR_LOG_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()[-6:]
            except Exception:
                pass

    return {
        "total": total,
        "starred": starred,
        "tuning": tuning,
        "noted": noted,
        "onlineCount": online_cnt,
        "offlineCount": offline_cnt,
        "onlinePct": round(online_cnt * 100 / total) if total else 0,
        "reviewedPct": round(min(total, starred + noted) * 100 / total) if total else 0,
        "avgSourceChars": avg_src,
        "avgBodyChars": avg_body,
        "gainRatio": gain_ratio,
        "daily7": [{"date": k, "label": lbl, "count": day_counts[k]} for k, lbl in day_keys],
        "methods": [{"id": mid, "count": cnt} for mid, cnt in top_methods],
        "models": [{"name": mn, "count": cnt} for mn, cnt in top_models],
        "storageBytes": hist_bytes + cfg_bytes,
        "asrLogTail": log_tail
    }


def export_history_markdown():
    items = load_history()
    lines = [
        "# （土豆姐版）提示词翻译器 · 历史原话与译文对照记录",
        f"> 导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')} · 共 {len(items)} 条",
        ""
    ]
    for idx, it in enumerate(items, 1):
        tags = []
        if it.get("starred"):
            tags.append("⭐已收藏")
        if it.get("needsTuning"):
            tags.append("🔧待优化")
        refs = ", ".join(it.get("referenceIDs") or []) or "无"
        lines.append(f"## {idx}. [{it.get('timestamp', '')}] {it.get('title') or it.get('disposition')} {' '.join(tags)}")
        lines.append(f"- **引擎/模型**：{it.get('model', it.get('mode'))} ｜ **命中方法**：`{refs}`")
        lines.append("")
        lines.append("**我的原话：**")
        lines.append(f"> {str(it.get('source', '')).replace(chr(10), chr(10) + '> ')}")
        lines.append("")
        body_text = str(it.get("body", ""))
        fence = "~~~~" if "```" in body_text else "```"
        lines.append("**翻译结果：**")
        lines.append(f"{fence}text")
        lines.append(body_text)
        lines.append(fence)
        if it.get("note"):
            lines.append(f"- **优化批注**：{it.get('note')}")
        lines.append("")
    return "\n".join(lines)


# -------------------- 土豆姐精炼高密度 Skill System Prompt（零重复，立减 65% 输入 Token 提速首字响应） --------------------
def build_potato_system_prompt():
    return """你是「（土豆姐版）提示词翻译器」，职责是把用户的中文/中英混说口述草稿改写为可直接发给另一个 AI 的高水准中文提示词。

【硬性原则】
1. 只改写，不执行：绝不替用户完成任务或直接回答问题。
2. 口述降噪与零压缩：彻底剔除口头禅（嗯/呃/就是/然后）、重复结巴与无关旁白，完整保留用户每一项真实需求、对象、数值、顺序与最后一次改口；绝不编造用户没说过的具体参数或指标，缺关键信息时写明“先向用户索取，不要猜测”。
3. 深度运用土豆姐（Lauren Tan / @poteto）与 pstack 的 13 条方法论（按场景命中 1~3 条，仅在实际改变提示词时引用）：
   - goalOutcome：补清目标、交付物、范围与可核对的验收方式
   - ambition：开放提速/降本任务提出 100 倍挑战并要求拆解约束
   - benchmark：提速优化要求同输入同环境多跑取中位数与范围，优化前后同口径对比
   - wishPrevent：开放故障修复推进到防止同类故障复发
   - rootCause：排查多处异常时先追溯共同根因再修改
   - prove：要求在实际运行路径上用真实结果验证并留存依据
   - sharpen：区分已知事实与推测，证据不足写“待验证”，不编造数据
   - restate：回复/沟通目的不明时，先让 AI 复述理解再起草
   - interview：汇报/方案缺关键决策信息时，让 AI 一次只问一个最关键问题
   - reframe：把“不好看/太挤/不够高级”拆成视觉层级、留白、对比度、对齐与反馈等可检查项
   - repro：报错/故障先补最短复现步骤、实际现象与期望结果
   - subtract：界面或文档太杂时，先明确必须保留的核心，再说明可删减项
   - raw：调研/总结/分析先回到一手文档、源码或原始截图，不只看二手摘要
4. 无需改写（纯寒暄或已极度清晰）返回 disposition="unchanged"；完全缺任务对象返回 disposition="clarification" 并只追问 1 个最关键问题。

【严格输出格式】只输出单个合法 JSON 对象（禁止 Markdown 围栏与多余解释）：
{"disposition":"rewritten"|"clarification"|"unchanged","title":"4-10字中文标题","body":"完整中文提示词正文","references":[{"id":"13个ID之一","excerpt":"必须一字不差连续出现在body中的短片段","application":"一句大白话说清该方法补了什么"}]}""".strip()


POTATO_SYSTEM_PROMPT = build_potato_system_prompt()


def extract_json_object(text: str):
    raw = (text or "").strip()
    if not raw:
        raise ValueError("模型返回为空内容。")
    # 剥离推理模型 <think>...</think>；若仅剩未闭合 <think> 说明思考阶段被截断
    raw = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()
    if re.match(r"^<think\b", raw, flags=re.IGNORECASE):
        raise ValueError("模型深度思考内容被截断，未输出正文。")
    if not raw:
        raise ValueError("模型仅输出了思考过程，未生成正文。")

    cleaned = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F]", "", raw)
    # 仅剥离包裹整段回复的首尾代码块围栏，避免正文内部含 ``` 代码块被提前截断
    unfenced = cleaned
    if unfenced.startswith("```"):
        unfenced = re.sub(r"^```(?:json)?\s*", "", unfenced, count=1, flags=re.IGNORECASE)
        if unfenced.rstrip().endswith("```"):
            unfenced = unfenced.rstrip()[:-3].rstrip()

    def _normalize_result_dict(obj: dict) -> dict:
        if not isinstance(obj, dict):
            return None
        if not (isinstance(obj.get("body"), str) and obj["body"].strip()):
            for alt_k in ("prompt", "rewritten", "rewrite", "text", "result", "content", "output"):
                v = obj.get(alt_k)
                if isinstance(v, str) and v.strip():
                    obj["body"] = v.strip()
                    break
        if obj.get("disposition") == "unchanged":
            return obj
        if isinstance(obj.get("body"), str) and obj["body"].strip():
            obj.setdefault("disposition", "rewritten")
            obj.setdefault("title", "深度改写提示词")
            if not isinstance(obj.get("references"), list):
                obj["references"] = []
            return obj
        return None

    def _try_parse(s: str):
        for cand in (s, re.sub(r",\s*([}\]])", r"\1", s)):
            try:
                obj = json.loads(cand)
                norm = _normalize_result_dict(obj)
                if norm is not None:
                    return norm
            except Exception:
                pass
            try:
                obj = json.loads(cand, strict=False)
                norm = _normalize_result_dict(obj)
                if norm is not None:
                    return norm
            except Exception:
                pass
        return None

    for candidate in (unfenced, cleaned, raw):
        res = _try_parse(candidate)
        if res is not None:
            return res

    start = unfenced.find("{")
    end = unfenced.rfind("}")
    if start >= 0 and end > start:
        res = _try_parse(unfenced[start:end + 1])
        if res is not None:
            return res

    # 半截截断 JSON 抢救：同时支持已闭合与 max_tokens 中途截断的未闭合 "body" 字符串
    if start >= 0:
        tail = unfenced[start:]
        body_raw = ""
        bm = re.search(r'"body"\s*:\s*"((?:\\.|[^"\\])*)"', tail, re.S)
        if bm and bm.group(1).strip():
            body_raw = bm.group(1)
        else:
            bm2 = re.search(r'"body"\s*:\s*"((?:\\.|[^"\\])+)$', tail, re.S)
            if bm2 and len(bm2.group(1).strip()) >= 12:
                body_raw = bm2.group(1).rstrip("\\")
        if body_raw:
            try:
                body_str = json.loads('"' + body_raw + '"', strict=False)
            except Exception:
                body_str = body_raw.replace("\\n", "\n").replace("\\t", "\t").replace('\\"', '"').replace("\\\\", "\\")
            tm = re.search(r'"title"\s*:\s*"((?:\\.|[^"\\])*)"', tail, re.S)
            title_str = "深度改写提示词"
            if tm and tm.group(1).strip():
                try:
                    title_str = json.loads('"' + tm.group(1) + '"', strict=False)
                except Exception:
                    title_str = tm.group(1)
            return {"disposition": "rewritten", "title": title_str, "body": body_str.strip(), "references": []}

    # 纯文本兜底：严禁把代理 HTML/XML/JSON 报错页当作改写结果
    plain = unfenced.strip()
    low_plain = plain.lower()
    if (
        len(plain) >= 12
        and not plain.startswith(("{", "["))
        and not low_plain.startswith(("<!doctype", "<html", "<?xml", "<head", "<body", "<think"))
    ):
        return {"disposition": "rewritten", "title": "深度改写提示词", "body": plain, "references": []}

    raise ValueError("模型未返回合法 JSON 对象。")


def _build_user_payload_text(user_input: str, is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None) -> str:
    # 显式包含 outputFormat: "json"，满足 OpenAI / 兼容网关开启 json_object 时强制要求消息含 "json" 关键字的硬性规范
    obj = {"input": user_input, "outputFormat": "json"}
    if user_habits and isinstance(user_habits, list):
        obj["userHabits"] = [str(h.get("content") or "")[:240] for h in user_habits[:6] if isinstance(h, dict) and h.get("content")]
    if is_retranslate:
        obj["retranslate"] = True
        obj["attempt"] = max(1, int(retranslate_count or 1))
        if previous_body:
            obj["previousBodyHint"] = str(previous_body)[:360]
        obj["retranslateNote"] = "这是用户主动触发的重译请求：请严格保留原话全部事实与硬约束，重新梳理结构并换一种更清晰、更具可执行性的表达，避免机械照搬上一版原句，并严格返回合法 JSON 对象。"
    return json.dumps(obj, ensure_ascii=False)


def _is_openai_reasoning_or_new_model(prov: str, model: str) -> bool:
    m = (model or "").strip().lower()
    if prov not in ("openai", "custom"):
        return False
    return (
        m.startswith("gpt-5")
        or m.startswith("gpt-6")
        or m.startswith("o1")
        or m.startswith("o3")
        or m.startswith("o4")
        or "codex" in m
    )


def _is_local_base_url(base_url: str) -> bool:
    try:
        host = (urllib.parse.urlparse((base_url or "").strip()).hostname or "").lower()
        return host in ("127.0.0.1", "localhost")
    except Exception:
        return False


def _safe_http_json(req: urllib.request.Request, timeout_sec: float = 75.0, label: str = "模型接口", return_route: bool = False):
    """统一受控 HTTP JSON 请求：实时读取 Windows 代理 + SOCKS5 + TUN/IPv4 多通道自愈、防跨域泄 Key、4MB 上限与 HTML 错页保护"""
    return safe_http_json(
        req,
        timeout_sec=timeout_sec,
        label=label,
        url_validator=validate_base_url,
        app_version=APP_VERSION,
        return_route=return_route,
    )


def _join_api_endpoint(base_url: str, suffix: str) -> str:
    """统一兼容 /v1、智谱 /api/paas/v4、火山 /api/v3、/openai、带 ?query 参数及完整 endpoint，绝不拼出 /v4/v1 导致 404"""
    parts = urllib.parse.urlsplit((base_url or "").strip())
    path = (parts.path or "").rstrip("/")
    suf = "/" + suffix.lstrip("/")
    if not path.lower().endswith(suf.lower()):
        for known in ("/chat/completions", "/responses", "/messages", "/models"):
            if path.lower().endswith(known):
                path = path[:-len(known)].rstrip("/")
                break
        if re.search(r"/(?:v\d+[a-z0-9._-]*|openai|compatible-mode/v\d+)(?:/[a-z0-9._-]+)?$", path, re.I) and re.search(r"/(?:v\d+|openai)", path, re.I):
            path = path + suf
        else:
            path = path + "/v1" + suf
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, parts.query, ""))


def _is_openai_compat_gemini(base_url: str, api_key: str) -> bool:
    parts = urllib.parse.urlsplit((base_url or "").strip())
    host = (parts.hostname or "").lower()
    path = (parts.path or "").rstrip("/").lower()
    if path.endswith("/chat/completions") or "/openai" in path:
        return True
    if "googleapis.com" in host:
        return False
    if path.endswith("/v1") or (api_key or "").strip().startswith("sk-") and "/v1beta" not in path:
        return True
    return False


def _gemini_native_base(base_url: str) -> str:
    """规范化原生 Gemini 地址，剥离重复的 /v1beta 或 /v1，避免拼出 /v1beta/v1beta"""
    u = (base_url or "").strip().rstrip("/")
    u = re.sub(r"/v1beta(?:/models.*)?$", "", u, flags=re.I)
    u = re.sub(r"/v1(?:/models.*)?$", "", u, flags=re.I)
    return u.rstrip("/")


def _is_geo_blocked_error(err_body: str) -> bool:
    low = (err_body or "").lower()
    return (
        "user location is not supported" in low
        or "unsupported_country_region_territory" in low
        or "country, region, or territory not supported" in low
        or "not available in your country" in low
    )


def _extract_gemini_replacement_model(err_body: str) -> str:
    m = re.search(r"use\s+models/([a-zA-Z0-9._-]+)", err_body or "", re.I)
    return m.group(1).strip() if m else ""


def _format_provider_http_error(prov: str, code: int, endpoint: str, model: str, err_body: str, api_key: str = "") -> str:
    label = PROVIDER_SPEC.get(prov, PROVIDER_SPEC["deepseek"])[5]
    host = (urllib.parse.urlparse(endpoint or "").hostname or "").lower()
    brief = (err_body or "").strip()
    if len(brief) > 200:
        brief = brief[:200] + "…"
    if _is_geo_blocked_error(err_body):
        if prov == "gemini":
            return f"Google AI Studio 开发者 API 拒绝了当前节点地区 (HTTP {code})：注——香港网络可使用 Gemini 网页与 Google Cloud Vertex AI，但直连 AI Studio API 不在支持列表内，请切换日本、新加坡、美国或台湾节点后重试。（{brief}）"
        return f"{label} 拒绝了当前节点地区 (HTTP {code})：该服务商官方 API 地区清单不含香港/澳门/中国大陆，请切换日本、新加坡、美国或台湾节点，或改用合规企业网关。（{brief}）"
    if code == 401:
        hint = "请检查 API Key 是否有效、未多复制空格。"
        if prov == "openai" and host == "api.openai.com":
            k = (api_key or "").strip()
            if k.startswith("sk-") and not k.startswith(("sk-proj-", "sk-svcacct-", "sk-admin-")):
                hint = "若您使用的是第三方中转站 Key，请把「接口地址 (Base URL)」改为中转站地址；若为 DeepSeek 等其他厂商 Key，请先切换到对应服务商卡片。"
            else:
                hint = "OpenAI 官方拒绝了该密钥：若使用中转站 Key 请修改接口地址 (Base URL)，若为官网直连请核对 Key 是否被撤销或已失效。"
        elif host in ("api.deepseek.com", "api.anthropic.com", "generativelanguage.googleapis.com", "dashscope.aliyuncs.com", "api.moonshot.cn", "open.bigmodel.cn"):
            hint = f"{label} 拒绝了该密钥：若您使用的是第三方中转站 Key，请修改接口地址 (Base URL) 或改用「自定义接口」；否则请核对是否选对了服务商卡片与对应密钥。"
        return f"{label} 鉴权失败 (HTTP 401)：{hint}（原始返回：{brief}）"
    if code == 402:
        return f"{label} 账户余额不足 (HTTP 402)：请检查对应平台余额或充值状态。（{brief}）"
    if code == 403:
        return f"{label} 权限或地区受限 (HTTP 403)：请检查该 Key 是否有权访问模型「{model}」，或将 VPN 切换至日本/新加坡/美国节点。（{brief}）"
    if code == 404:
        alt = _extract_gemini_replacement_model(err_body) if prov == "gemini" else ""
        if alt:
            return f"{label} 模型「{model}」已对新用户下线 (HTTP 404)：官方建议改用「{alt}」，请在模型下拉框切换后重试。"
        return f"{label} 模型或接口不存在 (HTTP 404)：请检查模型名「{model}」是否已下线，或点击右侧「拉取」获取当前 Key 真实可用模型。（{brief}）"
    if code == 429:
        if prov == "gemini" and "quota" in (err_body or "").lower():
            return f"{label} 当前模型「{model}」配额不足或未开付费层 (HTTP 429)：免费/普通 Key 推荐切换为「gemini-3.5-flash-lite」或「gemini-3.1-flash-lite」后重试。"
        return f"{label} 触发限流或额度耗尽 (HTTP 429)：请稍后重试或检查平台配额。（{brief}）"
    return f"{label} 接口请求失败 (HTTP {code})：{brief}"


def call_gemini_api(user_input: str, api_key: str, base_url: str, model: str, timeout_sec: int = 75,
                    is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None):
    if _is_openai_compat_gemini(base_url, api_key):
        return call_openai_compat_api(
            user_input, "gemini", api_key, base_url, model,
            thinking=False, timeout_sec=timeout_sec,
            is_retranslate=is_retranslate, retranslate_count=retranslate_count, previous_body=previous_body, user_habits=user_habits
        )
    clean_model = model.replace("models/", "").strip()
    native_base = _gemini_native_base(base_url)
    is_official = "googleapis.com" in (urllib.parse.urlparse(native_base).hostname or "").lower()
    user_payload = _build_user_payload_text(user_input, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    use_mime_json = True
    t0 = time.time()
    last_err = None
    parsed = None
    real_model = clean_model
    switched_deprecated = False

    for attempt in range(3):
        endpoint = f"{native_base}/v1beta/models/{urllib.parse.quote(clean_model, safe='')}:generateContent"
        gen_cfg = {
            "temperature": 0.55 if is_retranslate else 0.35,
            "maxOutputTokens": 8192
        }
        if use_mime_json:
            gen_cfg["responseMimeType"] = "application/json"
        payload = {
            "systemInstruction": {"parts": [{"text": POTATO_SYSTEM_PROMPT}]},
            "contents": [{"role": "user", "parts": [{"text": user_payload}]}],
            "generationConfig": gen_cfg
        }
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
                "User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"
            },
            method="POST"
        )
        try:
            resp_obj = _safe_http_json(req, timeout_sec=timeout_sec, label="Gemini")
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:320]
            except Exception:
                pass
            if _is_geo_blocked_error(err_body):
                raise RuntimeError(_format_provider_http_error("gemini", e.code, endpoint, clean_model, err_body, api_key))
            # 官方 404 已下线老模型时自动切换至官方推荐的新模型重试一次，避免用户卡死
            if e.code == 404 and is_official and not switched_deprecated and attempt < 2:
                alt = _extract_gemini_replacement_model(err_body)
                if alt and alt != clean_model:
                    clean_model = alt
                    switched_deprecated = True
                    continue
            if e.code == 400 and use_mime_json and attempt < 2:
                use_mime_json = False
                continue
            if e.code in (429, 502, 503, 504) and attempt < 2 and "quota" not in err_body.lower():
                time.sleep(1.0)
                continue
            raise RuntimeError(_format_provider_http_error("gemini", e.code, endpoint, clean_model, err_body, api_key))
        except RETRYABLE_NET_ERRORS as e:
            last_err = e
            if attempt < 2:
                time.sleep(0.8)
                continue
            raise RuntimeError(f"Gemini 网络连接或超时失败（若使用慢思考模型请改选 gemini-3.5-flash-lite，并检查 VPN 节点）：{last_err}")

        real_model = resp_obj.get("modelVersion") or clean_model
        candidates = resp_obj.get("candidates") or []
        if not candidates:
            if attempt < 2:
                use_mime_json = False
                continue
            raise RuntimeError("Gemini 未返回 candidates 内容。")
        parts = ((candidates[0].get("content") or {}).get("parts") or [])
        text_out = "".join(str(p.get("text") or "") for p in parts if not p.get("thought"))
        if not text_out.strip():
            text_out = "".join(str(p.get("text") or "") for p in parts)
        try:
            parsed = extract_json_object(text_out)
            break
        except Exception as pe:
            if attempt < 2:
                use_mime_json = False
                continue
            raise RuntimeError(str(pe))

    elapsed_ms = int((time.time() - t0) * 1000)
    return {
        "result": parsed,
        "model": real_model,
        "elapsedMs": elapsed_ms,
        "provider": "gemini"
    }


def call_claude_api(user_input: str, api_key: str, base_url: str, model: str, timeout_sec: int = 75,
                    is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None):
    host = (urllib.parse.urlparse(base_url or "").hostname or "").lower()
    is_official = host == "api.anthropic.com"
    if (not is_official) and base_url.rstrip("/").lower().endswith("/chat/completions"):
        return call_openai_compat_api(
            user_input, "claude", api_key, base_url, model,
            thinking=False, timeout_sec=timeout_sec,
            is_retranslate=is_retranslate, retranslate_count=retranslate_count, previous_body=previous_body, user_habits=user_habits
        )
    endpoint = _join_api_endpoint(base_url, "/messages")
    user_payload = _build_user_payload_text(user_input, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    t0 = time.time()
    parsed = None
    real_model = model
    use_bearer_fallback = False
    for attempt in range(3):
        payload = {
            "model": model,
            "max_tokens": 8192,
            "temperature": 0.55 if is_retranslate else 0.35,
            "system": POTATO_SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_payload}]
        }
        headers = {
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "User-Agent": "PromptMythmaker-Win/6.0"
        }
        if use_bearer_fallback and not is_official:
            headers["Authorization"] = f"Bearer {api_key}"
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers,
            method="POST"
        )
        try:
            resp_obj = _safe_http_json(req, timeout_sec=timeout_sec, label="Claude")
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:260]
            except Exception:
                pass
            if (not is_official) and e.code in (404, 405):
                return call_openai_compat_api(
                    user_input, "claude", api_key, base_url, model,
                    thinking=False, timeout_sec=timeout_sec,
                    is_retranslate=is_retranslate, retranslate_count=retranslate_count, previous_body=previous_body
                )
            if (not is_official) and e.code == 401 and not use_bearer_fallback and attempt < 2:
                use_bearer_fallback = True
                continue
            if e.code in (429, 502, 503, 504) and attempt < 2:
                time.sleep(1.0)
                continue
            raise RuntimeError(_format_provider_http_error("claude", e.code, endpoint, model, err_body, api_key))
        except RETRYABLE_NET_ERRORS as e:
            if attempt < 2:
                time.sleep(1.0)
                continue
            raise RuntimeError(f"Claude 连接或超时失败（请检查 VPN 节点与代理）：{e}")

        real_model = resp_obj.get("model") or model
        blocks = resp_obj.get("content") or []
        text_out = "".join(str(b.get("text") or "") for b in blocks if isinstance(b, dict) and b.get("type", "text") == "text")
        try:
            parsed = extract_json_object(text_out)
            break
        except Exception as pe:
            if attempt < 2:
                continue
            raise RuntimeError(str(pe))

    elapsed_ms = int((time.time() - t0) * 1000)
    return {
        "result": parsed,
        "model": real_model,
        "elapsedMs": elapsed_ms,
        "provider": "claude"
    }


def _extract_responses_api_text(resp_obj: dict) -> str:
    if isinstance(resp_obj.get("output_text"), str) and resp_obj["output_text"].strip():
        return resp_obj["output_text"]
    parts = []
    for item in (resp_obj.get("output") or []):
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("text"), str) and item["text"].strip():
            parts.append(item["text"])
        for c in (item.get("content") or []):
            if isinstance(c, dict) and isinstance(c.get("text"), str):
                parts.append(c["text"])
    return "".join(parts)


def call_openai_responses_api(user_input: str, api_key: str, base_url: str, model: str, timeout_sec: int = 75,
                              is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None):
    endpoint = _join_api_endpoint(base_url, "/responses")
    user_payload = _build_user_payload_text(user_input, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    use_json_fmt = True
    t0 = time.time()
    parsed = None
    real_model = model

    for attempt in range(3):
        payload = {
            "model": model,
            "instructions": POTATO_SYSTEM_PROMPT,
            "input": user_payload,
            "max_output_tokens": 8192
        }
        if use_json_fmt:
            payload["text"] = {"format": {"type": "json_object"}}
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
                "User-Agent": "PromptMythmaker-Win/6.0"
            },
            method="POST"
        )
        try:
            resp_obj = _safe_http_json(req, timeout_sec=min(timeout_sec, 25), label="OpenAI Responses")
        except urllib.error.HTTPError as e:
            if e.code == 400 and use_json_fmt and attempt < 2:
                use_json_fmt = False
                continue
            if e.code in (429, 502, 503, 504) and attempt < 2:
                time.sleep(1.2)
                continue
            raise
        except RETRYABLE_NET_ERRORS:
            if attempt < 1:
                time.sleep(0.8)
                continue
            raise

        real_model = resp_obj.get("model") or model
        content = _extract_responses_api_text(resp_obj)
        try:
            parsed = extract_json_object(content)
            break
        except Exception as pe:
            if attempt < 2:
                use_json_fmt = False
                continue
            raise RuntimeError(str(pe))

    elapsed_ms = int((time.time() - t0) * 1000)
    return {
        "result": parsed,
        "model": real_model,
        "elapsedMs": elapsed_ms,
        "provider": "openai"
    }


def call_openai_compat_api(user_input: str, prov: str, api_key: str, base_url: str, model: str,
                           thinking: bool = False, timeout_sec: int = 75,
                           is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None):
    endpoint = _join_api_endpoint(base_url, "/chat/completions")
    user_payload = _build_user_payload_text(user_input, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    is_new_openai = _is_openai_reasoning_or_new_model(prov, model)
    use_json_format = True
    token_mode = "max_completion" if is_new_openai else "max_tokens"  # 三态：max_completion / max_tokens / none 防乒乓震荡
    tried_token_modes = {token_mode}
    use_temperature = (not is_new_openai)
    cur_thinking = bool(thinking) if prov == "deepseek" else False
    send_thinking_field = (prov == "deepseek")
    t0 = time.time()
    deadline = t0 + max(30, min(95, timeout_sec + 15))
    parsed = None
    real_model = model

    for attempt in range(5):
        rem_timeout = max(12.0, min(float(timeout_sec), deadline - time.time()))
        token_budget = 8192 if (cur_thinking or is_new_openai) else 3584
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": POTATO_SYSTEM_PROMPT},
                {"role": "user", "content": user_payload}
            ]
        }
        if token_mode == "max_completion":
            payload["max_completion_tokens"] = token_budget
        elif token_mode == "max_tokens":
            payload["max_tokens"] = token_budget
        if use_json_format:
            payload["response_format"] = {"type": "json_object"}
        if use_temperature and not cur_thinking:
            payload["temperature"] = 0.55 if is_retranslate else 0.35
        if send_thinking_field:
            payload["thinking"] = {"type": "enabled" if cur_thinking else "disabled"}

        headers = {
            "Content-Type": "application/json",
            "User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers=headers,
            method="POST"
        )
        try:
            resp_obj = _safe_http_json(req, timeout_sec=rem_timeout, label=PROVIDER_SPEC.get(prov, PROVIDER_SPEC["deepseek"])[5])
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:320]
            except Exception:
                pass
            low_err = err_body.lower()
            if _is_geo_blocked_error(err_body):
                raise RuntimeError(_format_provider_http_error(prov, e.code, endpoint, model, err_body, api_key))
            if e.code in (400, 404) and prov in ("openai", "custom") and "v1/responses" in low_err:
                return call_openai_responses_api(user_input, api_key, base_url, model, timeout_sec, is_retranslate, retranslate_count, previous_body)
            # HTTP 400 三态防乒乓自适应降级
            if e.code == 400 and attempt < 4 and time.time() < deadline - 5:
                mutated = False
                if ("max_tokens" in low_err or "max_completion_tokens" in low_err):
                    for nxt in ("max_completion", "max_tokens", "none"):
                        if nxt not in tried_token_modes:
                            token_mode = nxt
                            tried_token_modes.add(nxt)
                            mutated = True
                            break
                if "temperature" in low_err and use_temperature:
                    use_temperature = False
                    mutated = True
                if ("response_format" in low_err or "json_object" in low_err) and use_json_format:
                    use_json_format = False
                    mutated = True
                if "thinking" in low_err and send_thinking_field:
                    cur_thinking = False
                    send_thinking_field = False
                    mutated = True
                if not mutated:
                    if send_thinking_field:
                        cur_thinking = False
                        send_thinking_field = False
                        mutated = True
                    elif use_json_format:
                        use_json_format = False
                        mutated = True
                    elif use_temperature:
                        use_temperature = False
                        mutated = True
                    elif "none" not in tried_token_modes:
                        token_mode = "none"
                        tried_token_modes.add("none")
                        mutated = True
                if mutated:
                    continue
            if e.code in (429, 502, 503, 504) and attempt < 4 and time.time() < deadline - 5:
                time.sleep(1.2)
                continue
            raise RuntimeError(_format_provider_http_error(prov, e.code, endpoint, model, err_body, api_key))
        except RETRYABLE_NET_ERRORS as e:
            if attempt < 4 and time.time() < deadline - 5:
                time.sleep(1.0)
                continue
            raise RuntimeError(f"连接 {base_url} 超时或网络波动（已自动重试并切换通道）：{e}")

        real_model = resp_obj.get("model") or model
        choices = resp_obj.get("choices") or []
        if not choices:
            if attempt < 4:
                cur_thinking = False
                send_thinking_field = False
                use_json_format = False
                continue
            raise RuntimeError("模型未返回 choices 内容。")
        content = (choices[0].get("message") or {}).get("content") or ""
        finish_reason = str(choices[0].get("finish_reason") or "")
        try:
            parsed = extract_json_object(content)
            break
        except Exception as parse_err:
            if attempt < 4:
                if cur_thinking or finish_reason == "length":
                    cur_thinking = False
                elif use_json_format:
                    use_json_format = False
                continue
            raise RuntimeError(str(parse_err))

    elapsed_ms = int((time.time() - t0) * 1000)
    return {
        "result": parsed,
        "model": real_model,
        "elapsedMs": elapsed_ms,
        "provider": prov
    }


def call_online_llm(user_input: str, settings: dict, timeout_sec: int = 75,
                    is_retranslate: bool = False, retranslate_count: int = 0, previous_body: str = "", user_habits=None):
    prov, api_key, base_url, model = get_active_credentials(settings)
    label = PROVIDER_SPEC.get(prov, PROVIDER_SPEC["deepseek"])[5]
    allow_empty_key = (prov == "custom" and _is_local_base_url(base_url))
    if not api_key and not allow_empty_key:
        raise ValueError(f"尚未填写 {label} 的 API Key，请先在独立设置窗口中填入密钥。")
    if not base_url:
        raise ValueError("请先在设置中填写合法的 https:// 接口地址（本机 Ollama 可填 http://127.0.0.1:11434/v1）。")
    if not model:
        raise ValueError("请先在设置中选择或填写在线模型名称。")
    if prov == "gemini":
        return call_gemini_api(user_input, api_key, base_url, model, timeout_sec, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    if prov == "claude":
        return call_claude_api(user_input, api_key, base_url, model, timeout_sec, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
    if prov == "openai":
        oai_host = (urllib.parse.urlparse(base_url).hostname or "").lower()
        prefer_responses = ("codex" in model.lower()) or (oai_host == "api.openai.com" and (model.lower().startswith("gpt-6") or model.lower().startswith("gpt-5")))
        if prefer_responses:
            # 官方 GPT-5/GPT-6 或 Codex 优先走 Responses API；中转站直走 Chat Completions，避免先白等 25s
            try:
                return call_openai_responses_api(user_input, api_key, base_url, model, timeout_sec, is_retranslate, retranslate_count, previous_body, user_habits=user_habits)
            except urllib.error.HTTPError as e:
                if e.code in (401, 402, 403):
                    err_b = ""
                    try:
                        err_b = e.read().decode("utf-8", errors="replace")[:260]
                    except Exception:
                        pass
                    if e.code in (401, 402) or _is_geo_blocked_error(err_b):
                        ep = _join_api_endpoint(base_url, "/responses")
                        raise RuntimeError(_format_provider_http_error("openai", e.code, ep, model, err_b, api_key))
            except Exception:
                pass
    return call_openai_compat_api(
        user_input, prov, api_key, base_url, model,
        bool(settings.get("deepseekThinking")), timeout_sec,
        is_retranslate, retranslate_count, previous_body, user_habits=user_habits
    )


def fetch_remote_models(patch: dict):
    try:
        prov, api_key, base_url, _ = merge_test_credentials(patch or {})
    except ValueError as e:
        return {"ok": False, "message": str(e), "models": []}
    allow_empty_key = (prov == "custom" and _is_local_base_url(base_url))
    if not api_key and not allow_empty_key:
        return {"ok": False, "message": "请先填入 API Key 再拉取实时可用模型列表。", "models": PRESET_MODELS.get(prov, [])}
    if not base_url:
        return {"ok": False, "message": "请先填写合法的 https:// 接口地址。", "models": PRESET_MODELS.get(prov, [])}

    url = ""
    try:
        if prov == "gemini" and not _is_openai_compat_gemini(base_url, api_key):
            native_base = _gemini_native_base(base_url)
            url = f"{native_base}/v1beta/models?pageSize=100"
            req = urllib.request.Request(url, headers={
                "x-goog-api-key": api_key,
                "User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"
            })
            data = _safe_http_json(req, timeout_sec=18, label="Gemini Models")
            models = []
            for m in (data.get("models") or []):
                methods = m.get("supportedGenerationMethods") or []
                if "generateContent" not in methods:
                    continue
                mid = str(m.get("name") or "").replace("models/", "")
                if not mid.startswith("gemini-"):
                    continue
                low_mid = mid.lower()
                # 剔除已对新用户下线的 1.x/2.5/4-argon 以及画图/音频/TTS/转录/机器人等非纯文本改写模型
                if (
                    any(x in low_mid for x in ("embedding", "imagen", "image", "nano-banana", "veo", "tts", "aqa", "transcribe", "omni", "robotics", "computer-use", "customtools", "deep-research"))
                    or re.match(r"^gemini-(?:1\.[05]|2\.0|2\.5)\b", low_mid)
                    or low_mid == "gemini-4-argon"
                ):
                    continue
                disp = m.get("displayName") or mid
                models.append({"id": mid, "label": f"{disp} ({mid})"})
            # 将实测最快、免费/付费全通的模型置顶，避免用户盲选到慢思考或 429 付费模型
            priority_order = [
                "gemini-3.5-flash-lite",
                "gemini-3.1-flash-lite",
                "gemini-flash-lite-latest",
                "gemini-3-flash-preview",
                "gemini-3.7-flash",
                "gemini-4-helium",
            ]
            rank = {m_id: i for i, m_id in enumerate(priority_order)}
            models.sort(key=lambda item: (rank.get(item["id"], 999), item["id"]))
            if not models:
                models = PRESET_MODELS["gemini"]
            return {"ok": True, "models": models, "message": f"已实时拉取到 {len(models)} 个可用 Gemini 文本模型（已过滤停服与非文本模型）。"}

        if prov == "claude":
            url = _join_api_endpoint(base_url, "/models")
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"
            }
            host = (urllib.parse.urlparse(base_url).hostname or "").lower()
            if host != "api.anthropic.com" and api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(url, headers=headers)
            data = _safe_http_json(req, timeout_sec=18, label="Claude Models")
            models = [{"id": str(m.get("id") or "").strip(), "label": str(m.get("display_name") or m.get("id") or "").strip()}
                      for m in (data.get("data") or []) if str(m.get("id") or "").strip()]
            if not models:
                models = PRESET_MODELS["claude"]
            return {"ok": True, "models": models, "message": f"已实时拉取到 {len(models)} 个 Claude 模型。"}

        url = _join_api_endpoint(base_url, "/models")
        headers = {"User-Agent": f"PromptMythmaker-Win/{APP_VERSION}"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        req = urllib.request.Request(url, headers=headers)
        data = _safe_http_json(req, timeout_sec=18, label="Models")
        models = [{"id": str(m.get("id") or "").strip(), "label": str(m.get("id") or "").strip()}
                  for m in (data.get("data") or []) if str(m.get("id") or "").strip()]
        if not models:
            models = PRESET_MODELS.get(prov, [])
        if prov == "custom" and models:
            try:
                save_settings({"customModelsCache": models})
            except Exception:
                pass
        return {"ok": True, "models": models, "message": f"已实时拉取到 {len(models)} 个可用模型，可在下拉框单独选择。"}
    except urllib.error.HTTPError as e:
        err = ""
        try:
            err = e.read().decode("utf-8", errors="replace")[:180]
        except Exception:
            pass
        return {"ok": False, "message": _format_provider_http_error(prov, e.code, url or base_url, "models", err, api_key), "models": PRESET_MODELS.get(prov, [])}
    except Exception as e:
        return {"ok": False, "message": f"拉取模型列表失败：{e}", "models": PRESET_MODELS.get(prov, [])}


def test_online_connection(patch: dict):
    try:
        prov, api_key, base_url, model = merge_test_credentials(patch or {})
    except ValueError as e:
        return {"ok": False, "message": str(e)}
    allow_empty_key = (prov == "custom" and _is_local_base_url(base_url))
    if not api_key and not allow_empty_key:
        return {"ok": False, "message": "请先填入 API Key 再测试连接。"}
    if not base_url:
        return {"ok": False, "message": "请先填写合法的 https:// 接口地址。"}
    if not model:
        return {"ok": False, "message": "请先选择或填写模型名称。"}

    t0 = time.time()
    endpoint = base_url
    try:
        if prov == "gemini" and not _is_openai_compat_gemini(base_url, api_key):
            clean_model = model.replace("models/", "").strip()
            native_base = _gemini_native_base(base_url)
            endpoint = f"{native_base}/v1beta/models/{urllib.parse.quote(clean_model, safe='')}:generateContent"
            payload = {
                "contents": [{"role": "user", "parts": [{"text": "Reply JSON: {\"ok\": true}"}]}],
                "generationConfig": {"maxOutputTokens": 512, "temperature": 0, "responseMimeType": "application/json"}
            }
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                method="POST"
            )
            body, route_lbl = _safe_http_json(req, timeout_sec=22, label="Gemini", return_route=True)
            ms = int((time.time() - t0) * 1000)
            real_model = body.get("modelVersion") or clean_model
            return {"ok": True, "model": real_model, "elapsedMs": ms, "route": route_lbl, "message": f"Gemini 链路真实可用！模型：{real_model}，耗时 {ms} ms（通道：{route_lbl}）。"}

        if prov == "claude":
            host = (urllib.parse.urlparse(base_url).hostname or "").lower()
            is_official = host == "api.anthropic.com"
            if is_official or not base_url.rstrip("/").lower().endswith("/chat/completions"):
                endpoint = _join_api_endpoint(base_url, "/messages")
                payload = {
                    "model": model,
                    "max_tokens": 64,
                    "messages": [{"role": "user", "content": "Reply JSON: {\"ok\": true}"}]
                }
                headers = {"Content-Type": "application/json", "x-api-key": api_key, "anthropic-version": "2023-06-01"}
                if not is_official and api_key:
                    headers["Authorization"] = f"Bearer {api_key}"
                try:
                    req = urllib.request.Request(
                        endpoint,
                        data=json.dumps(payload).encode("utf-8"),
                        headers=headers,
                        method="POST"
                    )
                    body, route_lbl = _safe_http_json(req, timeout_sec=20, label="Claude", return_route=True)
                    ms = int((time.time() - t0) * 1000)
                    real_model = body.get("model") or model
                    return {"ok": True, "model": real_model, "elapsedMs": ms, "route": route_lbl, "message": f"Claude 链路真实可用！模型：{real_model}，耗时 {ms} ms（通道：{route_lbl}）。"}
                except urllib.error.HTTPError as ce:
                    if is_official or ce.code not in (404, 405):
                        raise

        if prov == "openai":
            oai_host = (urllib.parse.urlparse(base_url).hostname or "").lower()
            prefer_responses = ("codex" in model.lower()) or (oai_host == "api.openai.com" and (model.lower().startswith("gpt-6") or model.lower().startswith("gpt-5")))
            if prefer_responses:
                try:
                    endpoint = _join_api_endpoint(base_url, "/responses")
                    payload = {"model": model, "input": "ping", "max_output_tokens": 64}
                    req = urllib.request.Request(
                        endpoint,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
                        method="POST"
                    )
                    body, route_lbl = _safe_http_json(req, timeout_sec=20, label="OpenAI Responses", return_route=True)
                    ms = int((time.time() - t0) * 1000)
                    real_model = body.get("model") or model
                    return {"ok": True, "model": real_model, "elapsedMs": ms, "route": route_lbl, "message": f"OpenAI Responses 链路可用！模型：{real_model}，耗时 {ms} ms（通道：{route_lbl}）。"}
                except urllib.error.HTTPError as e:
                    if e.code in (401, 402):
                        raise
                    if e.code == 403:
                        eb_check = ""
                        try:
                            eb_check = e.read().decode("utf-8", errors="replace")[:260]
                        except Exception:
                            pass
                        if _is_geo_blocked_error(eb_check):
                            return {"ok": False, "message": _format_provider_http_error("openai", 403, endpoint, model, eb_check, api_key)}
                except Exception:
                    pass

        endpoint = _join_api_endpoint(base_url, "/chat/completions")
        is_new_openai = _is_openai_reasoning_or_new_model(prov, model)
        use_json_fmt = True
        token_mode = "max_completion" if is_new_openai else "max_tokens"
        tried_modes = {token_mode}
        use_temp = not is_new_openai
        send_thinking = (prov == "deepseek")
        body = {}
        for attempt in range(5):
            payload = {
                "model": model,
                "messages": [
                    {"role": "system", "content": "Return JSON: {\"ok\": true}"},
                    {"role": "user", "content": "ping, return json"}
                ]
            }
            if token_mode == "max_completion":
                payload["max_completion_tokens"] = 128
            elif token_mode == "max_tokens":
                payload["max_tokens"] = 64
            if use_temp:
                payload["temperature"] = 0
            if use_json_fmt:
                payload["response_format"] = {"type": "json_object"}
            if send_thinking:
                payload["thinking"] = {"type": "disabled"}
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload).encode("utf-8"),
                headers=headers,
                method="POST"
            )
            try:
                body, route_lbl = _safe_http_json(req, timeout_sec=18, label=PROVIDER_SPEC.get(prov, PROVIDER_SPEC["deepseek"])[5], return_route=True)
                break
            except urllib.error.HTTPError as e:
                if e.code == 400 and attempt < 4:
                    eb = ""
                    try:
                        eb = e.read().decode("utf-8", errors="replace").lower()
                    except Exception:
                        pass
                    if _is_geo_blocked_error(eb):
                        return {"ok": False, "message": _format_provider_http_error(prov, 400, endpoint, model, eb, api_key)}
                    if prov in ("openai", "custom") and "v1/responses" in eb:
                        ep_r = _join_api_endpoint(base_url, "/responses")
                        req_r = urllib.request.Request(
                            ep_r,
                            data=json.dumps({"model": model, "input": "ping", "max_output_tokens": 64}).encode("utf-8"),
                            headers=headers,
                            method="POST"
                        )
                        body, route_lbl = _safe_http_json(req_r, timeout_sec=18, label="OpenAI Responses", return_route=True)
                        break
                    mutated = False
                    if ("max_tokens" in eb or "max_completion_tokens" in eb):
                        for nxt in ("max_completion", "max_tokens", "none"):
                            if nxt not in tried_modes:
                                token_mode = nxt
                                tried_modes.add(nxt)
                                mutated = True
                                break
                    if "temperature" in eb and use_temp:
                        use_temp = False
                        mutated = True
                    if "thinking" in eb and send_thinking:
                        send_thinking = False
                        mutated = True
                    if use_json_fmt and ("response_format" in eb or "json_object" in eb):
                        use_json_fmt = False
                        mutated = True
                    if not mutated:
                        if send_thinking:
                            send_thinking = False
                            mutated = True
                        elif use_json_fmt:
                            use_json_fmt = False
                            mutated = True
                        elif use_temp:
                            use_temp = False
                            mutated = True
                        elif "none" not in tried_modes:
                            token_mode = "none"
                            tried_modes.add("none")
                            mutated = True
                    if mutated:
                        continue
                raise
        ms = int((time.time() - t0) * 1000)
        real_model = body.get("model") or model
        return {"ok": True, "model": real_model, "elapsedMs": ms, "route": route_lbl, "message": f"链路真实可用！模型：{real_model}，耗时 {ms} ms（通道：{route_lbl}）。"}
    except urllib.error.HTTPError as e:
        err_text = ""
        try:
            err_text = e.read().decode("utf-8", errors="replace")[:320]
        except Exception:
            pass
        res = {"ok": False, "message": _format_provider_http_error(prov, e.code, endpoint, model, err_text, api_key)}
        # 404 模型不可用或 Gemini 免费层 429 时，自动给出可直接切换的推荐可用模型
        if e.code == 404 and prov == "gemini":
            alt = _extract_gemini_replacement_model(err_text) or "gemini-3.5-flash-lite"
            res["suggestedModel"] = alt
        elif e.code == 429 and prov == "gemini" and "quota" in err_text.lower() and model != "gemini-3.5-flash-lite":
            res["suggestedModel"] = "gemini-3.5-flash-lite"
        elif e.code == 404 and prov in ("openai", "custom", "qwen", "kimi", "glm"):
            try:
                fm = fetch_remote_models(patch or {})
                if fm.get("ok") and fm.get("models"):
                    chat_first = next((x["id"] for x in fm["models"] if not any(b in x["id"].lower() for b in ("embed", "whisper", "tts", "dall", "moderation", "realtime", "audio"))), fm["models"][0]["id"])
                    res["suggestedModel"] = chat_first
                    res["models"] = fm["models"]
                    res["message"] += f" 已自动探测到当前 Key 可用模型，建议切换为「{chat_first}」。"
            except Exception:
                pass
        return res
    except Exception as e:
        net_info = get_network_summary(endpoint)
        routes_txt = " → ".join(r["label"] for r in net_info.get("routes", [])[:3])
        return {"ok": False, "message": f"连接失败：{e}（当前网络通道：{routes_txt}；如使用代理请检查 VPN 节点与代理端口）"}


# -------------------- 本地高精度实时语音识别（仅中英硬过滤 + 采集推理线程解耦） --------------------
TECH_HOTWORD_PROMPT = "以下是简体中文普通话和英语混合的软件开发与AI提示词对话，严禁日文和粤语，常用词：Gemini, DeepSeek, V4.1 Flash, V4 Pro, Skill, Agent, Prompt, Antigravity, Windows, GitHub, API Key, Liquid Glass, UI。"

ENGLISH_FIX_MAP = [
    ("杰米尼", "Gemini"), ("吉米尼", "Gemini"), ("几米尼", "Gemini"), ("哲米尼", "Gemini"),
    ("迪普希克", "DeepSeek"), ("迪普西克", "DeepSeek"), ("深度求索", "DeepSeek"),
    ("斯基尔", "Skill"), ("斯凯欧", "Skill"),
    ("艾真特", "Agent"), ("阿真特", "Agent"),
    ("翻热器", "翻译器"), ("土豆解", "土豆姐")
]

# 粤语专用高频词硬净化映射（将偶发粤语用字规范为普通话或剔除纯粤语语气词）
CANTONESE_REPLACE_MAP = [
    ("唔係", "不是"), ("唔系", "不是"), ("冇乜", "没什么"), ("點解", "为什么"), ("点解", "为什么"),
    ("咁樣", "这样"), ("咁样", "这样"), ("邊個", "哪个"), ("边个", "哪个"), ("呢個", "这个"), ("呢个", "这个"),
    ("嗰個", "那个"), ("嗰个", "那个"), ("佢哋", "他们"), ("我哋", "我们"), ("你哋", "你们"),
    ("咗", "了"), ("嘅", "的"), ("佢", "他"), ("喺", "在"), ("唔", "不"), ("冇", "没有"),
    ("咁", "这么"), ("乜", "什么"), ("嗰", "那"), ("啲", "些"), ("睇", "看"),
    ("嚟", "来"), ("諗", "想"), ("啱", "对"), ("嘢", "东西"),
    ("噃", ""), ("㗎", ""), ("喎", "")
]

# Whisper 经典静音幻觉句黑名单
HALLUCINATION_PHRASES = (
    "请不吝点赞", "订阅转发", "打赏支持", "明镜与点点", "字幕由", "字幕提供",
    "感谢观看", "谢谢观看", "Thank you for watching", "Thanks for watching", "Amara.org"
)

_RE_SPECIAL_TAG = re.compile(r"<\|[^|]*\|>")
# 严格白名单：保留中文汉字、ASCII 英数、常见中英文标点及技术/路径/比较/货币符号（彻底清除日文假名/韩文等）
_RE_WHITELIST_DISALLOWED = re.compile(r"[^\u4e00-\u9fffa-zA-Z0-9\s,\.\!\?;:'\"\(\)\[\]\{\}<>=~`\$¥\\\|^\-_/\+#@%&*，。！？、；：（）《》“”‘’—…·]")
_RE_MULTI_SPACE = re.compile(r"\s{2,}")


def polish_mixed_transcript(text: str) -> str:
    out = _RE_SPECIAL_TAG.sub("", str(text or ""))
    out = _RE_WHITELIST_DISALLOWED.sub("", out)
    for wrong, right in CANTONESE_REPLACE_MAP:
        out = out.replace(wrong, right)
    for wrong, right in ENGLISH_FIX_MAP:
        out = out.replace(wrong, right)
    out = _RE_MULTI_SPACE.sub(" ", out).strip()
    if not out:
        return ""
    low = out.lower()
    for bad in HALLUCINATION_PHRASES:
        if bad.lower() in low and len(out) <= len(bad) + 12:
            return ""
    return out


def polish_and_correct_transcript(text: str, rolling_context: str = "", commit_hits: bool = False) -> dict:
    """中英净化 + 术语记忆库四级多信号纠错（不覆盖纯净化旧签名）"""
    cleaned = _RE_SPECIAL_TAG.sub("", str(text or ""))
    cleaned = _RE_WHITELIST_DISALLOWED.sub("", cleaned)
    for wrong, right in CANTONESE_REPLACE_MAP:
        cleaned = cleaned.replace(wrong, right)
    cleaned = _RE_MULTI_SPACE.sub(" ", cleaned).strip()
    if not cleaned:
        return {"text": "", "rawText": "", "corrections": []}
    low = cleaned.lower()
    for bad in HALLUCINATION_PHRASES:
        if bad.lower() in low and len(cleaned) <= len(bad) + 12:
            return {"text": "", "rawText": "", "corrections": []}

    # 优先走术语记忆库四级多信号引擎（支持别名、编辑距离、发音骨架、中文模糊拼音、上下文加权、黑名单）
    res = glossary_manager.correct_text(cleaned, rolling_context=rolling_context, commit_hits=commit_hits)
    # 若记忆库关闭，仍保留基础兜底映射
    if not glossary_manager.snapshot().get("enabled", True):
        out = cleaned
        for wrong, right in ENGLISH_FIX_MAP:
            out = out.replace(wrong, right)
        return {"text": out, "rawText": cleaned, "corrections": []}
    return res


class LocalRealtimeASR:
    def __init__(self):
        self.state_lock = threading.Lock()
        self.sv_lock = threading.Lock()
        self.whisper_lock = threading.Lock()
        self.sv_recognizer = None
        self.whisper_model = None
        self.sv_dir = MODELS_DIR / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17"
        self.model_path = self.sv_dir / "model.int8.onnx"
        self.tokens_path = self.sv_dir / "tokens.txt"
        self.whisper_local_dir = MODELS_DIR / "faster-whisper-small"
        self.whisper_dir = MODELS_DIR / "whisper-cache"
        self.sv_ready = False
        self.whisper_ready = False
        self.load_error = ""
        self.recording = False
        self.active_session_id = 0
        self.stop_event = threading.Event()
        self.worker = None
        self.infer_worker = None
        self.infer_q = queue.Queue(maxsize=8)
        self.subscribers = []
        self.sub_lock = threading.Lock()
        self.active_device_name = ""
        self.active_engine = "whisper"
        self.probing = False
        self.last_used_ts = 0.0
        self.current_utt_id = 0
        self.utt_empty_infers = {}
        self.utt_has_text = set()
        self.speech_active = False
        self.discard_current_event = threading.Event()
        self.discarded_utt_ids = set()  # 存放 (sid, utt_id) 二元组，不随重开麦清空，彻底杜绝跨会话幽灵穿透
        self.rolling_context = ""

    @property
    def ready(self):
        return self.whisper_ready or self.sv_ready

    def _has_whisper_cache(self):
        try:
            if (self.whisper_local_dir / "model.bin").exists():
                return True
            return any(self.whisper_dir.rglob("model.bin"))
        except Exception:
            return False

    def check_available(self):
        # 零内存开销探测：用 importlib.util.find_spec 代替提前 import numpy/ctranslate2/onnxruntime
        # 避免待机阶段白白加载 ~130MB 工作集与 ~850MB 虚拟内存，真正兼容非高配电脑
        has_sv = False
        has_whisper = False
        if not importlib.util.find_spec("sounddevice") or not importlib.util.find_spec("numpy"):
            return False, "音频采集库未就绪（缺少 sounddevice / numpy）"
        if importlib.util.find_spec("faster_whisper"):
            has_whisper = True
        if importlib.util.find_spec("sherpa_onnx") and self.model_path.exists() and self.tokens_path.exists():
            has_sv = True
        if has_whisper and has_sv:
            w_tag = "已缓存" if (self.whisper_ready or self._has_whisper_cache()) else "首次使用自动缓存"
            return True, f"双引擎就绪（仅中英文）：Faster-Whisper Small ({w_tag}) + SenseVoiceSmall (极速)"
        if has_whisper:
            return True, "Faster-Whisper Small (仅中英双语高精)"
        if has_sv:
            return True, "SenseVoiceSmall (仅中英双语极速)"
        return False, "本地语音模型缺失"

    def _adaptive_threads(self) -> int:
        # 低配电脑友好：保留一半 CPU 核心给前台桌面与浏览器，避免开麦卡顿
        return max(2, min(4, (os.cpu_count() or 4) // 2))

    def ensure_sensevoice(self):
        with self.sv_lock:
            self.last_used_ts = time.time()
            if self.sv_ready and self.sv_recognizer is not None:
                return True, ""
            try:
                import sherpa_onnx
                self.sv_recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(self.model_path),
                    tokens=str(self.tokens_path),
                    num_threads=self._adaptive_threads(),
                    language="zh",
                    use_itn=True,
                    debug=False
                )
                self.sv_ready = True
                return True, ""
            except Exception as e:
                self.load_error = f"加载 SenseVoiceSmall 失败: {e}"
                append_asr_log(self.load_error)
                return False, self.load_error

    def ensure_whisper(self):
        with self.whisper_lock:
            self.last_used_ts = time.time()
            if self.whisper_ready and self.whisper_model is not None:
                return True, ""
            try:
                from faster_whisper import WhisperModel
                if (self.whisper_local_dir / "model.bin").exists():
                    self.whisper_model = WhisperModel(
                        str(self.whisper_local_dir),
                        device="cpu",
                        compute_type="int8",
                        cpu_threads=self._adaptive_threads(),
                        local_files_only=True
                    )
                else:
                    self.whisper_dir.mkdir(parents=True, exist_ok=True)
                    self.whisper_model = WhisperModel(
                        "small",
                        device="cpu",
                        compute_type="int8",
                        cpu_threads=self._adaptive_threads(),
                        download_root=str(self.whisper_dir)
                    )
                self.whisper_ready = True
                return True, ""
            except Exception as e:
                self.load_error = f"加载 Faster-Whisper 失败: {e}"
                append_asr_log(self.load_error)
                return False, self.load_error

    def _can_unload_now(self, idle_sec: float) -> bool:
        with self.state_lock:
            if self.recording or self.probing:
                return False
            if not self.infer_q.empty():
                return False
            if self.last_used_ts <= 0 or (time.time() - self.last_used_ts) < idle_sec:
                return False
            return True

    def unload_idle_models(self, idle_sec: float = 300.0):
        """低内存省电回收：锁内二次复核录音/推理队列状态，确保零 NoneType 并发竞态"""
        if not self.whisper_ready and not self.sv_ready:
            return False
        if not self._can_unload_now(idle_sec):
            return False
        released = False
        with self.whisper_lock:
            if self.whisper_model is not None and self._can_unload_now(idle_sec):
                self.whisper_model = None
                self.whisper_ready = False
                released = True
        with self.sv_lock:
            if self.sv_recognizer is not None and self._can_unload_now(idle_sec):
                self.sv_recognizer = None
                self.sv_ready = False
                released = True
        if released:
            gc.collect()
            append_asr_log("lowMemoryMode: idle ASR models unloaded to free RAM")
        return released

    def ensure_loaded(self, engine="whisper"):
        if engine == "whisper":
            if not self.whisper_ready and not self._has_whisper_cache():
                threading.Thread(target=self.ensure_whisper, daemon=True).start()
                ok_sv, _ = self.ensure_sensevoice()
                if ok_sv:
                    return True, "local"
            ok, err = self.ensure_whisper()
            if ok:
                return True, "whisper"
            ok2, err2 = self.ensure_sensevoice()
            if ok2:
                return True, "local"
            return False, err or err2
        ok, err = self.ensure_sensevoice()
        if ok:
            return True, "local"
        return False, err

    def list_input_devices(self, force_refresh: bool = False):
        now = time.time()
        cache = getattr(self, "_dev_cache", None)
        cache_ts = getattr(self, "_dev_cache_ts", 0.0)
        if not force_refresh and cache is not None and (now - cache_ts) < 15.0:
            return list(cache)

        sd_lock = getattr(self, "_sd_enum_lock", None)
        if sd_lock is None:
            sd_lock = threading.Lock()
            self._sd_enum_lock = sd_lock

        box = {"done": False, "result": None}

        def _worker():
            with sd_lock:
                try:
                    import sounddevice as sd
                    devices = sd.query_devices()
                    default_in = sd.default.device[0] if sd.default.device else -1
                    hostapis = sd.query_hostapis()
                    result = []
                    seen_names = set()
                    for idx, dev in enumerate(devices):
                        if dev.get("max_input_channels", 0) <= 0:
                            continue
                        host_name = hostapis[dev["hostapi"]]["name"] if dev["hostapi"] < len(hostapis) else ""
                        if host_name and not any(k in host_name.upper() for k in ("WASAPI", "MME", "DIRECTSOUND")):
                            continue
                        name = dev["name"].strip()
                        key = name.lower()
                        if key in seen_names:
                            continue
                        seen_names.add(key)
                        is_virtual = any(v in key for v in ("virtual", "todesk", "yy ai", "stereo mix", "立体声混音", "cable"))
                        result.append({
                            "index": idx,
                            "name": name,
                            "hostapi": host_name,
                            "isDefault": idx == default_in,
                            "isVirtual": is_virtual
                        })
                    box["result"] = result
                except Exception as ex:
                    append_asr_log(f"枚举音频输入设备失败: {ex}")
                    box["result"] = []
                finally:
                    box["done"] = True

        t = threading.Thread(target=_worker, daemon=True)
        t.start()
        t.join(timeout=2.5)
        if box["done"] and box["result"] is not None:
            self._dev_cache = box["result"]
            self._dev_cache_ts = time.time()
            return list(box["result"])
        append_asr_log("枚举音频输入设备超时(>2.5s)，返回缓存列表以防止阻塞。")
        return list(cache) if cache is not None else []

    def pick_best_device(self, preferred_index: int):
        devices = self.list_input_devices()
        if not devices:
            return None, "系统默认麦克风"
        if preferred_index is not None and preferred_index >= 0:
            for d in devices:
                if d["index"] == preferred_index:
                    return d["index"], d["name"]
        for d in devices:
            if d["isDefault"] and not d["isVirtual"]:
                return d["index"], d["name"]
        for d in devices:
            if not d["isVirtual"]:
                return d["index"], d["name"]
        return devices[0]["index"], devices[0]["name"]

    def subscribe(self):
        q = queue.Queue(maxsize=120)
        with self.sub_lock:
            if len(self.subscribers) >= 16:
                old = self.subscribers.pop(0)
                try:
                    old.put_nowait(None)
                except Exception:
                    pass
            self.subscribers.append(q)
        return q

    def unsubscribe(self, q):
        with self.sub_lock:
            if q in self.subscribers:
                self.subscribers.remove(q)

    def broadcast(self, event_type: str, payload: dict):
        msg = {"type": event_type, **payload}
        is_low_priority = (event_type == "level")
        with self.sub_lock:
            dead = []
            for q in self.subscribers:
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    if is_low_priority:
                        continue
                    try:
                        q.get_nowait()
                        q.put_nowait(msg)
                    except Exception:
                        dead.append(q)
            for d in dead:
                if d in self.subscribers:
                    self.subscribers.remove(d)

    def close_all_subscribers(self):
        with self.sub_lock:
            for q in list(self.subscribers):
                try:
                    q.put_nowait(None)
                except queue.Full:
                    try:
                        q.get_nowait()
                        q.put_nowait(None)
                    except Exception:
                        pass

    def decode_samples(self, samples_16k, engine="whisper", is_final=False, rolling_context=""):
        if engine == "whisper" and self.whisper_ready and (is_final or not self.sv_ready):
            hotwords_str, prompt_str = glossary_manager.build_whisper_bias(TECH_HOTWORD_PROMPT)
            kwargs = {
                "language": "zh",
                "beam_size": 1 if not is_final else 2,
                "vad_filter": True,
                "vad_parameters": {"min_silence_duration_ms": 500, "speech_pad_ms": 240},
                "initial_prompt": prompt_str,
                "condition_on_previous_text": False
            }
            if hotwords_str:
                kwargs["hotwords"] = hotwords_str
            with self.whisper_lock:
                if self.whisper_model is None:
                    return {"text": "", "rawText": "", "corrections": []}
                self.last_used_ts = time.time()
                segments, _ = self.whisper_model.transcribe(samples_16k, **kwargs)
                txt = "".join(seg.text for seg in segments).strip()
            return polish_and_correct_transcript(txt, rolling_context=rolling_context, commit_hits=False)
        if self.sv_ready and self.sv_recognizer is not None:
            with self.sv_lock:
                if self.sv_recognizer is None:
                    return {"text": "", "rawText": "", "corrections": []}
                self.last_used_ts = time.time()
                stream = self.sv_recognizer.create_stream()
                stream.accept_waveform(16000, samples_16k)
                self.sv_recognizer.decode_stream(stream)
                raw_txt = stream.result.text or ""
            return polish_and_correct_transcript(raw_txt, rolling_context=rolling_context, commit_hits=False)
        return {"text": "", "rawText": "", "corrections": []}

    def _enqueue_infer(self, sid: int, utt_id: int, samples, engine: str, is_final: bool):
        item = (sid, utt_id, samples, engine, is_final)
        try:
            self.infer_q.put_nowait(item)
        except queue.Full:
            try:
                old = self.infer_q.get_nowait()
                if old[4] and not is_final:
                    self.infer_q.put_nowait(old)
                    return
                self.infer_q.put_nowait(item)
            except Exception:
                pass

    def _ensure_infer_worker(self):
        if self.infer_worker is not None and self.infer_worker.is_alive():
            return
        self.infer_worker = threading.Thread(target=self._infer_loop, daemon=True)
        self.infer_worker.start()

    def _infer_loop(self):
        last_partial_by_sid = {}
        while True:
            sid, utt_id, samples, engine, is_final = self.infer_q.get()
            if samples is None:
                continue
            with self.state_lock:
                if (sid, utt_id) in self.discarded_utt_ids:
                    continue
                ctx_snapshot = self.rolling_context
            if not is_final and sid != self.active_session_id:
                continue
            try:
                res = self.decode_samples(samples, engine=engine, is_final=is_final, rolling_context=ctx_snapshot)
            except Exception as e:
                append_asr_log(f"decode error: {e}")
                continue
            text = (res or {}).get("text", "")
            raw_text = (res or {}).get("rawText", text)
            corrections = (res or {}).get("corrections") or []
            if text:
                should_broadcast_final = False
                should_broadcast_partial = False
                with self.state_lock:
                    # 原子终检：推理期间或即将提交前若 (sid, utt_id) 被丢弃，立即拦截不计数、不污染上下文、不广播
                    if (sid, utt_id) in self.discarded_utt_ids:
                        last_partial_by_sid.pop(sid, None)
                        continue
                    if sid != self.active_session_id and not is_final:
                        continue
                    self.utt_has_text.add(utt_id)
                    self.utt_empty_infers.pop(utt_id, None)
                    if len(self.utt_has_text) > 32:
                        self.utt_has_text.clear()
                        self.utt_has_text.add(utt_id)
                    if is_final:
                        if sid == self.active_session_id or sid == self.active_session_id - 1:
                            self.rolling_context = (self.rolling_context + " " + text).strip()[-240:]
                            should_broadcast_final = True
                        last_partial_by_sid.pop(sid, None)
                    elif text != last_partial_by_sid.get(sid):
                        last_partial_by_sid[sid] = text
                        should_broadcast_partial = True

                if should_broadcast_final:
                    if corrections:
                        glossary_manager.bump_hit_counts([c["termId"] for c in corrections if c.get("termId")])
                    try:
                        habit_manager.enqueue(text, raw_text=raw_text, source_kind="voice", session_id=f"asr_{sid}")
                    except Exception:
                        pass
                    self.broadcast("final", {
                        "text": text,
                        "rawText": raw_text,
                        "corrections": corrections,
                        "sid": sid,
                        "uttId": utt_id
                    })
                elif should_broadcast_partial:
                    self.broadcast("partial", {
                        "text": text,
                        "rawText": raw_text,
                        "corrections": corrections,
                        "sid": sid,
                        "uttId": utt_id
                    })
            elif not is_final:
                with self.state_lock:
                    if (sid, utt_id) not in self.discarded_utt_ids and utt_id not in self.utt_has_text:
                        self.utt_empty_infers[utt_id] = self.utt_empty_infers.get(utt_id, 0) + 1

    def start(self, preferred_device: int = -1, engine: str = "whisper"):
        # 先在 state_lock 下预占位，再于锁外加载模型（彻底消除 state_lock <-> whisper_lock/sv_lock 的 AB-BA 线程死锁）
        with self.state_lock:
            if self.probing:
                return {"ok": False, "message": "正在进行麦克风试音检测，请稍候 2 秒再开麦。"}
            if self.worker is not None and self.worker.is_alive():
                if self.recording and not self.stop_event.is_set():
                    return {"ok": True, "device": self.active_device_name, "engine": self.active_engine, "already": True}
                return {"ok": False, "message": "上一轮录音正在结束，请稍后再试。"}
            if getattr(self, "_starting", False):
                return {"ok": False, "message": "语音引擎正在初始化，请稍候…"}
            self._starting = True
            self.last_used_ts = time.time()

        try:
            if engine == "whisper" and not self.sv_ready and self.model_path.exists():
                self.ensure_sensevoice()
            ok, real_engine = self.ensure_loaded(engine)
            if not ok:
                return {"ok": False, "message": real_engine}
            self._ensure_infer_worker()
            dev_idx, dev_name = self.pick_best_device(preferred_device)

            with self.state_lock:
                self.active_engine = real_engine
                self.active_device_name = dev_name
                self.active_session_id += 2
                sid = self.active_session_id
                self.utt_empty_infers.clear()
                self.utt_has_text.clear()
                self.speech_active = False
                self.discard_current_event.clear()
                self.rolling_context = ""
                self.stop_event.clear()
                self.recording = True
                self.last_used_ts = time.time()
                self.worker = threading.Thread(target=self._record_loop, args=(sid, dev_idx, dev_name, real_engine), daemon=True)
                self.worker.start()
                return {"ok": True, "device": dev_name, "engine": real_engine, "sid": sid}
        finally:
            with self.state_lock:
                self._starting = False

    def discard_current(self):
        """整句丢弃（句子未说完态）：按 (sid, utt_id) 拉黑当前句；仅当实际处于收音中时清空采集缓冲，不误清静默预缓冲"""
        with self.state_lock:
            cur_utt = self.current_utt_id
            sid = self.active_session_id
            if cur_utt > 0:
                self.discarded_utt_ids.add((sid, cur_utt))
                if len(self.discarded_utt_ids) > 64:
                    keep = sorted(self.discarded_utt_ids)[-48:]
                    self.discarded_utt_ids = set(keep)
            self.current_utt_id += 1
            if self.speech_active:
                self.discard_current_event.set()
            was_recording = bool(self.recording)
        if was_recording:
            self.broadcast("discarded", {"uttId": cur_utt, "sid": sid})
        append_asr_log(f"discard_current sid={sid} discarded_utt={cur_utt} recording={was_recording}")
        return {"ok": True, "discardedUttId": cur_utt, "sid": sid, "recording": was_recording}

    def stop(self):
        with self.state_lock:
            if not self.recording and not (self.worker and self.worker.is_alive()):
                return {"ok": True}
            self.stop_event.set()
            w = self.worker
        if w and w.is_alive():
            w.join(timeout=3.0)
        with self.state_lock:
            if not (w and w.is_alive()):
                self.recording = False
            self.active_session_id += 1
        return {"ok": True}

    def probe_microphone(self, preferred_device: int = -1, duration_sec: float = 2.0):
        """纯只读麦克风试音检测（不写入任何文件，与实时录音双向互斥，使用局部 InputStream 防止冲突）"""
        with self.state_lock:
            if self.recording or (self.worker is not None and self.worker.is_alive()):
                return {"ok": False, "message": "当前正在实时录音，请先停止录音后再试音。"}
            if self.probing:
                return {"ok": False, "message": "已有试音正在进行，请稍候。"}
            self.probing = True
        try:
            import numpy as np
            import sounddevice as sd
            sr = 16000
            block_size = 1600
            dev_idx, dev_name = self.pick_best_device(preferred_device)
            try:
                dur = max(0.8, min(3.5, float(duration_sec if duration_sec is not None else 2.0)))
            except (ValueError, TypeError):
                dur = 2.0
            target_blocks = max(5, int(round(dur * sr / block_size)))
            chunks = []
            with sd.InputStream(
                samplerate=sr,
                channels=1,
                dtype="float32",
                blocksize=block_size,
                device=dev_idx
            ) as stream:
                for _ in range(target_blocks):
                    data, _overflow = stream.read(block_size)
                    if data is not None and len(data) > 0:
                        chunks.append(data[:, 0].copy())
            if not chunks:
                return {"ok": False, "message": f"未从设备「{dev_name}」采集到任何音频样本，请检查系统麦克风权限。"}
            x = np.concatenate(chunks)
            if len(x) == 0:
                return {"ok": False, "message": f"设备「{dev_name}」返回空音频流。"}
            n = max(1, len(x) // block_size)
            bars = []
            rms_vals = []
            for i in range(n):
                seg = x[i * block_size:(i + 1) * block_size]
                if len(seg) == 0:
                    continue
                r = float(np.sqrt(np.mean(seg * seg)))
                rms_vals.append(r)
                bars.append(round(min(1.0, (r / 0.035) ** 0.55), 3))
            if not rms_vals:
                return {"ok": False, "message": f"设备「{dev_name}」有效采样不足。"}
            noise_est = float(np.percentile(rms_vals, 20))
            peak_rms = float(max(rms_vals))
            start_t = max(0.0018, min(0.0085, noise_est * 4.5))
            heard = peak_rms >= start_t
            return {
                "ok": True,
                "device": dev_name,
                "noiseFloor": round(noise_est, 5),
                "peakRms": round(peak_rms, 5),
                "threshold": round(start_t, 5),
                "heardSpeech": heard,
                "bars": bars,
                "message": (f"收音正常！峰值 {peak_rms:.4f}，已清晰超过自适应门限 {start_t:.4f}。" if heard
                            else f"环境安静（底噪 {noise_est:.5f}，门限 {start_t:.4f}），试音时请正常说一句话测试峰值。")
            }
        except Exception as e:
            return {"ok": False, "message": f"麦克风试音失败：{e}"}
        finally:
            with self.state_lock:
                self.probing = False

    def _record_loop(self, sid, dev_idx, dev_name, engine):
        import numpy as np
        import sounddevice as sd

        sample_rate = 16000
        block_size = 1600  # 每块 0.1 秒
        audio_q = queue.Queue(maxsize=40)

        def audio_callback(indata, frames, time_info, status):
            # 严禁在 PortAudio 实时回调线程执行磁盘 IO 或获取日志锁，防音频溢出/驱动卡死
            if self.stop_event.is_set():
                return
            arr = indata[:, 0].copy()
            try:
                audio_q.put_nowait(arr)
            except queue.Full:
                try:
                    audio_q.get_nowait()
                    audio_q.put_nowait(arr)
                except Exception:
                    pass

        append_asr_log(f"start sid={sid} device={dev_idx} ({dev_name}) engine={engine}")
        self.broadcast("state", {"recording": True, "device": dev_name, "engine": engine, "sid": sid})

        utterance_chunks = []
        preroll_chunks = collections.deque(maxlen=6)   # 0.6s 预缓冲，彻底防吞首字
        all_rms_window = collections.deque(maxlen=100) # 10s 低百分位底噪估计窗口
        noise_floor = 0.00018
        speech_started = False
        utt_id = 0
        silence_blocks = 0
        last_infer_time = 0.0
        max_utterance_samples = sample_rate * 14  # 14s 分段定稿，彻底解决长句卡顿延迟
        end_silence_blocks = 9  # 0.9s 自然停顿即干脆定稿，跟手流畅

        try:
            with sd.InputStream(
                samplerate=sample_rate,
                channels=1,
                dtype="float32",
                blocksize=block_size,
                device=dev_idx,
                callback=audio_callback
            ):
                block_idx = 0
                while not self.stop_event.is_set():
                    if self.discard_current_event.is_set():
                        self.discard_current_event.clear()
                        utterance_chunks = []
                        preroll_chunks.clear()
                        speech_started = False
                        with self.state_lock:
                            self.speech_active = False
                        silence_blocks = 0
                        last_infer_time = time.time()
                        continue
                    try:
                        chunk = audio_q.get(timeout=0.1)
                    except queue.Empty:
                        continue

                    block_idx += 1
                    rms = float(np.sqrt(np.mean(chunk * chunk)))
                    cur_start_t = max(0.0010, min(0.0042, noise_floor * 2.8))
                    # 仅纳入低于当前起音门限 1.5 倍的安静块，绝不因连续说话把底噪估计抬高
                    if rms < cur_start_t * 1.5 or len(all_rms_window) < 8:
                        all_rms_window.append(rms)

                    if block_idx % 5 == 0 and len(all_rms_window) >= 5:
                        p10 = float(np.percentile(all_rms_window, 10))
                        # 底噪封顶 0.0015，确保轻声细语也清晰触发，绝不“听不见说话”
                        noise_floor = max(0.00005, min(0.0015, noise_floor * 0.70 + p10 * 0.30))

                    start_thresh = max(0.0010, min(0.0042, noise_floor * 2.8))
                    keep_thresh = max(0.0005, min(0.0024, noise_floor * 1.6))

                    visual_level = 0.0 if rms <= noise_floor * 1.25 else min(1.0, (rms / max(0.018, start_thresh * 7.5)) ** 0.55)
                    thresh_norm = min(0.92, max(0.08, (start_thresh / max(0.018, start_thresh * 7.5)) ** 0.55))
                    # 8 频段轻量能量近似（供前端 8 柱实时声波频谱可视化）
                    sub_len = max(1, len(chunk) // 8)
                    bands = []
                    for bi in range(8):
                        sub = chunk[bi * sub_len:(bi + 1) * sub_len]
                        br = float(np.sqrt(np.mean(sub * sub)))
                        bands.append(round(min(1.0, (br / max(0.018, start_thresh * 7.0)) ** 0.55), 3))
                    self.broadcast("level", {
                        "level": round(visual_level, 3),
                        "pct": int(round(visual_level * 100)),
                        "rms": round(rms, 5),
                        "noiseFloor": round(noise_floor, 5),
                        "threshold": round(start_thresh, 5),
                        "thresholdNorm": round(thresh_norm, 3),
                        "active": bool(speech_started),
                        "bands": bands
                    })

                    now = time.time()
                    if not speech_started:
                        preroll_chunks.append(chunk)
                        if rms >= start_thresh:
                            speech_started = True
                            with self.state_lock:
                                self.speech_active = True
                                self.current_utt_id += 1
                                utt_id = self.current_utt_id
                            silence_blocks = 0
                            utterance_chunks.extend(preroll_chunks)
                            preroll_chunks.clear()
                        continue

                    utterance_chunks.append(chunk)
                    if rms >= keep_thresh:
                        silence_blocks = 0
                    else:
                        silence_blocks += 1

                    total_samples = sum(len(c) for c in utterance_chunks)

                    # 纯噪防死循环护栏：连续 >=4 次空结果时仅丢弃本段无效缓冲，绝不抬高 noise_floor 把麦克风变聋
                    with self.state_lock:
                        empty_cnt = self.utt_empty_infers.get(utt_id, 0)
                        has_txt = utt_id in self.utt_has_text
                    if empty_cnt >= 4 and not has_txt:
                        utterance_chunks = []
                        preroll_chunks.clear()
                        speech_started = False
                        with self.state_lock:
                            self.speech_active = False
                        silence_blocks = 0
                        continue

                    if silence_blocks >= end_silence_blocks or total_samples >= max_utterance_samples:
                        merged = np.concatenate(utterance_chunks)
                        if len(merged) >= int(sample_rate * 0.25):
                            self._enqueue_infer(sid, utt_id, merged, engine, True)
                        utterance_chunks = []
                        preroll_chunks.clear()
                        speech_started = False
                        with self.state_lock:
                            self.speech_active = False
                        silence_blocks = 0
                        last_infer_time = now
                        continue

                    if now - last_infer_time >= 0.28 and total_samples >= int(sample_rate * 0.28):
                        merged = np.concatenate(utterance_chunks)
                        self._enqueue_infer(sid, utt_id, merged, engine, False)
                        last_infer_time = now

            if utterance_chunks and not self.discard_current_event.is_set():
                with self.state_lock:
                    was_discarded = ((sid, utt_id) in self.discarded_utt_ids)
                if not was_discarded:
                    merged = np.concatenate(utterance_chunks)
                    if len(merged) >= int(sample_rate * 0.20):
                        self._enqueue_infer(sid, utt_id, merged, engine, True)
        except Exception as e:
            append_asr_log(f"record_loop error sid={sid}: {e}")
            self.broadcast("error", {"message": f"麦克风采集异常：{e}"})
        finally:
            append_asr_log(f"stop sid={sid} device={dev_name}")
            with self.state_lock:
                is_current = (sid == self.active_session_id)
                if is_current:
                    self.recording = False
                    self.speech_active = False
            if is_current:
                self.broadcast("state", {"recording": False, "device": dev_name, "sid": sid})


asr_engine = LocalRealtimeASR()
habit_manager = HabitManager(
    HABIT_STATS_FILE,
    atomic_write_text,
    glossary_manager,
    snippets_manager,
    history_loader=load_history,
    corrupt_backup=_backup_corrupt_file,
)

MIME_MAP = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".exe": "application/octet-stream"
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        return

    def _allowed_hosts(self):
        p = server_ref["port"]
        return {f"127.0.0.1:{p}", f"localhost:{p}", "127.0.0.1", "localhost"}

    def _check_security(self, is_write=False, require_json=False):
        hosts = self.headers.get_all("Host") or []
        if len(hosts) != 1:
            self.send_json(403, {"ok": False, "message": "Forbidden Host"})
            return False
        host = hosts[0].strip().lower()
        if host not in self._allowed_hosts():
            self.send_json(403, {"ok": False, "message": "Forbidden Host"})
            return False
        sec_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if sec_site == "cross-site":
            self.send_json(403, {"ok": False, "message": "Forbidden Cross-Site Request"})
            return False
        if is_write:
            origin = (self.headers.get("Origin") or "").strip().lower()
            p = server_ref["port"]
            allowed_origins = {f"http://127.0.0.1:{p}", f"http://localhost:{p}"}
            if origin and origin not in allowed_origins:
                self.send_json(403, {"ok": False, "message": "Forbidden Origin"})
                return False
            if require_json:
                ctype = (self.headers.get("Content-Type") or "").lower()
                if "application/json" not in ctype:
                    self.send_json(415, {"ok": False, "message": "Content-Type must be application/json"})
                    return False
        return True

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            raise ValueError("Invalid Content-Length")
        if length < 0 or length > MAX_JSON_BODY_BYTES:
            raise ValueError("Payload too large")
        if length == 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        if not raw.strip():
            return {}
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError("JSON body must be an object")
        return parsed

    def do_GET(self):
        if not self._check_security(is_write=False):
            return
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)

        if path == "/api/status":
            s = load_settings(include_secrets=True)
            prov, key, _, model = get_active_credentials(s)
            asr_ok, asr_msg = asr_engine.check_available()
            gl_snap = glossary_manager.snapshot()
            presets_out = dict(PRESET_MODELS)
            if isinstance(s.get("customModelsCache"), list) and s["customModelsCache"]:
                presets_out["custom"] = s["customModelsCache"]
            self.send_json(200, {
                "ok": True,
                "version": APP_VERSION,
                "edition": f"{APP_VERSION}-win",
                "isInstalledEdition": update_manager.is_installed_edition,
                "provider": prov,
                "providerLabel": PROVIDER_SPEC.get(prov, PROVIDER_SPEC["deepseek"])[5],
                "hasApiKey": bool(key),
                "model": model,
                "presets": presets_out,
                "asrAvailable": asr_ok,
                "asrModelName": asr_msg,
                "asrLoaded": asr_engine.ready,
                "asrRecording": asr_engine.recording,
                "lowMemoryMode": bool(s.get("lowMemoryMode", True)),
                "glossaryEnabled": bool(gl_snap.get("enabled", True)),
                "glossaryCount": len(gl_snap.get("entries") or []),
                "snippetsCount": len(snippets_manager.snapshot().get("entries") or []),
                "pendingHabitsCount": int(habit_manager.get_suggestions(False).get("pendingCount") or 0),
                "dataDir": str(DATA_DIR)
            })
            return

        if path == "/api/guide/models":
            self.send_json(200, {"ok": True, **load_model_guide()})
            return

        if path == "/api/snippets":
            self.send_json(200, {"ok": True, **snippets_manager.snapshot()})
            return

        if path == "/api/habits/suggestions":
            qs = urllib.parse.parse_qs(parsed.query)
            proactive = (qs.get("proactive") or ["1"])[0] != "0"
            self.send_json(200, habit_manager.get_suggestions(include_proactive_flag=proactive))
            return

        if path == "/api/packs/check":
            res = check_remote_packs()
            self.send_json(200 if res.get("ok") else 502, res)
            return

        if path == "/api/packs/export":
            qs = urllib.parse.parse_qs(parsed.query)
            target = (qs.get("target") or ["glossary"])[0].lower()
            fmt = (qs.get("format") or ["json"])[0].lower()
            if target == "snippets":
                ctype, fname, raw_b = snippets_manager.export_pack(fmt)
            else:
                ctype, fname, raw_b = glossary_manager.export_pack(fmt)
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
            self.send_header("Content-Length", str(len(raw_b)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw_b)
            return

        if path == "/api/update/status":
            self.send_json(200, {"ok": True, **update_manager.status()})
            return

        if path == "/api/update/check":
            res = update_manager.check_for_updates()
            self.send_json(200, {"ok": res.get("state") != "error", **res})
            return

        if path == "/api/glossary":
            self.send_json(200, glossary_manager.snapshot())
            return

        if path == "/api/analytics":
            self.send_json(200, compute_analytics())
            return

        if path == "/api/settings":
            # 脱敏返回，绝不回吐明文 API Key
            self.send_json(200, load_settings(include_secrets=False))
            return

        if path == "/api/audio/devices":
            self.send_json(200, {"devices": asr_engine.list_input_devices()})
            return

        if path == "/api/history":
            self.send_json(200, {"items": load_history()})
            return

        if path == "/api/history/export":
            qs = urllib.parse.parse_qs(parsed.query)
            fmt = (qs.get("format") or ["md"])[0].lower()
            if fmt == "json":
                raw_json = json.dumps({"exportedAt": time.strftime("%Y-%m-%d %H:%M:%S"), "items": load_history()}, ensure_ascii=False, indent=2).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="prompt-mythmaker-history.json"')
                self.send_header("Content-Length", str(len(raw_json)))
                self.end_headers()
                self.wfile.write(raw_json)
                return
            md = export_history_markdown().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/markdown; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="prompt-mythmaker-history.md"')
            self.send_header("Content-Length", str(len(md)))
            self.end_headers()
            self.wfile.write(md)
            return

        if path == "/api/asr/stream":
            # 强制关闭 HTTP/1.1 Keep-Alive 复用并加写超时，防止 SSE 断开后滞留线程或写阻塞
            self.close_connection = True
            try:
                self.connection.settimeout(5.0)
            except Exception:
                pass
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            q = asr_engine.subscribe()
            try:
                hello = json.dumps({"type": "hello", "recording": asr_engine.recording}, ensure_ascii=False)
                self.wfile.write(f"data: {hello}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                        if msg is None:
                            break
                        line = f"data: {json.dumps(msg, ensure_ascii=False)}\n\n"
                        self.wfile.write(line.encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                asr_engine.unsubscribe(q)
            return

        if path in ("", "/"):
            path = "/index.html"
        root_resolved = ROOT_DIR.resolve()
        rel = path.lstrip("/").replace("/", os.sep)
        full = (root_resolved / rel).resolve()
        if not full.is_relative_to(root_resolved):
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        norm_rel = full.relative_to(root_resolved).as_posix()
        allowed_top = (
            "index.html", "css/", "js/", "assets/", "tests/", "showcase/", "knowledge/", "packs/",
            "dist/PromptMythmaker-Setup-v7.0.0-win64.exe", "dist/SHA256.txt", "dist/安装与使用说明.md"
        )
        if not any(norm_rel == p or norm_rel.startswith(p) for p in allowed_top):
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if not full.is_file():
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        ext = full.suffix.lower()
        file_size = full.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", MIME_MAP.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(file_size))
        if ext == ".exe":
            self.send_header("Content-Disposition", f'attachment; filename="{full.name}"')
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        # 分块流式传输大文件（如 646MB 安装包），捕获客户端中途断开防噪音堆栈
        try:
            with full.open("rb") as fp:
                while True:
                    chunk = fp.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)

        if path == "/api/shutdown":
            if not self._check_security(is_write=True, require_json=False):
                return
            self.send_json(200, {"ok": True})
            def _stop_later():
                asr_engine.stop()
                asr_engine.close_all_subscribers()
                srv = server_ref.get("server")
                if srv:
                    srv.shutdown()
            threading.Thread(target=_stop_later, daemon=True).start()
            return

        if path == "/api/packs/sync":
            if not self._check_security(is_write=True, require_json=False):
                return
            res = sync_remote_packs()
            self.send_json(200 if res.get("ok") else 502, res)
            return

        if path in ("/api/asr/stop", "/api/asr/discard", "/api/history/clear", "/api/update/download", "/api/update/cancel", "/api/update/install"):
            if not self._check_security(is_write=True, require_json=False):
                return
            if path == "/api/asr/stop":
                self.send_json(200, asr_engine.stop())
            elif path == "/api/asr/discard":
                self.send_json(200, asr_engine.discard_current())
            elif path == "/api/update/download":
                res = update_manager.start_download()
                self.send_json(200 if res.get("state") != "error" else 400, {"ok": res.get("state") != "error", **res})
            elif path == "/api/update/cancel":
                res = update_manager.cancel_download(delete_partial=False)
                self.send_json(res.get("code", 200), res)
            elif path == "/api/update/install":
                if asr_engine.recording:
                    asr_engine.stop()
                res = update_manager.prepare_and_launch_install(dry_run=False)
                self.send_json(200 if res.get("ok") else 400, res)
                if res.get("ok") and res.get("installing"):
                    def _exit_for_update():
                        time.sleep(0.45)
                        asr_engine.stop()
                        asr_engine.close_all_subscribers()
                        srv = server_ref.get("server")
                        if srv:
                            srv.shutdown()
                    threading.Thread(target=_exit_for_update, daemon=True).start()
            else:
                save_history([])
                self.send_json(200, {"ok": True})
            return

        if not self._check_security(is_write=True, require_json=True):
            return
        try:
            body = self.read_json()
        except Exception as e:
            self.send_json(400, {"ok": False, "message": f"请求格式无效：{e}"})
            return

        if path == "/api/settings":
            try:
                self.send_json(200, save_settings(body))
            except ValueError as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            return

        if path == "/api/online/models":
            res = fetch_remote_models(body)
            self.send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/online/test":
            res = test_online_connection(body)
            self.send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/online/translate":
            user_input = str(body.get("input") or "")
            if not user_input.strip():
                self.send_json(400, {"ok": False, "message": "输入内容为空。"})
                return
            is_retranslate = bool(body.get("isRetranslate", False))
            try:
                retranslate_count = max(0, min(20, int(body.get("retranslateCount", 0) or 0)))
            except (ValueError, TypeError):
                retranslate_count = 0
            previous_body = str(body.get("previousBody") or "")[:400]
            selected_snippets = body.get("selectedSnippetIds") if isinstance(body.get("selectedSnippetIds"), list) else []
            user_habits = snippets_manager.get_pre_translate_habits(selected_snippets)
            settings = load_settings(include_secrets=True)
            try:
                out = call_online_llm(
                    user_input, settings, timeout_sec=75,
                    is_retranslate=is_retranslate,
                    retranslate_count=retranslate_count,
                    previous_body=previous_body,
                    user_habits=user_habits,
                )
                self.send_json(200, {"ok": True, **out})
            except Exception as e:
                self.send_json(502, {"ok": False, "message": str(e)})
            return

        if path == "/api/snippets":
            try:
                self.send_json(200, {"ok": True, **snippets_manager.save(body)})
            except (ValueError, TypeError) as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            except Exception as e:
                self.send_json(500, {"ok": False, "message": f"保存常用库失败：{e}"})
            return

        if path == "/api/snippets/compose":
            try:
                res = snippets_manager.compose_final_prompt(
                    str(body.get("coreBody") or ""),
                    selected_ids=body.get("selectedIds") if isinstance(body.get("selectedIds"), list) else [],
                    excluded_ids=body.get("excludedIds") if isinstance(body.get("excludedIds"), list) else [],
                    disposition=str(body.get("disposition") or "rewritten"),
                    include_auto=bool(body.get("includeAuto", True)),
                    bump_usage=bool(body.get("bumpUsage", False)),
                )
                self.send_json(200, {"ok": True, **res})
            except Exception as e:
                self.send_json(400, {"ok": False, "message": f"常用库拼装失败：{e}"})
            return

        if path == "/api/packs/import":
            target = str(body.get("target") or "glossary").lower()
            fmt = str(body.get("format") or "json").lower()
            mode = str(body.get("mode") or "merge").lower()
            raw_text = str(body.get("content") or "")
            if not raw_text.strip():
                self.send_json(400, {"ok": False, "message": "导入内容为空。"})
                return
            try:
                if target == "snippets":
                    stat = snippets_manager.import_pack(raw_text, fmt=fmt, mode=mode)
                    self.send_json(200, {"ok": True, "stat": stat, "snippets": snippets_manager.snapshot()})
                else:
                    stat = glossary_manager.import_pack(raw_text, fmt=fmt, mode=mode)
                    self.send_json(200, {"ok": True, "stat": stat, "glossary": glossary_manager.snapshot()})
            except Exception as e:
                self.send_json(400, {"ok": False, "message": f"导入失败：{e}"})
            return

        if path == "/api/habits/action":
            try:
                res = habit_manager.handle_action(body)
                self.send_json(200 if res.get("ok") else 400, res)
            except (ValueError, TypeError) as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            except Exception as e:
                self.send_json(500, {"ok": False, "message": f"处理习惯建议失败：{e}"})
            return

        if path == "/api/habits/shown":
            try:
                habit_manager.mark_proactive_shown(str(body.get("id") or ""))
                self.send_json(200, {"ok": True})
            except Exception as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            return

        if path == "/api/habits/settings":
            try:
                res = habit_manager.update_settings(body)
                self.send_json(200, res)
            except Exception as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            return

        if path == "/api/asr/start":
            settings = load_settings(include_secrets=True)
            raw_dev = body.get("deviceIndex", settings.get("micDeviceIndex", -1))
            try:
                dev_idx = int(raw_dev) if raw_dev is not None else -1
            except (ValueError, TypeError):
                dev_idx = -1
            eng = str(body.get("engine", settings.get("asrEngine", "whisper")))
            res = asr_engine.start(dev_idx, engine=eng)
            self.send_json(200 if res.get("ok") else 503, res)
            return

        if path == "/api/audio/probe":
            settings = load_settings(include_secrets=False)
            raw_dev = body.get("deviceIndex", settings.get("micDeviceIndex", -1))
            try:
                dev_idx = int(raw_dev) if raw_dev is not None else -1
            except (ValueError, TypeError):
                dev_idx = -1
            raw_dur = body.get("durationSec", 2.0)
            try:
                dur = float(raw_dur) if raw_dur is not None else 2.0
            except (ValueError, TypeError):
                dur = 2.0
            res = asr_engine.probe_microphone(dev_idx, dur)
            self.send_json(200 if res.get("ok") else 409, res)
            return

        if path == "/api/glossary":
            try:
                if body.get("reset"):
                    self.send_json(200, {"ok": True, "glossary": glossary_manager.reset_defaults()})
                else:
                    self.send_json(200, {"ok": True, "glossary": glossary_manager.save(body)})
            except ValueError as e:
                self.send_json(400, {"ok": False, "message": str(e)})
            return

        if path == "/api/glossary/test":
            sample_text = str(body.get("text") or "")[:4000]
            rolling_ctx = str(body.get("rollingContext") or "")[:400]
            res = glossary_manager.correct_text(sample_text, rolling_context=rolling_ctx, commit_hits=False)
            self.send_json(200, {"ok": True, **res})
            return

        if path == "/api/glossary/apply":
            sample_text = str(body.get("text") or "")[:4000]
            rolling_ctx = str(body.get("rollingContext") or "")[:400]
            commit_hits = bool(body.get("commitHits", False))
            res = polish_and_correct_transcript(sample_text, rolling_context=rolling_ctx, commit_hits=commit_hits)
            self.send_json(200, {"ok": True, **res})
            return

        if path == "/api/glossary/feedback":
            res = glossary_manager.record_feedback(
                str(body.get("termId") or ""),
                str(body.get("action") or ""),
                str(body.get("word") or "")
            )
            self.send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/history":
            self.send_json(200, {"ok": True, "item": add_history_entry(body)})
            return

        self.send_json(404, {"ok": False, "message": "未知接口"})

    def do_PATCH(self):
        if not self._check_security(is_write=True, require_json=True):
            return
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        if path.startswith("/api/history/"):
            entry_id = path.split("/api/history/", 1)[1]
            try:
                body = self.read_json()
            except Exception as e:
                self.send_json(400, {"ok": False, "message": str(e)})
                return
            updated = update_history_entry(entry_id, body)
            self.send_json(200 if updated else 404, {"ok": bool(updated), "item": updated})
            return
        self.send_json(404, {"ok": False})

    def do_DELETE(self):
        if not self._check_security(is_write=True, require_json=False):
            return
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        if path.startswith("/api/history/"):
            entry_id = path.split("/api/history/", 1)[1]
            ok = delete_history_entry(entry_id)
            self.send_json(200 if ok else 404, {"ok": ok})
            return
        self.send_json(404, {"ok": False})


def prewarm_asr():
    """低内存省电优化：lowMemoryMode 开启时按需懒加载，开机仅占 <60MB RAM，首次开麦秒加载"""
    s = load_settings(include_secrets=False)
    if s.get("lowMemoryMode", True):
        return
    ok, _ = asr_engine.check_available()
    if ok:
        eng = s.get("asrEngine", "whisper")
        if eng == "whisper":
            asr_engine.ensure_whisper()
        else:
            asr_engine.ensure_sensevoice()


def _idle_memory_reaper_loop():
    while True:
        time.sleep(60)
        try:
            s = load_settings(include_secrets=False)
            if s.get("lowMemoryMode", True):
                asr_engine.unload_idle_models(idle_sec=300.0)
        except Exception:
            pass


def main():
    port = 18765
    for i, arg in enumerate(sys.argv):
        if arg == "--port" and i + 1 < len(sys.argv):
            try:
                port = int(sys.argv[i + 1])
            except ValueError:
                port = 18765

    # 启动时将旧版明文 API Key 无痛迁移为 Windows DPAPI 加密原子落盘
    try:
        if SETTINGS_FILE.exists():
            raw_obj = json.loads(SETTINGS_FILE.read_text(encoding="utf-8-sig"))
            if isinstance(raw_obj, dict) and any(
                isinstance(raw_obj.get(kf), str) and raw_obj.get(kf) and not raw_obj.get(kf).startswith("dpapi:")
                for kf in KEY_FIELDS
            ):
                save_settings({})
    except Exception:
        pass

    server_ref["port"] = port
    threading.Thread(target=prewarm_asr, daemon=True).start()
    threading.Thread(target=_idle_memory_reaper_loop, daemon=True).start()
    Handler.timeout = 30.0
    ThreadingHTTPServer.daemon_threads = True
    ThreadingHTTPServer.request_queue_size = 64
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server_ref["server"] = server
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        asr_engine.stop()
        asr_engine.close_all_subscribers()
        server.server_close()


if __name__ == "__main__":
    main()
