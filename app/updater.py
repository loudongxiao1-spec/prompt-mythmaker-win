# -*- coding: utf-8 -*-
"""
（土豆姐版）提示词翻译器 v6.1 · 安全一键检测更新与自动更新引擎（UpdateManager）
特性：
1. 固定 GitHub Releases 受信任发布源（严禁前端自定义清单 URL 防 SSRF），支持 API + releases/latest 302 双通道回退
2. 严格下载域名白名单 + 逐跳重定向安全检查（禁 HTTP 降级、防私网/环回非测试 SSRF、剥离无关头）
3. 1MB 流式分块下载 + HTTP Range / If-Range 断点续传 + 磁盘剩余空间预检 + 随时可取消
4. 双源 SHA-256 强校验（GitHub 资产 digest / 同版本 SHA256.txt，自动去 UTF-8 BOM）+ PE 魔数 MZ 校验
5. 脱离进程树（DETACHED_PROCESS）独立更新交接器：等待旧进程与后端退出释放文件锁 -> 静默覆盖更新（100% 保留个人数据）-> 自动拉起新版
"""

import hashlib
import hmac
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from net_transport import open_with_smart_routes

APP_VERSION = "7.0.2"
GITHUB_REPO = "loudongxiao1-spec/prompt-mythmaker-win"
GITHUB_RELEASES_API = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
GITHUB_RELEASES_LATEST_WEB = f"https://github.com/{GITHUB_REPO}/releases/latest"
GITHUB_RELEASES_PAGE = f"https://github.com/{GITHUB_REPO}/releases"
PUBLIC_SHOWCASE_URL = f"https://loudongxiao1-spec.github.io/prompt-mythmaker-win/"

ALLOWED_DOWNLOAD_HOSTS = {
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "releases.githubusercontent.com",
    "github-releases.githubusercontent.com",
    "codeload.github.com",
}


def parse_semver(ver: str):
    """将 'v6.1.0' / '6.1.0-win' 规范解析为可比较的 (major, minor, patch) 三元组"""
    s = str(ver or "").strip().lstrip("vV")
    m = re.match(r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?", s)
    if not m:
        return (0, 0, 0)
    return (int(m.group(1)), int(m.group(2) or 0), int(m.group(3) or 0))


def is_newer_version(latest: str, current: str) -> bool:
    return parse_semver(latest) > parse_semver(current)


def _is_host_allowed(host: str, allow_loopback: bool = False) -> bool:
    h = (host or "").strip().lower().rstrip(".")
    if not h:
        return False
    if allow_loopback and h in ("127.0.0.1", "localhost"):
        return True
    if h in ALLOWED_DOWNLOAD_HOSTS:
        return True
    if h.endswith(".githubusercontent.com"):
        return True
    return False


def _validate_download_url(url: str, allow_loopback: bool = False) -> str:
    u = (url or "").strip()
    parsed = urllib.parse.urlparse(u)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if parsed.username or parsed.password:
        raise ValueError("下载地址不允许包含凭据信息。")
    if allow_loopback and host in ("127.0.0.1", "localhost") and scheme in ("http", "https"):
        return u
    if scheme != "https":
        raise ValueError(f"更新下载仅允许 HTTPS 协议：{u}")
    if not _is_host_allowed(host, allow_loopback=False):
        raise ValueError(f"更新下载地址不在官方受信任域名白名单内：{host}")
    # 防环回与云元数据 SSRF；兼容国内 Clash / Sakura CAT 等虚拟网卡 Fake-IP（198.18.0.0/15），同时由官方白名单 + HTTPS 证书强校验兜底
    try:
        fake_ip_net = ipaddress.ip_network("198.18.0.0/15")
        infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip in fake_ip_net:
                continue
            if ip.is_loopback or ip.is_link_local or ip.is_multicast:
                raise ValueError(f"更新域名解析到非法本地/链路地址，已拦截：{host}")
    except ValueError:
        raise
    except Exception:
        pass
    return u


class _SafeUpdateRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, allow_loopback: bool = False):
        super().__init__()
        self.allow_loopback = allow_loopback

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urljoin(req.full_url, newurl)
        _validate_download_url(target, allow_loopback=self.allow_loopback)
        new_req = super().redirect_request(req, fp, code, msg, headers, target)
        if new_req is not None:
            # 下载跳转严禁泄露任何本地认证头或旧 Range
            for h in ("Authorization", "X-Api-Key", "X-Goog-Api-Key", "Cookie"):
                new_req.headers.pop(h, None)
                new_req.unredirected_hdrs.pop(h, None)
        return new_req


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _build_update_opener(allow_loopback: bool = False, follow_redirects: bool = True):
    handlers = []
    if allow_loopback:
        handlers.append(urllib.request.ProxyHandler({}))
    if follow_redirects:
        handlers.append(_SafeUpdateRedirectHandler(allow_loopback=allow_loopback))
    else:
        handlers.append(_NoRedirectHandler())
    return urllib.request.build_opener(*handlers)


