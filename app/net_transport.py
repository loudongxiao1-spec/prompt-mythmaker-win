# -*- coding: utf-8 -*-
"""
纯标准库零依赖多代理 / VPN 自适应网络传输引擎（net_transport.py）
解决 Windows 下不同 VPN 软件（Clash / v2rayN / Shadowrocket / Sakura CAT / Sing-box / TUN 虚拟网卡）的常见故障：
1. 每次请求实时读取环境变量与 Windows 注册表最新代理（切换 VPN / 开关代理即刻生效，不静态冻结）；
2. 完整内置 RFC 1928 SOCKS5 隧道（支持远程域名解析 ATYP=0x03，彻底防 DNS 污染，兼容 TLS/SNI 完整证书校验）；
3. 系统残留僵尸代理（WinError 10061）毫秒级自动回退到 SOCKS5 或 TUN/直连通道；
4. 直连超时/断流自动回退 IPv4-only（专治 ISP IPv6 泄漏导致 VPN 节点卡死 20s）；
5. 强制 Connection: close，统一捕获并重试 RemoteDisconnected / SSLEOFError / ConnectionResetError 等 VPN 抖动；
6. 严格安全红线：禁止 HTTPS→HTTP 降级、跨域重定向剥离全部 API Key 鉴权头、4MB 响应上限与 HTML 错页拦截。
"""

import http.client
import ipaddress
import json
import os
import socket
import ssl
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
import winreg

MAX_LLM_RESPONSE_BYTES = 4 * 1024 * 1024
DEFAULT_SSL_CONTEXT = ssl.create_default_context()

RETRYABLE_NET_ERRORS = (
    urllib.error.URLError,
    TimeoutError,
    socket.timeout,
    http.client.HTTPException,
    ssl.SSLError,
    ConnectionError,
    OSError,
)


def is_local_host(url: str) -> bool:
    try:
        host = (urllib.parse.urlparse((url or "").strip()).hostname or "").lower()
        return host in ("127.0.0.1", "localhost", "::1")
    except Exception:
        return False


def same_origin(url_a: str, url_b: str) -> bool:
    try:
        pa = urllib.parse.urlparse((url_a or "").strip())
        pb = urllib.parse.urlparse((url_b or "").strip())
        sa, sb = pa.scheme.lower(), pb.scheme.lower()
        pa_port = pa.port or (443 if sa == "https" else (80 if sa == "http" else None))
        pb_port = pb.port or (443 if sb == "https" else (80 if sb == "http" else None))
        return (sa, (pa.hostname or "").lower(), pa_port) == (sb, (pb.hostname or "").lower(), pb_port)
    except Exception:
        return False


def _normalize_proxy_url(raw: str, default_scheme: str = "http") -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    if "://" not in s:
        s = f"{default_scheme}://{s}"
    p = urllib.parse.urlparse(s)
    if not p.hostname or not p.port:
        return ""
    scheme = (p.scheme or default_scheme).lower()
    if scheme in ("socks", "socks5h", "socks5"):
        scheme = "socks5"
    elif scheme not in ("http", "https"):
        return ""
    auth = ""
    if p.username:
        auth = urllib.parse.quote(p.username, safe="")
        if p.password is not None:
            auth += ":" + urllib.parse.quote(p.password, safe="")
        auth += "@"
    return f"{scheme}://{auth}{p.hostname}:{p.port}"


def _read_windows_registry_proxies() -> dict:
    """实时读取 Windows Internet Settings 注册表，完整解析 http/https/socks 混合写法"""
    out = {"http": "", "https": "", "socks": "", "pac": ""}
    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            0,
            winreg.KEY_READ,
        ) as key:
            try:
                pac, _ = winreg.QueryValueEx(key, "AutoConfigURL")
                if pac:
                    out["pac"] = str(pac).strip()
            except Exception:
                pass
            try:
                enabled, _ = winreg.QueryValueEx(key, "ProxyEnable")
            except Exception:
                enabled = 0
            if not enabled:
                return out
            try:
                server, _ = winreg.QueryValueEx(key, "ProxyServer")
            except Exception:
                server = ""
            server_s = str(server or "").strip()
            if not server_s:
                return out
            if "=" not in server_s:
                u = _normalize_proxy_url(server_s, "http")
                if u:
                    if u.startswith("socks5://"):
                        out["socks"] = u
                    else:
                        out["http"] = u
                        out["https"] = u
            else:
                for part in server_s.split(";"):
                    part = part.strip()
                    if "=" not in part:
                        continue
                    k, v = part.split("=", 1)
                    k = k.strip().lower()
                    v = v.strip()
                    if k in ("http", "https"):
                        u = _normalize_proxy_url(v, "http")
                        if u:
                            out[k] = u
                    elif k in ("socks", "socks5", "socks5h"):
                        u = _normalize_proxy_url(v, "socks5")
                        if u:
                            out["socks"] = u
    except Exception:
        pass
    return out


