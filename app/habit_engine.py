# -*- coding: utf-8 -*-
"""
（土豆姐版）提示词翻译器 v7.0 · 轻量异步语言习惯自动记录与术语归一化引擎（habit_engine.py）
核心特性：
1. 纯本地单线程有界队列（maxsize=32），每段话结束后异步执行，CPU < 5ms、0 大模型额外消耗；
2. 5 道防日志/代码噪音熔断闸门（长文代码熔断、大段粘贴豁免、单句提取上限、通用词黑名单+跨会话要求、敏感信息脱敏+30天LRU淘汰）；
3. 捕获高频英文专有名词（驼峰/缩写/技术标识）与高频固定句式（≥3 次跨会话聚类），输出非阻塞微胶囊候选；
4. 入库记忆库时自动回溯近 50 条历史原话推荐音素/拼音近似变体，形成一键归并自动归一化闭环。
"""

import json
import queue
import re
import threading
import time
import uuid
from pathlib import Path

HABIT_SCHEMA_VERSION = 1
MAX_TRACKED_TERMS = 500
MAX_CLUSTERS = 120
MAX_PENDING_SUGGESTIONS = 30
MAX_DAILY_PROACTIVE_TIPS = 2

# 通用英文/技术泛词黑名单（避免把日常通用词当用户专属术语反复提示）
GENERIC_TERM_STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "have", "will", "your", "about",
    "into", "just", "like", "make", "need", "only", "over", "some", "than", "them", "then",
    "there", "these", "they", "time", "very", "what", "when", "where", "which", "while",
    "work", "would", "could", "should", "please", "thank", "thanks", "hello", "good",
    "test", "true", "false", "none", "null", "undefined", "error", "warn", "warning",
    "info", "debug", "trace", "http", "https", "html", "css", "url", "uri", "api", "app",
    "file", "path", "code", "data", "text", "list", "item", "user", "name", "type", "mode",
    "page", "view", "open", "save", "load", "copy", "edit", "help", "check", "start", "stop",
    "ok", "id", "ai", "ui", "ux", "os", "pc", "ip", "io", "db", "qa", "pm", "hr", "pr",
    "win", "mac", "ios", "exe", "png", "jpg", "pdf", "doc", "txt", "csv", "log", "tmp",
    "get", "post", "put", "delete", "patch", "head", "status", "result", "value", "key",
    "index", "main", "root", "local", "admin", "default", "config", "setting", "settings",
    "version", "update", "install", "download", "upload", "import", "export", "search",
    "windows", "google", "apple", "chrome", "microsoft", "english", "chinese",
    "redacted", "redacted_key", "redacted_token", "redacted_email", "redacted_phone", "redacted_secret", "redacted_path",
}