def _open_update_url(req: urllib.request.Request, allow_loopback: bool = False, follow_redirects: bool = True, timeout: float = 15.0):
    if allow_loopback:
        opener = _build_update_opener(allow_loopback=True, follow_redirects=follow_redirects)
        return opener.open(req, timeout=timeout)
    redir = _SafeUpdateRedirectHandler(allow_loopback=False) if follow_redirects else _NoRedirectHandler()
    resp, _route = open_with_smart_routes(
        req,
        timeout_sec=timeout,
        custom_redirect_handler=redir,
        app_version=APP_VERSION,
    )
    return resp


def _compute_file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        while True:
            chunk = fp.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().upper()


def _extract_sha256_hex(text: str) -> str:
    cleaned = str(text or "").lstrip("\ufeff").strip()
    m = re.search(r"\b([0-9a-fA-F]{64})\b", cleaned)
    return m.group(1).upper() if m else ""


class UpdateManager:
    """线程安全的一键检测更新 + 断点校验下载 + 自动安装重启控制器"""

    def __init__(self, root_dir: Path, data_dir: Path, current_version: str = APP_VERSION):
        self.root_dir = Path(root_dir).resolve()
        self.data_dir = Path(data_dir).resolve()
        self.current_version = str(current_version or APP_VERSION).strip()
        self.is_installed_edition = (self.root_dir / "installed.flag").exists()
        self.updates_dir = self.data_dir.parent / "updates" if self.is_installed_edition else (self.data_dir / "updates")
        self.updates_dir.mkdir(parents=True, exist_ok=True)

        # 测试模式覆盖（仅当环境变量显式设置为 http://127.0.0.1:... 时启用本机环回模拟服务器验证）
        self._test_api_override = os.environ.get("PM_UPDATE_TEST_API", "").strip()
        self._allow_loopback = bool(self._test_api_override)

        self.lock = threading.RLock()
        self._cancel_event = threading.Event()
        self._download_thread = None
        self._verified_exe_path = None
        self._expected_sha256 = ""
        self._expected_size = 0
        self._download_url = ""
        self._asset_name = ""

        self._state = {
            "state": "idle",  # idle / checking / up-to-date / available / downloading / verifying / ready / installing / cancelled / error
            "currentVersion": self.current_version,
            "latestVersion": self.current_version,
            "hasUpdate": False,
            "releaseName": "",
            "releaseNotes": "",
            "releaseUrl": GITHUB_RELEASES_PAGE,
            "publishedAt": "",
            "assetName": "",
            "totalBytes": 0,
            "downloadedBytes": 0,
            "percent": 0.0,
            "speedBps": 0,
            "etaSec": 0,
            "sha256": "",
            "sha256Verified": False,
            "isInstalledEdition": self.is_installed_edition,
            "checkedAt": 0,
            "message": "",
            "error": ""
        }

    def status(self) -> dict:
        with self.lock:
            return dict(self._state)

    def _fetch_sha256_text(self, url: str) -> str:
        try:
            valid = _validate_download_url(url, allow_loopback=self._allow_loopback)
            req = urllib.request.Request(valid, headers={
                "User-Agent": f"PromptMythmaker-Win/{self.current_version}",
                "Accept-Encoding": "identity"
            })
            with _open_update_url(req, allow_loopback=self._allow_loopback, follow_redirects=True, timeout=15) as resp:
                raw = resp.read(4096).decode("utf-8-sig", errors="replace")
            return _extract_sha256_hex(raw)
        except Exception:
            return ""

    def _parse_release_payload(self, rel: dict) -> dict:
        tag = str(rel.get("tag_name") or "").strip()
        latest_ver = tag.lstrip("vV")
        if not latest_ver or parse_semver(latest_ver) == (0, 0, 0):
            raise RuntimeError("发布清单中缺少合法的版本号。")

        assets = rel.get("assets") or []
        exe_asset = None
        sha_asset = None
        for a in assets:
            if not isinstance(a, dict):
                continue
            name = str(a.get("name") or "").strip()
            low = name.lower()
            if low.endswith(".exe") and ("setup" in low or "promptmythmaker" in low):
                exe_asset = a
            elif low == "sha256.txt":
                sha_asset = a

        if not exe_asset:
            raise RuntimeError(f"远端版本 {tag} 尚未包含 Windows 安装包（.exe）。")

        dl_url = str(exe_asset.get("browser_download_url") or "").strip()
        _validate_download_url(dl_url, allow_loopback=self._allow_loopback)
        total_bytes = int(exe_asset.get("size") or 0)
        asset_name = str(exe_asset.get("name") or f"PromptMythmaker-Setup-v{latest_ver}-win64.exe")

        # 双源提取 SHA-256：优先 GitHub API 原生 digest 字段，其次同版本 SHA256.txt
        sha256 = _extract_sha256_hex(str(exe_asset.get("digest") or ""))
        if not sha256 and sha_asset and sha_asset.get("browser_download_url"):
            sha256 = self._fetch_sha256_text(str(sha_asset.get("browser_download_url")))

        return {
            "latestVersion": latest_ver,
            "releaseName": str(rel.get("name") or f"v{latest_ver}").strip(),
            "releaseNotes": str(rel.get("body") or "").strip()[:3000],
            "releaseUrl": str(rel.get("html_url") or GITHUB_RELEASES_PAGE).strip(),
            "publishedAt": str(rel.get("published_at") or "").strip(),
            "assetName": asset_name,
            "downloadUrl": dl_url,
            "totalBytes": total_bytes,
            "sha256": sha256,
        }

    def _fallback_check_via_web_redirect(self) -> dict:
        """当 GitHub REST API 遭遇匿名 403 限流时，通过 releases/latest 302 Location 拿到最新版本号并拼标准直链"""
        req = urllib.request.Request(GITHUB_RELEASES_LATEST_WEB, headers={
            "User-Agent": f"PromptMythmaker-Win/{self.current_version}"
        })
        loc = ""
        try:
            with _open_update_url(req, allow_loopback=False, follow_redirects=False, timeout=15) as resp:
                loc = resp.headers.get("Location") or ""
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                loc = e.headers.get("Location") or ""
            else:
                raise
        m = re.search(r"/releases/tag/(v?[0-9]+\.[0-9]+(?:\.[0-9]+)?)", loc)
        if not m:
            raise RuntimeError("未能从 GitHub 发布页解析出最新版本号。")
        tag = m.group(1)
        ver = tag.lstrip("vV")
        sha_url = f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/SHA256.txt"
        sha_req = urllib.request.Request(sha_url, headers={"User-Agent": f"PromptMythmaker-Win/{self.current_version}"})
        with _open_update_url(sha_req, allow_loopback=False, follow_redirects=True, timeout=15) as resp:
            sha_raw = resp.read(4096).decode("utf-8-sig", errors="replace").strip()
        sha256 = _extract_sha256_hex(sha_raw)
        fname_m = re.search(r"([A-Za-z0-9._-]+\.exe)", sha_raw)
        asset_name = fname_m.group(1) if fname_m else f"PromptMythmaker-Setup-v{ver}-win64.exe"
        dl_url = f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/{asset_name}"
        return {
            "latestVersion": ver,
            "releaseName": f"提示词翻译器（土豆姐版）{tag}",
            "releaseNotes": "已通过 GitHub 官方发布渠道检测到新版本，点击下载即可自动完成校验与升级。",
            "releaseUrl": f"https://github.com/{GITHUB_REPO}/releases/tag/{tag}",
            "publishedAt": "",
            "assetName": asset_name,
            "downloadUrl": dl_url,
            "totalBytes": 0,
            "sha256": sha256,
        }

    def check_for_updates(self) -> dict:
        with self.lock:
            if self._state["state"] in ("downloading", "verifying", "installing"):
                return dict(self._state)
            self._state["state"] = "checking"
            self._state["error"] = ""
            self._state["message"] = "正在连接 GitHub 官方发布渠道检测最新版本…"

        api_url = self._test_api_override or GITHUB_RELEASES_API
        info = None
        try:
            _validate_download_url(api_url, allow_loopback=self._allow_loopback)
            req = urllib.request.Request(api_url, headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"PromptMythmaker-Win/{self.current_version}",
                "Accept-Encoding": "identity"
            })
            try:
                with _open_update_url(req, allow_loopback=self._allow_loopback, follow_redirects=True, timeout=15) as resp:
                    raw = resp.read(512 * 1024).decode("utf-8", errors="replace")
                rel = json.loads(raw)
                if not isinstance(rel, dict):
                    raise RuntimeError("GitHub Release API 返回格式异常。")
                info = self._parse_release_payload(rel)
            except urllib.error.HTTPError as he:
                if (not self._test_api_override) and he.code in (403, 429):
                    info = self._fallback_check_via_web_redirect()
                else:
                    raise
        except Exception as e:
            with self.lock:
                self._state["state"] = "error"
                self._state["checkedAt"] = int(time.time())
                self._state["error"] = f"检测更新失败：{e}"
                self._state["message"] = self._state["error"]
                return dict(self._state)

        has_update = is_newer_version(info["latestVersion"], self.current_version)
        # 在锁外计算大文件 SHA-256，防止数百 MB 磁盘哈希计算阻塞 /api/update/status 轮询
        target_exe = self.updates_dir / f"PromptMythmaker-v{info['latestVersion']}.exe"
        already_ready = False
        if has_update and target_exe.is_file() and info["sha256"]:
            try:
                if hmac.compare_digest(_compute_file_sha256(target_exe), info["sha256"]):
                    already_ready = True
            except Exception:
                already_ready = False

        with self.lock:
            self._download_url = info["downloadUrl"]
            self._expected_sha256 = info["sha256"]
            self._expected_size = info["totalBytes"]
            self._asset_name = re.sub(r"[^A-Za-z0-9._-]", "_", info["assetName"])
            if already_ready:
                self._verified_exe_path = target_exe

            self._state.update({
                "latestVersion": info["latestVersion"],
                "hasUpdate": has_update,
                "releaseName": info["releaseName"],
                "releaseNotes": info["releaseNotes"],
                "releaseUrl": info["releaseUrl"],
                "publishedAt": info["publishedAt"],
                "assetName": info["assetName"],
                "totalBytes": info["totalBytes"],
                "sha256": info["sha256"],
                "checkedAt": int(time.time()),
                "error": "",
            })
            if not has_update:
                self._state["state"] = "up-to-date"
                self._state["sha256Verified"] = False
                self._state["message"] = f"当前已是最新版本 v{self.current_version}。"
            elif already_ready:
                sz = target_exe.stat().st_size
                self._state["state"] = "ready"
                self._state["downloadedBytes"] = sz
                self._state["totalBytes"] = sz
                self._state["percent"] = 100.0
                self._state["sha256Verified"] = True
                self._state["message"] = f"新版本 v{info['latestVersion']} 已下载并通过 SHA-256 校验，可立即安装重启。"
            else:
                self._state["state"] = "available"
                self._state["downloadedBytes"] = 0
                self._state["percent"] = 0.0
                self._state["speedBps"] = 0
                self._state["sha256Verified"] = False
                self._state["message"] = f"发现新版本 v{info['latestVersion']}，可一键下载并自动更新。"
            return dict(self._state)

    def start_download(self) -> dict:
        with self.lock:
            cur = self._state["state"]
            if cur in ("downloading", "verifying", "ready", "installing"):
                return dict(self._state)
            if not self._state["hasUpdate"] or not self._download_url:
                return {**self._state, "state": "error", "error": "当前没有可下载的新版本，请先点击「检测更新」。", "message": "请先检测更新。"}
            if not self._expected_sha256:
                self._state["state"] = "error"
                self._state["error"] = "远端版本缺少 SHA-256 校验摘要，为确保安全已中止自动下载，请点击下方手动下载页查看。"
                self._state["message"] = self._state["error"]
                return dict(self._state)

            # 磁盘剩余空间检查（至少预留 1.5 倍安装包空间）
            try:
                free_bytes = shutil.disk_usage(str(self.updates_dir)).free
                need_bytes = max(int(self._expected_size * 1.5), 100 * 1024 * 1024)
                if self._expected_size > 0 and free_bytes < need_bytes:
                    self._state["state"] = "error"
                    self._state["error"] = f"磁盘剩余空间不足（当前可用 {free_bytes // (1024*1024)} MB，更新需约 {need_bytes // (1024*1024)} MB）。"
                    self._state["message"] = self._state["error"]
                    return dict(self._state)
            except Exception:
                pass

            self._cancel_event.clear()
            self._state["state"] = "downloading"
            self._state["error"] = ""
            self._state["sha256Verified"] = False
            self._state["message"] = "正在连接下载服务器…"
            target_ver = self._state["latestVersion"]
            dl_url = self._download_url
            expected_sha = self._expected_sha256
            expected_size = self._expected_size

            self._download_thread = threading.Thread(
                target=self._download_worker,
                args=(target_ver, dl_url, expected_sha, expected_size),
                daemon=True
            )
            self._download_thread.start()
            return dict(self._state)

    def _download_worker(self, target_ver: str, dl_url: str, expected_sha: str, expected_size: int):
        safe_ver = re.sub(r"[^0-9A-Za-z._-]", "", target_ver) or "latest"
        final_exe = self.updates_dir / f"PromptMythmaker-v{safe_ver}.exe"
        part_file = self.updates_dir / f"PromptMythmaker-v{safe_ver}.exe.part"
        meta_file = self.updates_dir / f"PromptMythmaker-v{safe_ver}.meta.json"

        try:
            _validate_download_url(dl_url, allow_loopback=self._allow_loopback)
            resume_offset = 0
            etag = ""
            if part_file.is_file() and meta_file.is_file():
                try:
                    m = json.loads(meta_file.read_text(encoding="utf-8"))
                    if m.get("sha256") == expected_sha and m.get("url") == dl_url:
                        resume_offset = part_file.stat().st_size
                        etag = str(m.get("etag") or "")
                        if expected_size > 0 and resume_offset >= expected_size:
                            resume_offset = 0
                except Exception:
                    resume_offset = 0

            headers = {
                "User-Agent": f"PromptMythmaker-Win/{self.current_version}",
                "Accept-Encoding": "identity"
            }
            if resume_offset > 0:
                headers["Range"] = f"bytes={resume_offset}-"
                if etag:
                    headers["If-Range"] = etag

            req = urllib.request.Request(dl_url, headers=headers)
            with _open_update_url(req, allow_loopback=self._allow_loopback, follow_redirects=True, timeout=30) as resp:
                status_code = getattr(resp, "status", 200)
                content_range = resp.headers.get("Content-Range") or ""
                resp_etag = resp.headers.get("ETag") or ""
                content_len = int(resp.headers.get("Content-Length") or 0)

                append_mode = False
                if status_code == 206 and resume_offset > 0 and content_range.startswith(f"bytes {resume_offset}-"):
                    append_mode = True
                    m_tot = re.search(r"/(\d+)$", content_range)
                    total_bytes = int(m_tot.group(1)) if m_tot else (resume_offset + content_len)
                else:
                    resume_offset = 0
                    total_bytes = content_len or expected_size

                meta_file.write_text(json.dumps({"url": dl_url, "sha256": expected_sha, "etag": resp_etag, "total": total_bytes}), encoding="utf-8")

                downloaded = resume_offset
                t_start = time.perf_counter()
                last_stat_t = t_start
                last_stat_bytes = downloaded
                max_allowed = (expected_size or total_bytes or (2 * 1024 * 1024 * 1024)) + 1024 * 1024

                mode = "ab" if append_mode else "wb"
                with part_file.open(mode) as fp:
                    while True:
                        if self._cancel_event.is_set():
                            with self.lock:
                                self._state["state"] = "cancelled"
                                self._state["speedBps"] = 0
                                self._state["etaSec"] = 0
                                self._state["message"] = "已取消下载（已保留断点分片，下次可继续下载）。"
                            return
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        downloaded += len(chunk)
                        if downloaded > max_allowed:
                            raise RuntimeError("下载体积超出预期上限，已安全中止。")
                        fp.write(chunk)
                        now = time.perf_counter()
                        if (now - last_stat_t) >= 0.35 or (total_bytes > 0 and downloaded >= total_bytes):
                            dt = max(0.05, now - last_stat_t)
                            speed = int((downloaded - last_stat_bytes) / dt)
                            pct = round((downloaded * 100.0 / total_bytes), 1) if total_bytes > 0 else 0.0
                            eta = int((total_bytes - downloaded) / speed) if (speed > 0 and total_bytes > downloaded) else 0
                            last_stat_t = now
                            last_stat_bytes = downloaded
                            with self.lock:
                                self._state["downloadedBytes"] = downloaded
                                self._state["totalBytes"] = total_bytes
                                self._state["percent"] = min(99.9, pct)
                                self._state["speedBps"] = speed
                                self._state["etaSec"] = eta
                                self._state["message"] = f"正在下载 v{target_ver}… {pct:.1f}%"
                    fp.flush()
                    os.fsync(fp.fileno())

            # 下载完成，进入强校验阶段：PE 魔数 + SHA-256
            with self.lock:
                self._state["state"] = "verifying"
                self._state["percent"] = 99.9
                self._state["speedBps"] = 0
                self._state["message"] = "下载完成，正在执行 SHA-256 完整性校验…"

            with part_file.open("rb") as fp:
                magic = fp.read(2)
            if magic != b"MZ":
                part_file.unlink(missing_ok=True)
                meta_file.unlink(missing_ok=True)
                raise RuntimeError("下载文件不是合法的 Windows 可执行安装包（PE 魔数校验失败），已自动清理。")

            actual_sha = _compute_file_sha256(part_file)
            if not hmac.compare_digest(actual_sha, expected_sha):
                part_file.unlink(missing_ok=True)
                meta_file.unlink(missing_ok=True)
                raise RuntimeError(f"SHA-256 完整性校验失败（文件可能损坏或被篡改），已自动删除。期望：{expected_sha[:12]}…，实际：{actual_sha[:12]}…")

            os.replace(str(part_file), str(final_exe))
            meta_file.unlink(missing_ok=True)

            with self.lock:
                self._verified_exe_path = final_exe
                final_sz = final_exe.stat().st_size
                self._state["state"] = "ready"
                self._state["downloadedBytes"] = final_sz
                self._state["totalBytes"] = final_sz
                self._state["percent"] = 100.0
                self._state["speedBps"] = 0
                self._state["etaSec"] = 0
                self._state["sha256Verified"] = True
                self._state["error"] = ""
                self._state["message"] = f"v{target_ver} 已通过 SHA-256 校验，点击「立即安装并重启」即可自动升级（保留全部配置与历史）。"
        except Exception as e:
            with self.lock:
                if self._state["state"] != "cancelled":
                    self._state["state"] = "error"
                    self._state["speedBps"] = 0
                    self._state["etaSec"] = 0
                    self._state["error"] = f"更新下载失败：{e}"
                    self._state["message"] = self._state["error"]

    def cancel_download(self, delete_partial: bool = False) -> dict:
        with self.lock:
            if self._state["state"] == "installing":
                return {"ok": False, "code": 409, "message": "更新已进入安装阶段，无法取消。", **self._state}
            self._cancel_event.set()
            if self._state["state"] in ("downloading", "verifying"):
                self._state["state"] = "cancelled"
                self._state["speedBps"] = 0
                self._state["message"] = "正在取消下载…"
            if delete_partial:
                for p in self.updates_dir.glob("*.part"):
                    p.unlink(missing_ok=True)
                for p in self.updates_dir.glob("*.meta.json"):
                    p.unlink(missing_ok=True)
            return {"ok": True, **self._state}

    def prepare_and_launch_install(self, dry_run: bool = False) -> dict:
        """
        安全启动自动更新交接器（绝不接受前端路径参数）：
        1. 再次校验路径在 updates_dir 内、非软链、且 SHA-256 与清单完全匹配（防 TOCTOU）
        2. 写出独立的 PowerShell 更新交接脚本，脱离当前进程树运行
        3. 安装版执行静默覆盖安装（/VERYSILENT /CLOSEAPPLICATIONS /NORESTART /AUTOUPDATE=1）并自动拉起新版；
           便携开发版打开标准安装向导，保护开发源码目录不被覆盖
        """
        with self.lock:
            if self._state["state"] != "ready" or not self._verified_exe_path:
                return {"ok": False, "message": "尚未准备好已校验的安装包，请先完成下载与校验。"}
            exe_path = Path(self._verified_exe_path).resolve()
            expected_sha = self._expected_sha256

        if not exe_path.is_relative_to(self.updates_dir.resolve()):
            return {"ok": False, "message": "安全拦截：安装包路径越界。"}
        if exe_path.is_symlink() or not exe_path.is_file():
            return {"ok": False, "message": "安全拦截：安装包不存在或为非法符号链接。"}
        if not expected_sha or not hmac.compare_digest(_compute_file_sha256(exe_path), expected_sha):
            with self.lock:
                self._state["state"] = "error"
                self._state["sha256Verified"] = False
                self._state["error"] = "安装前二次 SHA-256 校验失败，已中止安装。"
            return {"ok": False, "message": "安装前二次 SHA-256 校验失败，已中止安装。"}

        with self.lock:
            self._state["state"] = "installing"
            self._state["message"] = "已启动更新程序，即将自动关闭当前版本并完成覆盖升级…"

        helper_ps1 = self.updates_dir / "apply_update_handoff.ps1"
        app_root_str = str(self.root_dir).replace("'", "''")
        exe_str = str(exe_path).replace("'", "''")
        log_str = str(self.updates_dir / "update_install.log").replace("'", "''")
        backend_pid = os.getpid()

        if self.is_installed_edition:
            install_args = f"'/VERYSILENT', '/SUPPRESSMSGBOXES', '/CLOSEAPPLICATIONS', '/NORESTART', '/AUTOUPDATE=1', '/LOG={log_str}'"
        else:
            install_args = f"'/CLOSEAPPLICATIONS', '/LOG={log_str}'"

        ps_body = f"""# 自动更新安全交接脚本（由 UpdateManager 生成）
$ErrorActionPreference = 'SilentlyContinue'
$appRoot = '{app_root_str}'
$installer = '{exe_str}'
$backendPid = {backend_pid}

# 1. 等待旧宿主与后端优雅释放文件锁（最多 15 秒）
for ($i = 0; $i -lt 30; $i++) {{
  $hostAlive = Get-Process -Name 'PromptMythmaker' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like ($appRoot + '*') }}
  $pyAlive = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {{ ($_.Name -like 'python*') -and ($_.ExecutablePath -like ($appRoot + '*')) }}
  if (-not $hostAlive -and -not $pyAlive) {{ break }}
  Start-Sleep -Milliseconds 500
}}

# 2. 若仍有残留锁进程，精准按安装目录路径结束（绝不误杀其他 Python）
Get-Process -Name 'PromptMythmaker' -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like ($appRoot + '*') }} | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {{ ($_.Name -like 'python*') -and ($_.ExecutablePath -like ($appRoot + '*')) }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}
Start-Sleep -Milliseconds 600

# 3. 执行安装包（个人数据在 %LOCALAPPDATA%\\PromptMythmaker 完全保留）
$p = Start-Process -FilePath $installer -ArgumentList @({install_args}) -Wait -PassThru

# 4. 安装成功后兜底拉起新版 PromptMythmaker.exe
if ($p -and $p.ExitCode -eq 0) {{
  Start-Sleep -Milliseconds 800
  $newExe = Join-Path $appRoot 'PromptMythmaker.exe'
  if (-not (Get-Process -Name 'PromptMythmaker' -ErrorAction SilentlyContinue) -and (Test-Path $newExe)) {{
    Start-Process -FilePath $newExe -WorkingDirectory $appRoot
  }}
}}
"""
        helper_ps1.write_text(ps_body, encoding="utf-8-sig")

        if dry_run:
            with self.lock:
                self._state["state"] = "ready"
            return {
                "ok": True,
                "dryRun": True,
                "installerPath": str(exe_path),
                "helperScript": str(helper_ps1),
                "isInstalledEdition": self.is_installed_edition
            }

        try:
            creation_flags = getattr(subprocess, "DETACHED_PROCESS", 0x00000008) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            subprocess.Popen(
                ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", str(helper_ps1)],
                shell=False,
                close_fds=True,
                creationflags=creation_flags
            )
            return {
                "ok": True,
                "installing": True,
                "isInstalledEdition": self.is_installed_edition,
                "message": "更新程序已就绪，软件即将关闭并自动升级。"
            }
        except Exception as e:
            with self.lock:
                self._state["state"] = "ready"
                self._state["error"] = f"启动更新程序失败：{e}"
            return {"ok": False, "message": f"启动更新程序失败：{e}"}