def discover_proxy_routes(target_url: str) -> list:
    """
    返回按优先级排好序且去重的候选通道列表：
    每项为 (kind, proxy_url, display_label)
      kind: 'direct' | 'http_proxy' | 'socks5' | 'direct_ipv4'
    """
    if is_local_host(target_url):
        return [("direct", "", "本机直连")]

    routes = []
    seen = set()

    def add_route(kind: str, purl: str, label: str):
        key = (kind, purl)
        if key not in seen:
            seen.add(key)
            routes.append((kind, purl, label))

    scheme = (urllib.parse.urlparse(target_url).scheme or "https").lower()

    # 1. 环境变量优先（用户或启动器显式指定的代理）
    env_candidates = []
    if scheme == "https":
        env_candidates.extend([os.environ.get("HTTPS_PROXY"), os.environ.get("https_proxy")])
    env_candidates.extend([
        os.environ.get("HTTP_PROXY"), os.environ.get("http_proxy"),
        os.environ.get("ALL_PROXY"), os.environ.get("all_proxy"),
    ])
    for raw in env_candidates:
        if not raw or not raw.strip():
            continue
        norm = _normalize_proxy_url(raw.strip(), "http")
        if not norm:
            continue
        p = urllib.parse.urlparse(norm)
        if norm.startswith("socks5://"):
            add_route("socks5", norm, f"SOCKS5代理 {p.hostname}:{p.port}")
        else:
            add_route("http_proxy", norm, f"HTTP代理 {p.hostname}:{p.port}")

    # 2. Windows 实时系统代理（注册表）
    reg = _read_windows_registry_proxies()
    http_p = reg.get("https") or reg.get("http") if scheme == "https" else (reg.get("http") or reg.get("https"))
    if http_p:
        p = urllib.parse.urlparse(http_p)
        add_route("http_proxy", http_p, f"系统HTTP代理 {p.hostname}:{p.port}")
    if reg.get("socks"):
        p = urllib.parse.urlparse(reg["socks"])
        add_route("socks5", reg["socks"], f"系统SOCKS5代理 {p.hostname}:{p.port}")

    # 3. 直连 / TUN 虚拟网卡通道（放在最后作为系统代理失效或未开启系统代理时的兜底）
    add_route("direct", "", "直连/TUN虚拟网卡")
    # 4. 强制 IPv4 直连兜底（解决部分 VPN 节点不转发 ISP IPv6 导致的 20s 假死超时）
    add_route("direct_ipv4", "", "直连/TUN(强制IPv4)")
    return routes


# -------------------- 纯标准库 RFC 1928 SOCKS5 隧道 --------------------
def _recv_exact(sock: socket.socket, n: int) -> bytes:
    chunks = []
    remain = n
    while remain > 0:
        b = sock.recv(remain)
        if not b:
            raise ConnectionError("SOCKS5 代理提前断开了连接。")
        chunks.append(b)
        remain -= len(b)
    return b"".join(chunks)