FILLER_RE = re.compile(r"(嗯+|呃+|啊+|那个|就是说?|然后呢?|反正|类似于|怎么样|什么之类的)")
CODE_NOISE_RE = re.compile(r"(Traceback\s*\(|File\s+\"|Exception:|Error:\s|https?://|\bdef\s+\w+\(|\bclass\s+\w+|</[a-z]+>|\{\s*\"[a-zA-Z0-9_]+\"\s*:|[A-Za-z]:\\[^\s]+\\)")
REDACTED_PLACEHOLDER_RE = re.compile(r"\[REDACTED_[A-Z_]+\]")
SECRET_REDACT_PATTERNS = [
    (re.compile(r"\bsk-[A-Za-z0-9_-]{12,}"), "[REDACTED_KEY]"),
    (re.compile(r"\bAIza[A-Za-z0-9_-]{18,}"), "[REDACTED_KEY]"),
    (re.compile(r"\bAQ\.[A-Za-z0-9._-]{18,}"), "[REDACTED_KEY]"),
    (re.compile(r"\b(?:gh[po]|github_pat)_[A-Za-z0-9_]{16,}"), "[REDACTED_TOKEN]"),
    (re.compile(r"\b(?:AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{12,}|Bearer\s+[A-Za-z0-9._-]{16,})"), "[REDACTED_TOKEN]"),
    (re.compile(r"(?i)\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*['\"]?[^\s,'\";]{4,}"), "[REDACTED_SECRET]"),
    (re.compile(r"(?:密码|口令|密钥)\s*(?:是|为|:|：)\s*[A-Za-z0-9!@#$%^&*._-]{4,}"), "[REDACTED_SECRET]"),
    (re.compile(r"(?:[A-Za-z]:[\\/][^\s,，。；;\"']+|[~]?/(?:Users|home|root|etc|var)/[^\s,，。；;\"']+)"), "[REDACTED_PATH]"),
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[REDACTED_EMAIL]"),
    (re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"), "[REDACTED_PHONE]"),
]

CAMEL_OR_TECH_RE = re.compile(
    r"\b(?:[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z]{2,6}\d*|[A-Za-z][A-Za-z0-9_-]{1,22}\.(?:py|js|ts|md|json|yaml|yml|toml|css|html|exe|iss|sh))\b"
)
PLAIN_EN_WORD_RE = re.compile(r"\b[A-Za-z][A-Za-z0-9_-]{3,24}\b")
HABIT_TRIGGER_RE = re.compile(r"(多模型|验收|不要编造|待验证|先出方案|确认后再|简体中文|不要遮挡|不重叠|轻量化|兼容|实机|自测|不要压缩|一次只问)")


def redact_sensitive_text(text: str) -> str:
    out = str(text or "")
    for rx, repl in SECRET_REDACT_PATTERNS:
        out = rx.sub(repl, out)
    return out


def _char_bigrams(s: str) -> set:
    clean = re.sub(r"[\s，。！？、；：（）()\[\]【】\"'`\-_,.:;!?]+", "", s)
    if len(clean) < 2:
        return set()
    return {clean[i:i + 2] for i in range(len(clean) - 1)}


def _jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    if inter == 0:
        return 0.0
    return inter / float(len(a | b))


def _is_noisy_log_or_code(text: str, is_bulk_paste: bool = False) -> bool:
    """门禁 1 & 2：长文代码/报错日志熔断 + 大段粘贴豁免"""
    if is_bulk_paste:
        return True
    s = str(text or "").strip()
    if len(s) < 6 or len(s) > 300:
        return True
    # 拒绝纯重复垃圾字符（如 11111111...）
    if len(set(re.sub(r"\s+", "", s))) <= 3:
        return True
    ascii_letters = len(re.findall(r"[A-Za-z0-9_{}()\[\]/\\.:;<>]", s))
    en_ratio = ascii_letters / max(1, len(s))
    noise_hits = len(CODE_NOISE_RE.findall(s))
    if noise_hits >= 2:
        return True
    if en_ratio > 0.65 and (noise_hits >= 1 or s.count("\n") >= 4):
        return True
    return False


class HabitManager:
    """轻量后台语言习惯与术语自动捕获管理器"""

    def __init__(self, file_path: Path, atomic_writer, glossary_mgr, snippets_mgr, history_loader=None, corrupt_backup=None):
        self.file_path = Path(file_path)
        self._atomic_write = atomic_writer
        self._glossary = glossary_mgr
        self._snippets = snippets_mgr
        self._history_loader = history_loader
        self._backup_corrupt = corrupt_backup
        self.lock = threading.RLock()
        self._data = self._load_or_init()
        self._q = queue.Queue(maxsize=32)
        self._dirty_count = 0
        self._last_flush = time.time()
        self._session_muted = False
        self._stop_evt = threading.Event()
        self._worker = threading.Thread(target=self._loop, name="HabitAnalyzer", daemon=True)
        self._worker.start()

    def _default_data(self) -> dict:
        return {
            "schemaVersion": HABIT_SCHEMA_VERSION,
            "enabled": True,
            "proactiveTipsEnabled": True,
            "dailyTipDate": time.strftime("%Y-%m-%d"),
            "dailyTipCount": 0,
            "updatedAt": int(time.time() * 1000),
            "termCounts": {},
            "habitClusters": [],
            "pendingSuggestions": [],
            "ignoredTerms": {},
            "ignoredHabits": [],
        }

    def _load_or_init(self) -> dict:
        d = self._default_data()
        if not self.file_path.exists():
            return d
        try:
            raw = json.loads(self.file_path.read_text(encoding="utf-8-sig"))
            if not isinstance(raw, dict):
                raise ValueError("habit_stats not dict")
            d.update({
                "enabled": bool(raw.get("enabled", True)),
                "proactiveTipsEnabled": bool(raw.get("proactiveTipsEnabled", True)),
                "dailyTipDate": str(raw.get("dailyTipDate") or time.strftime("%Y-%m-%d"))[:16],
                "dailyTipCount": max(0, int(raw.get("dailyTipCount") or 0)),
                "updatedAt": int(raw.get("updatedAt") or int(time.time() * 1000)),
                "termCounts": raw.get("termCounts") if isinstance(raw.get("termCounts"), dict) else {},
                "habitClusters": raw.get("habitClusters") if isinstance(raw.get("habitClusters"), list) else [],
                "pendingSuggestions": raw.get("pendingSuggestions") if isinstance(raw.get("pendingSuggestions"), list) else [],
                "ignoredTerms": raw.get("ignoredTerms") if isinstance(raw.get("ignoredTerms"), dict) else {},
                "ignoredHabits": raw.get("ignoredHabits") if isinstance(raw.get("ignoredHabits"), list) else [],
            })
            return d
        except Exception:
            if self._backup_corrupt:
                self._backup_corrupt(self.file_path)
            return d

    def _persist_locked(self):
        self._data["updatedAt"] = int(time.time() * 1000)
        # 30 天冷数据 LRU 裁剪，保证文件 < 80KB
        now_ms = self._data["updatedAt"]
        tc = self._data["termCounts"]
        if len(tc) > MAX_TRACKED_TERMS:
            cutoff = now_ms - 30 * 86400 * 1000
            items = sorted(
                tc.items(),
                key=lambda kv: (0 if int(kv[1].get("lastSeen") or 0) < cutoff else 1, int(kv[1].get("count") or 0), int(kv[1].get("lastSeen") or 0)),
            )
            self._data["termCounts"] = dict(items[-MAX_TRACKED_TERMS:])
        if len(self._data["habitClusters"]) > MAX_CLUSTERS:
            self._data["habitClusters"].sort(key=lambda x: (int(x.get("count") or 0), int(x.get("lastSeen") or 0)), reverse=True)
            self._data["habitClusters"] = self._data["habitClusters"][:MAX_CLUSTERS]
        self._data["pendingSuggestions"] = self._data["pendingSuggestions"][:MAX_PENDING_SUGGESTIONS]
        try:
            self._atomic_write(self.file_path, json.dumps(self._data, ensure_ascii=False, indent=2))
            self._dirty_count = 0
            self._last_flush = time.time()
        except Exception:
            pass

    def enqueue(self, text: str, raw_text: str = "", source_kind: str = "voice", is_bulk_paste: bool = False, session_id: str = ""):
        """非阻塞入队（队列满则丢弃最旧任务，绝不阻塞主线程/音频线程）"""
        if not self._data.get("enabled", True):
            return
        if _is_noisy_log_or_code(text, is_bulk_paste=is_bulk_paste):
            return
        item = {
            "text": redact_sensitive_text(text),
            "rawText": redact_sensitive_text(raw_text or text),
            "sourceKind": source_kind,
            "sessionId": session_id or time.strftime("%Y%m%d%H%M"),
            "ts": int(time.time() * 1000),
        }
        try:
            self._q.put_nowait(item)
        except queue.Full:
            try:
                self._q.get_nowait()
            except queue.Empty:
                pass
            try:
                self._q.put_nowait(item)
            except queue.Full:
                pass

    def _loop(self):
        while not self._stop_evt.is_set():
            try:
                item = self._q.get(timeout=3.0)
                self._analyze_item(item)
                self._dirty_count += 1
            except queue.Empty:
                pass
            except Exception:
                pass
            with self.lock:
                if self._dirty_count >= 5 or (self._dirty_count > 0 and time.time() - self._last_flush >= 15.0):
                    self._persist_locked()

    def _existing_glossary_keys(self) -> set:
        keys = set()
        try:
            snap = self._glossary.snapshot()
            for e in snap.get("entries") or []:
                c = str(e.get("canonical") or "").strip().lower()
                if c:
                    keys.add(c)
                    keys.add(re.sub(r"[\s_-]+", "", c))
                for a in (e.get("aliases") or []):
                    al = str(a or "").strip().lower()
                    if al:
                        keys.add(al)
                for b in (e.get("blacklist") or []):
                    bl = str(b or "").strip().lower()
                    if bl:
                        keys.add(bl)
        except Exception:
            pass
        return keys

    def _existing_snippet_bigrams(self) -> list:
        res = []
        try:
            snap = self._snippets.snapshot()
            for e in snap.get("entries") or []:
                res.append(_char_bigrams(e.get("content") or ""))
        except Exception:
            pass
        return res

    def _find_history_variants(self, canonical: str) -> list:
        """回溯近 50 条历史原话，查找与候选术语发音/拼写近似的变体供一键归并"""
        if not self._history_loader:
            return []
        try:
            from glossary_engine import en_phonetic_skeleton, ratio_sim
            c_low = canonical.strip().lower()
            c_skel = en_phonetic_skeleton(canonical)
            if not c_skel or len(c_skel) < 3:
                return []
            items = (self._history_loader() or [])[:50]
            found = []
            seen = {c_low}
            for it in items:
                src = str(it.get("source") or "")
                for tok in re.findall(r"[A-Za-z][A-Za-z0-9_-]{2,24}", src):
                    tl = tok.lower()
                    if tl in seen or tl in GENERIC_TERM_STOPWORDS:
                        continue
                    t_skel = en_phonetic_skeleton(tok)
                    if not t_skel:
                        continue
                    if max(ratio_sim(c_skel, t_skel), ratio_sim(c_low, tl)) >= 0.72:
                        seen.add(tl)
                        found.append(tok)
                        if len(found) >= 5:
                            return found
            return found
        except Exception:
            return []

    def _analyze_item(self, item: dict):
        text = item["text"]
        ts = item["ts"]
        sess = item["sessionId"]
        existing_gl = self._existing_glossary_keys()

        # ---------- 1. 英文/技术专有名词捕获（门禁 3：先剥离脱敏占位符，单句最多提取 2 个候选） ----------
        scan_text = REDACTED_PLACEHOLDER_RE.sub(" ", text)
        picked_terms = []
        seen_in_msg = set()
        for m in CAMEL_OR_TECH_RE.finditer(scan_text):
            tok = m.group(0).strip()
            low = tok.lower()
            norm = re.sub(r"[\s_-]+", "", low)
            if low in GENERIC_TERM_STOPWORDS or low in existing_gl or norm in existing_gl or low in seen_in_msg:
                continue
            seen_in_msg.add(low)
            feat = "camel_or_tech"
            picked_terms.append((low, tok, feat, 2))
            if len(picked_terms) >= 2:
                break

        if len(picked_terms) < 2:
            for m in PLAIN_EN_WORD_RE.finditer(scan_text):
                tok = m.group(0).strip()
                low = tok.lower()
                norm = re.sub(r"[\s_-]+", "", low)
                if low in GENERIC_TERM_STOPWORDS or low in existing_gl or norm in existing_gl or low in seen_in_msg:
                    continue
                if tok.isdigit() or len(tok) < 4:
                    continue
                seen_in_msg.add(low)
                picked_terms.append((low, tok, "plain_en", 3))
                if len(picked_terms) >= 2:
                    break

        # ---------- 2. 固定句式 / 个人口癖习惯捕获（门禁 3：单句最多提取 3 个片段） ----------
        cleaned = FILLER_RE.sub("", text)
        clauses = [c.strip() for c in re.split(r"[，。！？；\n,!?]+", cleaned) if 6 <= len(c.strip()) <= 32]
        habit_clauses = []
        for c in clauses:
            if HABIT_TRIGGER_RE.search(c):
                habit_clauses.append(c)
                if len(habit_clauses) >= 3:
                    break
        if not habit_clauses and clauses:
            if len(clauses[-1]) >= 8:
                habit_clauses.append(clauses[-1])

        with self.lock:
            ignored_terms = self._data["ignoredTerms"]
            pending = self._data["pendingSuggestions"]
            pending_keys = {(p.get("kind"), str(p.get("key") or "").lower()) for p in pending}

            for low, disp, feat, min_sessions in picked_terms:
                ig_until = int(ignored_terms.get(low) or 0)
                if ig_until == -1 or ig_until > ts:
                    continue
                rec = self._data["termCounts"].get(low) or {
                    "display": disp, "count": 0, "sessions": [], "lastSeen": 0, "feature": feat, "sample": text[:80]
                }
                rec["count"] = int(rec.get("count") or 0) + 1
                rec["lastSeen"] = ts
                rec["sample"] = text[:80]
                # 优先保留驼峰/大写形态
                if any(ch.isupper() for ch in disp) and not any(ch.isupper() for ch in str(rec.get("display") or "")):
                    rec["display"] = disp
                sessions = list(rec.get("sessions") or [])
                if sess not in sessions:
                    sessions.append(sess)
                rec["sessions"] = sessions[-10:]
                self._data["termCounts"][low] = rec

                # 门禁 4：要求跨会话（驼峰强专名 >=2 独立会话，普通英文词 >=3 独立会话）
                if len(rec["sessions"]) >= min_sessions and ("glossary_term", low) not in pending_keys:
                    variants = self._find_history_variants(rec["display"])
                    pending.insert(0, {
                        "id": f"sug_{uuid.uuid4().hex[:8]}",
                        "kind": "glossary_term",
                        "key": low,
                        "display": rec["display"],
                        "reason": f"已在 {len(rec['sessions'])} 次对话中出现 {rec['count']} 次",
                        "sample": rec["sample"],
                        "suggestedVariants": variants,
                        "suggestedContext": [],
                        "score": 0.92 if feat == "camel_or_tech" else 0.80,
                        "createdAt": ts,
                        "archived": False,
                    })
                    pending_keys.add(("glossary_term", low))

            # 习惯聚类（跨 >=3 独立会话且不与现有常用库重复）
            existing_snp_bg = self._existing_snippet_bigrams()
            ignored_habits = set(self._data.get("ignoredHabits") or [])
            for cl in habit_clauses:
                bg = _char_bigrams(cl)
                if len(bg) < 4:
                    continue
                if any(_jaccard(bg, sbg) >= 0.55 for sbg in existing_snp_bg):
                    continue
                if any(_jaccard(bg, _char_bigrams(ih)) >= 0.65 for ih in ignored_habits):
                    continue
                matched = None
                for hc in self._data["habitClusters"]:
                    if _jaccard(bg, _char_bigrams(hc.get("canonicalSample") or "")) >= 0.62:
                        matched = hc
                        break
                if matched is None:
                    matched = {
                        "id": f"hc_{uuid.uuid4().hex[:6]}",
                        "canonicalSample": cl,
                        "count": 1,
                        "sessions": [sess],
                        "positionHint": "suffix",
                        "lastSeen": ts,
                    }
                    self._data["habitClusters"].append(matched)
                else:
                    matched["count"] = int(matched.get("count") or 0) + 1
                    matched["lastSeen"] = ts
                    ss = list(matched.get("sessions") or [])
                    if sess not in ss:
                        ss.append(sess)
                    matched["sessions"] = ss[-10:]
                    if len(cl) > len(matched["canonicalSample"]) and len(cl) <= 32:
                        matched["canonicalSample"] = cl

                hc_key = matched["id"].lower()
                if len(matched["sessions"]) >= 3 and ("snippet_habit", hc_key) not in pending_keys:
                    pending.insert(0, {
                        "id": f"sug_{uuid.uuid4().hex[:8]}",
                        "kind": "snippet_habit",
                        "key": hc_key,
                        "display": matched["canonicalSample"],
                        "reason": f"常说固定要求（{len(matched['sessions'])} 次对话共出现 {matched['count']} 次）",
                        "sample": text[:80],
                        "positionHint": matched.get("positionHint") or "suffix",
                        "score": 0.86,
                        "createdAt": ts,
                        "archived": False,
                    })
                    pending_keys.add(("snippet_habit", hc_key))

            self._data["pendingSuggestions"] = pending[:MAX_PENDING_SUGGESTIONS]

    def get_suggestions(self, include_proactive_flag: bool = True) -> dict:
        with self.lock:
            today = time.strftime("%Y-%m-%d")
            if self._data.get("dailyTipDate") != today:
                self._data["dailyTipDate"] = today
                self._data["dailyTipCount"] = 0
            pending = list(self._data.get("pendingSuggestions") or [])
            can_proactive = (
                include_proactive_flag
                and bool(self._data.get("enabled", True))
                and bool(self._data.get("proactiveTipsEnabled", True))
                and (not self._session_muted)
                and int(self._data.get("dailyTipCount") or 0) < MAX_DAILY_PROACTIVE_TIPS
            )
            top_proactive = None
            if can_proactive:
                for p in pending:
                    if not p.get("archived"):
                        top_proactive = dict(p)
                        break
            return {
                "ok": True,
                "enabled": bool(self._data.get("enabled", True)),
                "proactiveTipsEnabled": bool(self._data.get("proactiveTipsEnabled", True)),
                "pendingCount": len(pending),
                "proactiveSuggestion": top_proactive,
                "suggestions": pending,
            }

    def mark_proactive_shown(self, sug_id: str):
        with self.lock:
            today = time.strftime("%Y-%m-%d")
            if self._data.get("dailyTipDate") != today:
                self._data["dailyTipDate"] = today
                self._data["dailyTipCount"] = 0
            self._data["dailyTipCount"] = int(self._data.get("dailyTipCount") or 0) + 1
            for p in self._data["pendingSuggestions"]:
                if p.get("id") == sug_id:
                    p["archived"] = True
                    break
            self._persist_locked()

    def handle_action(self, payload: dict) -> dict:
        action = str((payload or {}).get("action") or "").strip()
        sug_id = str((payload or {}).get("id") or "").strip()

        with self.lock:
            if action == "clear_all":
                self._data["pendingSuggestions"] = []
                self._persist_locked()
                return {"ok": True, "message": "已清空待确认习惯箱。", **self.get_suggestions(False)}

            sug = next((p for p in self._data["pendingSuggestions"] if p.get("id") == sug_id), None)
            if not sug:
                return {"ok": False, "message": "该候选条已处理或不存在。"}

            if action == "archive":
                sug["archived"] = True
                self._persist_locked()
                return {"ok": True, "message": "已收入待确认习惯箱。", **self.get_suggestions(False)}

            if action == "snooze_7d":
                self._session_muted = True
                until_ms = int(time.time() * 1000) + 7 * 86400 * 1000
                if sug["kind"] == "glossary_term":
                    self._data["ignoredTerms"][sug["key"]] = until_ms
                self._data["pendingSuggestions"] = [p for p in self._data["pendingSuggestions"] if p.get("id") != sug_id]
                self._persist_locked()
                return {"ok": True, "message": "7 天内不再提示该条。", **self.get_suggestions(False)}

            if action == "ignore_forever":
                self._session_muted = True
                if sug["kind"] == "glossary_term":
                    self._data["ignoredTerms"][sug["key"]] = -1
                else:
                    self._data["ignoredHabits"].append(sug["display"])
                    self._data["ignoredHabits"] = self._data["ignoredHabits"][-200:]
                self._data["pendingSuggestions"] = [p for p in self._data["pendingSuggestions"] if p.get("id") != sug_id]
                self._persist_locked()
                return {"ok": True, "message": "已加入永久忽略名单。", **self.get_suggestions(False)}

            if action == "accept_glossary":
                canonical = str(payload.get("canonical") or sug.get("display") or "").strip()[:48]
                aliases = payload.get("aliases")
                if aliases is None:
                    aliases = sug.get("suggestedVariants") or []
                ctx_words = payload.get("contextWords") or sug.get("suggestedContext") or []
                if not canonical:
                    return {"ok": False, "message": "术语标准写法不能为空。"}
                # 个人记忆库优先：打上 origin="user" 与 userModified=True
                snap = self._glossary.snapshot()
                entries = list(snap.get("entries") or [])
                exist = next((e for e in entries if str(e.get("canonical") or "").lower() == canonical.lower()), None)
                if exist:
                    exist["origin"] = "user"
                    exist["userModified"] = True
                    exist["aliases"] = list(dict.fromkeys(list(exist.get("aliases") or []) + [str(a).strip() for a in aliases if str(a).strip()]))
                else:
                    entries.insert(0, {
                        "id": f"usr_term_{uuid.uuid4().hex[:8]}",
                        "canonical": canonical,
                        "category": "user",
                        "aliases": [str(a).strip() for a in aliases if str(a).strip()],
                        "contextWords": [str(c).strip() for c in ctx_words if str(c).strip()],
                        "blacklist": [],
                        "enabled": True,
                        "origin": "user",
                        "userModified": True,
                    })
                self._glossary.save({"entries": entries})
                self._data["pendingSuggestions"] = [p for p in self._data["pendingSuggestions"] if p.get("id") != sug_id]
                self._persist_locked()
                return {"ok": True, "message": f"已将「{canonical}」加入个人记忆库（优先级高于常用词）并启用自动归一化。", **self.get_suggestions(False)}

            if action == "accept_snippet":
                title = str(payload.get("title") or sug.get("display")[:12] or "个人习惯").strip()[:32]
                content = str(payload.get("content") or sug.get("display") or "").strip()[:800]
                pos = str(payload.get("position") or sug.get("positionHint") or "suffix").strip()
                auto_ins = bool(payload.get("autoInsert", True))
                self._snippets.add_or_update_entry({
                    "id": f"usr_snp_{uuid.uuid4().hex[:8]}",
                    "title": title,
                    "chipLabel": title[:8],
                    "content": content,
                    "position": pos,
                    "injectStage": "post_append",
                    "autoInsert": auto_ins,
                    "enabled": True,
                    "category": "固定习惯",
                    "showAsChip": True,
                    "origin": "habit_mined",
                    "userModified": True,
                })
                self._data["pendingSuggestions"] = [p for p in self._data["pendingSuggestions"] if p.get("id") != sug_id]
                self._persist_locked()
                return {"ok": True, "message": f"已将「{title}」固定至个人常用库。", **self.get_suggestions(False)}

            return {"ok": False, "message": f"未知操作：{action}"}

    def update_settings(self, patch: dict) -> dict:
        with self.lock:
            if "enabled" in (patch or {}):
                self._data["enabled"] = bool(patch["enabled"])
            if "proactiveTipsEnabled" in (patch or {}):
                self._data["proactiveTipsEnabled"] = bool(patch["proactiveTipsEnabled"])
            self._persist_locked()
            return self.get_suggestions(False)