def _open_socks5_socket(proxy_url: str, dst_host: str, dst_port: int, timeout: float) -> socket.socket:
    p = urllib.parse.urlparse(proxy_url)
    phost = p.hostname
    pport = p.port
    if not phost or not pport:
        raise ValueError(f"无效 SOCKS5 代理地址：{proxy_url}")
    sock = socket.create_connection((phost, pport), timeout=timeout)
    try:
        sock.settimeout(timeout)
        has_auth = bool(p.username)
        methods = b"\x00\x02" if has_auth else b"\x00"
        sock.sendall(b"\x05" + bytes([len(methods)]) + methods)
        ver, chosen = _recv_exact(sock, 2)
        if ver != 5:
            raise ConnectionError(f"代理协议非 SOCKS5 (version={ver})。")
        if chosen == 0xFF:
            raise ConnectionError("SOCKS5 代理拒绝了认证方式。")
        if chosen == 0x02:
            if not has_auth:
                raise ConnectionError("SOCKS5 代理需要用户名与密码认证。")
            u = urllib.parse.unquote(p.username or "").encode("utf-8")
            pw = urllib.parse.unquote(p.password or "").encode("utf-8")
            sock.sendall(b"\x01" + bytes([len(u)]) + u + bytes([len(pw)]) + pw)
            aver, astatus = _recv_exact(sock, 2)
            if aver != 1 or astatus != 0:
                raise ConnectionError("SOCKS5 代理用户名/密码认证失败。")
        elif chosen != 0x00:
            raise ConnectionError(f"不支持的 SOCKS5 认证方法：{chosen}")

        # 始终优先使用 ATYP=0x03（远程域名解析），彻底免疫国内本地 DNS 污染
        try:
            ip_obj = ipaddress.ip_address(dst_host)
            if ip_obj.version == 4:
                addr_part = b"\x01" + ip_obj.packed
            else:
                addr_part = b"\x04" + ip_obj.packed
        except ValueError:
            host_b = dst_host.encode("idna")
            if len(host_b) > 255:
                raise ValueError("目标域名过长。")
            addr_part = b"\x03" + bytes([len(host_b)]) + host_b

        sock.sendall(b"\x05\x01\x00" + addr_part + struct.pack("!H", int(dst_port)))
        rep_hdr = _recv_exact(sock, 4)
        if rep_hdr[0] != 5:
            raise ConnectionError("SOCKS5 握手响应头异常。")
        if rep_hdr[1] != 0:
            code_map = {
                1: "常规代理失败", 2: "规则拒绝连接", 3: "网络不可达",
                4: "目标主机不可达", 5: "目标拒绝连接", 6: "TTL 超时",
                7: "不支持的命令", 8: "不支持的地址类型",
            }
            raise ConnectionError(f"SOCKS5 代理连接 {dst_host}:{dst_port} 失败（{code_map.get(rep_hdr[1], rep_hdr[1])}）。")
        atyp = rep_hdr[3]
        if atyp == 1:
            _recv_exact(sock, 4 + 2)
        elif atyp == 3:
            dlen = _recv_exact(sock, 1)[0]
            _recv_exact(sock, dlen + 2)
        elif atyp == 4:
            _recv_exact(sock, 16 + 2)
        else:
            raise ConnectionError(f"未知 SOCKS5 返回地址类型：{atyp}")
        return sock
    except Exception:
        try:
            sock.close()
        except Exception:
            pass
        raise


def _create_ipv4_connection(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, source_address=None):
    host, port = address
    err = None
    infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)
    for af, socktype, proto, _canon, sa in infos:
        s = None
        try:
            s = socket.socket(af, socktype, proto)
            if timeout is not socket._GLOBAL_DEFAULT_TIMEOUT:
                s.settimeout(timeout)
            if source_address:
                s.bind(source_address)
            s.connect(sa)
            return s
        except OSError as exc:
            err = exc
            if s is not None:
                try:
                    s.close()
                except Exception:
                    pass
    if err is not None:
        raise err
    raise OSError(f"无法解析 {host} 的 IPv4 地址。")


class _Socks5HTTPConnection(http.client.HTTPConnection):
    def __init__(self, host, port=None, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, proxy_url="", **kwargs):
        super().__init__(host, port=port, timeout=timeout, **kwargs)
        self._proxy_url = proxy_url

    def connect(self):
        t = self.timeout if (self.timeout is not None and self.timeout is not socket._GLOBAL_DEFAULT_TIMEOUT) else 20.0
        self.sock = _open_socks5_socket(self._proxy_url, self.host, self.port or 80, float(t))


class _Socks5HTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, port=None, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, context=None, proxy_url="", **kwargs):
        super().__init__(host, port=port, timeout=timeout, context=context or DEFAULT_SSL_CONTEXT, **kwargs)
        self._proxy_url = proxy_url

    def connect(self):
        t = self.timeout if (self.timeout is not None and self.timeout is not socket._GLOBAL_DEFAULT_TIMEOUT) else 20.0
        raw_sock = _open_socks5_socket(self._proxy_url, self.host, self.port or 443, float(t))
        try:
            self.sock = self._context.wrap_socket(raw_sock, server_hostname=self.host)
        except Exception:
            try:
                raw_sock.close()
            except Exception:
                pass
            raise


class _IPv4HTTPConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = _create_ipv4_connection((self.host, self.port), self.timeout, self.source_address)


class _IPv4HTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        raw_sock = _create_ipv4_connection((self.host, self.port), self.timeout, self.source_address)
        try:
            self.sock = self._context.wrap_socket(raw_sock, server_hostname=self.host)
        except Exception:
            try:
                raw_sock.close()
            except Exception:
                pass
            raise


class _Socks5HTTPHandler(urllib.request.HTTPHandler):
    def __init__(self, proxy_url: str):
        super().__init__()
        self._proxy_url = proxy_url

    def http_open(self, req):
        return self.do_open(lambda host, **kw: _Socks5HTTPConnection(host, proxy_url=self._proxy_url, **kw), req)


class _Socks5HTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self, proxy_url: str):
        super().__init__(context=DEFAULT_SSL_CONTEXT)
        self._proxy_url = proxy_url

    def https_open(self, req):
        return self.do_open(
            lambda host, **kw: _Socks5HTTPSConnection(host, context=DEFAULT_SSL_CONTEXT, proxy_url=self._proxy_url, **kw),
            req,
        )


class _IPv4HTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_IPv4HTTPConnection, req)


class _IPv4HTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self):
        super().__init__(context=DEFAULT_SSL_CONTEXT)

    def https_open(self, req):
        return self.do_open(lambda host, **kw: _IPv4HTTPSConnection(host, context=DEFAULT_SSL_CONTEXT, **kw), req)


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """受控重定向：校验 URL 合法性、禁止 HTTPS 降级 HTTP、跨域重定向剥离全部敏感鉴权头"""
    def __init__(self, url_validator=None):
        super().__init__()
        self._url_validator = url_validator

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urljoin(req.full_url, newurl)
        if self._url_validator:
            self._url_validator(target)
        orig_scheme = (urllib.parse.urlparse(req.full_url).scheme or "").lower()
        new_scheme = (urllib.parse.urlparse(target).scheme or "").lower()
        if orig_scheme == "https" and new_scheme != "https":
            raise urllib.error.URLError("已拦截从 HTTPS 降级至 HTTP 的不安全重定向。")
        new_req = super().redirect_request(req, fp, code, msg, headers, target)
        if new_req is not None and not same_origin(req.full_url, target):
            for sensitive in ("Authorization", "X-Api-Key", "X-Goog-Api-Key", "Cookie"):
                for k in list(new_req.headers.keys()):
                    if k.lower() == sensitive.lower():
                        new_req.headers.pop(k, None)
                for k in list(new_req.unredirected_hdrs.keys()):
                    if k.lower() == sensitive.lower():
                        new_req.unredirected_hdrs.pop(k, None)
        return new_req


def _build_route_opener(kind: str, proxy_url: str, redirect_handler):
    if kind == "http_proxy":
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}),
            urllib.request.HTTPSHandler(context=DEFAULT_SSL_CONTEXT),
            redirect_handler,
        )
    if kind == "socks5":
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            _Socks5HTTPHandler(proxy_url),
            _Socks5HTTPSHandler(proxy_url),
            redirect_handler,
        )
    if kind == "direct_ipv4":
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            _IPv4HTTPHandler(),
            _IPv4HTTPSHandler(),
            redirect_handler,
        )
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=DEFAULT_SSL_CONTEXT),
        redirect_handler,
    )


def _clone_request(req: urllib.request.Request) -> urllib.request.Request:
    headers = {}
    for k, v in req.header_items():
        headers[k] = v
    return urllib.request.Request(
        req.full_url,
        data=req.data,
        headers=headers,
        method=req.get_method(),
    )


def open_with_smart_routes(
    req: urllib.request.Request,
    timeout_sec: float = 45.0,
    url_validator=None,
    custom_redirect_handler=None,
    app_version: str = "6.2.0",
):
    """
    通过动态多通道（HTTP代理 -> SOCKS5代理 -> 直连/TUN -> 强制IPv4直连）打开请求。
    返回 (response, route_label)。
    HTTP 状态码错误（HTTPError）说明网络已到达目标服务器，直接向上抛出绝不误切通道。
    """
    if not req.has_header("User-agent"):
        req.add_header("User-Agent", f"PromptMythmaker-Win/{app_version}")
    if not req.has_header("Accept-encoding"):
        req.add_header("Accept-Encoding", "identity")
    if not req.has_header("Connection"):
        req.add_header("Connection", "close")

    routes = discover_proxy_routes(req.full_url)
    redir = custom_redirect_handler if custom_redirect_handler is not None else SafeRedirectHandler(url_validator=url_validator)
    errors = []
    t_start = time.time()
    # 留足主通道超时，但遇到死代理会毫秒级快速失败进入下一通道
    for idx, (kind, proxy_url, label) in enumerate(routes):
        elapsed = time.time() - t_start
        rem = float(timeout_sec) - elapsed
        if idx > 0 and rem < 4.0:
            break
        per_timeout = max(5.0, min(float(timeout_sec), rem if idx > 0 else float(timeout_sec)))
        # 如果后面还有兜底通道，单次代理连接不耗光全部预算
        if idx == 0 and len(routes) > 1 and kind in ("http_proxy", "socks5"):
            per_timeout = min(per_timeout, max(12.0, float(timeout_sec) * 0.75))
        opener = _build_route_opener(kind, proxy_url, redir)
        try:
            resp = opener.open(_clone_request(req), timeout=per_timeout)
            return resp, label
        except urllib.error.HTTPError:
            # 已经收到远端服务器明确 HTTP 状态码，不切换代理，交由上层按 400/401/403/404/429 处理
            raise
        except RETRYABLE_NET_ERRORS as exc:
            err_s = str(exc)
            errors.append(f"{label}({type(exc).__name__}: {err_s[:100]})")
            # 若第一个通道是代理且直接出现目标服务器读超时（非代理拒绝），且本机已显式开代理，仍可回退试 TUN 直连
            continue

    summary = "；".join(errors[-3:]) if errors else "所有网络通道均不可用"
    raise urllib.error.URLError(f"网络连接失败（已自动尝试 {len(errors)} 个通道：{summary}）")


def safe_http_json(
    req: urllib.request.Request,
    timeout_sec: float = 75.0,
    label: str = "模型接口",
    url_validator=None,
    app_version: str = "6.2.0",
    return_route: bool = False,
):
    """统一受控 HTTP JSON 请求：动态多代理/SOCKS5/TUN 自适应、4MB 上限与 HTML 错页保护"""
    resp, route_label = open_with_smart_routes(
        req,
        timeout_sec=timeout_sec,
        url_validator=url_validator,
        app_version=app_version,
    )
    with resp:
        ctype = (resp.headers.get("Content-Type") or "").lower()
        raw = resp.read(MAX_LLM_RESPONSE_BYTES + 1)
        if len(raw) > MAX_LLM_RESPONSE_BYTES:
            raise RuntimeError(f"{label} 返回体积异常超出 4MB 上限。")
        text = raw.decode("utf-8", errors="replace").strip()
    if not text:
        raise RuntimeError(f"{label} 返回了空响应体（通道：{route_label}），请检查接口地址或 VPN 节点状态。")
    if "text/html" in ctype or text[:15].lower().startswith(("<!doctype", "<html")):
        raise RuntimeError(f"{label} 返回了网页 HTML 而非 API JSON（通道：{route_label}，可能是接口地址填错、VPN 节点触发 Cloudflare/风控拦截）。")
    try:
        obj = json.loads(text)
    except Exception:
        raise RuntimeError(f"{label} 未返回合法 JSON 数据（通道：{route_label}，响应片段：{text[:120]}）。")
    if not isinstance(obj, dict):
        raise RuntimeError(f"{label} 返回了非对象结构的 JSON 数据（通道：{route_label}）。")
    if return_route:
        return obj, route_label
    return obj


def get_network_summary(target_url: str = "https://generativelanguage.googleapis.com") -> dict:
    routes = discover_proxy_routes(target_url)
    reg = _read_windows_registry_proxies()
    return {
        "routes": [{"kind": k, "label": lbl} for k, _u, lbl in routes],
        "hasSystemHttpProxy": bool(reg.get("http") or reg.get("https")),
        "hasSystemSocksProxy": bool(reg.get("socks")),
        "hasPacScript": bool(reg.get("pac")),
    }
