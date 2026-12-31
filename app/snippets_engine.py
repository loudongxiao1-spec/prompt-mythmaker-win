# -*- coding: utf-8 -*-
"""
（土豆姐版）提示词翻译器 v7.0 · 个人「常用库」与固定习惯双轨引擎（snippets_engine.py）
核心特性：
1. 独立落盘 DATA_DIR/snippets.json，支持自定义开头语(prefix)、结尾语(suffix)、指定位置插槽(anchor)、仅手动补充(manual)与纯填空脚手架(cursor_insert)；
2. 三层源译分离 + 双轨防重复注入（pre_translate 译前约束 / post_append 译后直拼），SHA-1 短指纹 + 关键词语义防重 + 互斥组仲裁，彻底根治重译雪球膨胀；
3. 消息下方「补充提示框」自定义标题、分组与展示配置；
4. 三向合并线上同步（绝不覆盖用户自定义与墓碑删除项）+ JSON / Markdown / CSV(UTF-8 BOM + 防公式注入) 导出导入。
"""

import csv
import hashlib
import io
import json
import re
import threading
import time
import uuid
from pathlib import Path

SNIPPETS_SCHEMA_VERSION = 1
MAX_SNIPPET_ENTRIES = 500
MAX_AUTO_SUFFIX_CHARS_DEFAULT = 900

VALID_POSITIONS = ("prefix", "suffix", "anchor", "manual", "cursor_insert")
VALID_STAGES = ("pre_translate", "post_append", "hybrid")
VALID_FALLBACKS = ("prefix", "suffix", "skip")
VALID_BAR_MODES = ("off", "post", "both")
VALID_CLICK_ACTIONS = ("append", "retranslate")

# 预设 8 条固定习惯模板（基于真实高频习惯提炼；默认仅开启高频 5 条，总字数精炼防臃肿）
DEFAULT_SNIPPET_ENTRIES = [
    {
        "id": "snp_multi_model",
        "title": "多模型协作执行与互评",
        "chipLabel": "多模型协作",
        "content": "复杂方案与核心实现请采用多模型协作：不同模型独立出稿并交叉评审风险，最后汇总定稿并标注分歧点。",
        "position": "suffix",
        "anchorPattern": "",
        "anchorFallback": "suffix",
        "injectStage": "post_append",
        "mutexGroup": "",
        "autoInsert": True,
        "enabled": True,
        "category": "多模型协作",
        "showAsChip": True,
        "sortOrder": 10,
        "usageCount": 0,
        "dedupKeywords": ["多模型", "交叉评审"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_independent_qa",
        "title": "独立验收官实机复核",
        "chipLabel": "独立验收",
        "content": "交付前请安排独立验收视角，按真实运行路径逐项实测并留存证据（日志/截图/测试结果）；未通过验收不要声称已完成。",
        "position": "suffix",
        "anchorPattern": "",
        "anchorFallback": "suffix",
        "injectStage": "post_append",
        "mutexGroup": "",
        "autoInsert": True,
        "enabled": True,
        "category": "验收要求",
        "showAsChip": True,
        "sortOrder": 20,
        "usageCount": 0,
        "dedupKeywords": ["验收", "真实运行路径"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_raw_source_verify",
        "title": "先查一手资料、不编造待验证",
        "chipLabel": "一手核验",
        "content": "涉及事实、接口、地区限制或开源方案时先核对官方文档或源码；无法证实的内容一律标注“待验证”，严禁编造参数。",
        "position": "prefix",
        "anchorPattern": "",
        "anchorFallback": "prefix",
        "injectStage": "pre_translate",
        "mutexGroup": "",
        "autoInsert": True,
        "enabled": True,
        "category": "固定习惯",
        "showAsChip": True,
        "sortOrder": 30,
        "usageCount": 0,
        "dedupKeywords": ["待验证", "不要编造"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_no_compress_one_q",
        "title": "不压缩需求、单问关键问题",
        "chipLabel": "不漏细节",
        "content": "完整保留每一项需求、顺序与约束，不要擅自省略；若缺少关键决策信息，一次只向我追问 1 个最关键问题。",
        "position": "prefix",
        "anchorPattern": "",
        "anchorFallback": "prefix",
        "injectStage": "pre_translate",
        "mutexGroup": "",
        "autoInsert": True,
        "enabled": True,
        "category": "固定习惯",
        "showAsChip": False,
        "sortOrder": 40,
        "usageCount": 0,
        "dedupKeywords": ["不要猜测", "最关键"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_zh_cn_always",
        "title": "全简体中文思考与输出",
        "chipLabel": "简体中文",
        "content": "全程使用简体中文思考、沟通与编写说明文档（代码标识符、命令、文件路径与原始报错保持英文原样）。",
        "position": "suffix",
        "anchorPattern": "",
        "anchorFallback": "suffix",
        "injectStage": "post_append",
        "mutexGroup": "",
        "autoInsert": True,
        "enabled": True,
        "category": "结尾语",
        "showAsChip": False,
        "sortOrder": 50,
        "usageCount": 0,
        "dedupKeywords": ["简体中文"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_plan_first",
        "title": "先出方案再确认动手",
        "chipLabel": "先出方案",
        "content": "请先输出清晰方案、改动范围与验收标准，等我确认后再修改代码或执行高风险操作。",
        "position": "prefix",
        "anchorPattern": "",
        "anchorFallback": "prefix",
        "injectStage": "hybrid",
        "mutexGroup": "",
        "autoInsert": False,
        "enabled": True,
        "category": "开头语",
        "showAsChip": True,
        "sortOrder": 60,
        "usageCount": 0,
        "dedupKeywords": ["先输出", "确认后再"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_apple_ui_guard",
        "title": "苹果级 UI 防重叠与可读性",
        "chipLabel": "UI防重叠",
        "content": "界面改动需保证信息层级清晰、留白充足、高对比度与对齐规范，严禁文字/按钮/菜单重叠遮挡或字号过小，多尺寸实拍验收。",
        "position": "anchor",
        "anchorPattern": "【验收",
        "anchorFallback": "suffix",
        "injectStage": "post_append",
        "mutexGroup": "",
        "autoInsert": False,
        "enabled": True,
        "category": "界面与兼容",
        "showAsChip": True,
        "sortOrder": 70,
        "usageCount": 0,
        "dedupKeywords": ["重叠", "遮挡"],
        "origin": "preset",
        "userModified": False,
    },
    {
        "id": "snp_win_compat",
        "title": "Win10/11 跨机兼容与轻量化",
        "chipLabel": "Win兼容",
        "content": "打包与运行路径需兼容其他 Windows 10/11 电脑：不写死本机路径、保留用户个人数据不丢失，并保持程序轻量化低内存占用。",
        "position": "manual",
        "anchorPattern": "",
        "anchorFallback": "suffix",
        "injectStage": "post_append",
        "mutexGroup": "",
        "autoInsert": False,
        "enabled": True,
        "category": "界面与兼容",
        "showAsChip": True,
        "sortOrder": 80,
        "usageCount": 0,
        "dedupKeywords": ["Windows 10", "轻量化"],
        "origin": "preset",
        "userModified": False,
    },
]


def _norm_for_fp(text: str) -> str:
    return re.sub(r"[\s，。！？、；：（）()\[\]【】《》“”‘’\"'`\-_,.:;!?]+", "", str(text or "").lower())


def compute_fingerprint(text: str) -> str:
    norm = _norm_for_fp(text)
    if not norm:
        return ""
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:8]


def _safe_int(val, default: int = 0) -> int:
    try:
        if val is None or isinstance(val, bool):
            return default
        return int(val)
    except (ValueError, TypeError):
        return default


def _csv_safe_cell(val: str) -> str:
    """防 Excel CSV 公式注入（CSV Injection）：对以 = + - @ \t \r（含前导空白）开头的字段前置单引号"""
    s = str(val or "").replace("\r\n", " ").replace("\n", " ")
    stripped = s.lstrip(" \t")
    if stripped and stripped[0] in ("=", "+", "-", "@"):
        return "'" + s
    if s and s[0] in ("\t", "\r"):
        return "'" + s
    return s


def _sanitize_snippet_entry(raw: dict, idx: int = 0) -> dict:
    if not isinstance(raw, dict):
        return None
    title = str(raw.get("title") or "").strip()[:40]
    content = str(raw.get("content") or "").strip()[:1200]
    if not title or not content:
        return None
    sid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(raw.get("id") or f"usr_snp_{uuid.uuid4().hex[:8]}"))[:48]
    chip_label = str(raw.get("chipLabel") or "").strip()[:12] or title[:8]
    pos = str(raw.get("position") or "suffix").strip()
    if pos not in VALID_POSITIONS:
        pos = "suffix"
    stage = str(raw.get("injectStage") or "post_append").strip()
    if stage not in VALID_STAGES:
        stage = "post_append"
    fb = str(raw.get("anchorFallback") or "suffix").strip()
    if fb not in VALID_FALLBACKS:
        fb = "suffix"
    auto_insert = False if pos in ("manual", "cursor_insert") else bool(raw.get("autoInsert", False))
    kws = []
    seen_kw = set()
    raw_kws = raw.get("dedupKeywords")
    if not isinstance(raw_kws, list):
        raw_kws = []
    for k in raw_kws:
        ks = str(k or "").strip()[:24]
        if ks and ks.lower() not in seen_kw:
            seen_kw.add(ks.lower())
            kws.append(ks)
        if len(kws) >= 6:
            break
    origin = str(raw.get("origin") or "user").strip()
    if origin not in ("preset", "user", "remote", "habit_mined"):
        origin = "user"
    return {
        "id": sid,
        "title": title,
        "chipLabel": chip_label,
        "content": content,
        "position": pos,
        "anchorPattern": str(raw.get("anchorPattern") or "").strip()[:64],
        "anchorFallback": fb,
        "injectStage": stage,
        "mutexGroup": str(raw.get("mutexGroup") or "").strip()[:24],
        "autoInsert": auto_insert,
        "enabled": bool(raw.get("enabled", True)),
        "category": str(raw.get("category") or "固定习惯").strip()[:20] or "固定习惯",
        "showAsChip": bool(raw.get("showAsChip", True)),
        "sortOrder": _safe_int(raw.get("sortOrder"), (idx + 1) * 10),
        "usageCount": max(0, _safe_int(raw.get("usageCount"), 0)),
        "lastUsedAt": max(0, _safe_int(raw.get("lastUsedAt"), 0)),
        "dedupFingerprint": compute_fingerprint(content),
        "dedupKeywords": kws,
        "origin": origin,
        "userModified": bool(raw.get("userModified", origin == "user")),
        "updatedAt": _safe_int(raw.get("updatedAt"), int(time.time() * 1000)),
    }


def _build_default_payload() -> dict:
    entries = [_sanitize_snippet_entry(e, i) for i, e in enumerate(DEFAULT_SNIPPET_ENTRIES)]
    return {
        "schemaVersion": SNIPPETS_SCHEMA_VERSION,
        "rev": 1,
        "enabled": True,
        "maxAutoSuffixChars": MAX_AUTO_SUFFIX_CHARS_DEFAULT,
        "supplementBarTitle": "还需要补充什么？",
        "supplementBarMode": "both",
        "supplementClickAction": "append",
        "remoteBaseVersion": "2026.12.31",
        "deletedRemoteIds": [],
        "entries": [e for e in entries if e],
    }


def _insert_at_anchor(body: str, snippet_text: str, anchor: str, fallback: str) -> str:
    if not body:
        return snippet_text
    if anchor:
        # 1. 支持占位符直接替换，例如 {{验收要求}}
        if anchor.startswith("{{") and anchor.endswith("}}") and anchor in body:
            return body.replace(anchor, snippet_text, 1)
        # 2. 支持指定章节标题/关键词前插入（如 "【验收" 之前）
        pos = body.find(anchor)
        if pos >= 0:
            before = body[:pos].rstrip()
            after = body[pos:].lstrip()
            if before:
                return f"{before}\n\n{snippet_text}\n\n{after}"
            return f"{snippet_text}\n\n{after}"
    if fallback == "prefix":
        return f"{snippet_text}\n\n{body}"
    if fallback == "skip":
        return body
    return f"{body}\n\n{snippet_text}"


class SnippetsManager:
    """线程安全的个人常用库与固定习惯双轨管理器"""

    def __init__(self, file_path: Path, atomic_writer, corrupt_backup=None):
        self.file_path = Path(file_path)
        self._atomic_write = atomic_writer
        self._backup_corrupt = corrupt_backup
        self.lock = threading.RLock()
        self._data = self._load_or_init()

    def _load_or_init(self) -> dict:
        default_data = _build_default_payload()
        if not self.file_path.exists():
            try:
                self._atomic_write(self.file_path, json.dumps(default_data, ensure_ascii=False, indent=2))
            except Exception:
                pass
            return default_data
        try:
            raw = json.loads(self.file_path.read_text(encoding="utf-8-sig"))
            if not isinstance(raw, dict):
                raise ValueError("snippets.json root not dict")
            entries = []
            seen = set()
            for idx, item in enumerate(raw.get("entries") or []):
                clean = _sanitize_snippet_entry(item, idx)
                if clean and clean["id"] not in seen:
                    seen.add(clean["id"])
                    entries.append(clean)
            entries.sort(key=lambda x: (x["sortOrder"], x["id"]))
            bar_mode = str(raw.get("supplementBarMode") or "both")
            if bar_mode not in VALID_BAR_MODES:
                bar_mode = "both"
            click_act = str(raw.get("supplementClickAction") or "append")
            if click_act not in VALID_CLICK_ACTIONS:
                click_act = "append"
            deleted = [str(x)[:48] for x in (raw.get("deletedRemoteIds") or []) if str(x or "").strip()][:500]
            return {
                "schemaVersion": SNIPPETS_SCHEMA_VERSION,
                "rev": max(1, int(raw.get("rev") or 1)),
                "enabled": bool(raw.get("enabled", True)),
                "maxAutoSuffixChars": max(200, min(3000, int(raw.get("maxAutoSuffixChars") or MAX_AUTO_SUFFIX_CHARS_DEFAULT))),
                "supplementBarTitle": str(raw.get("supplementBarTitle") or "还需要补充什么？").strip()[:16] or "还需要补充什么？",
                "supplementBarMode": bar_mode,
                "supplementClickAction": click_act,
                "remoteBaseVersion": str(raw.get("remoteBaseVersion") or "2026.12.31")[:32],
                "deletedRemoteIds": deleted,
                "entries": entries,
            }
        except Exception:
            if self._backup_corrupt:
                self._backup_corrupt(self.file_path)
            return default_data

    def _persist(self):
        self._atomic_write(self.file_path, json.dumps(self._data, ensure_ascii=False, indent=2))

    def snapshot(self) -> dict:
        with self.lock:
            return json.loads(json.dumps(self._data, ensure_ascii=False))

    def save(self, patch: dict) -> dict:
        with self.lock:
            if not isinstance(patch, dict):
                raise ValueError("常用库配置格式错误。")
            if patch.get("reset"):
                self._data = _build_default_payload()
                self._persist()
                return self.snapshot()

            cur = self._data
            if "enabled" in patch:
                cur["enabled"] = bool(patch["enabled"])
            if "maxAutoSuffixChars" in patch:
                cur["maxAutoSuffixChars"] = max(200, min(3000, _safe_int(patch["maxAutoSuffixChars"], MAX_AUTO_SUFFIX_CHARS_DEFAULT)))
            if "supplementBarTitle" in patch:
                t = str(patch["supplementBarTitle"] or "").strip()[:16]
                if t:
                    cur["supplementBarTitle"] = t
            if "supplementBarMode" in patch and str(patch["supplementBarMode"]) in VALID_BAR_MODES:
                cur["supplementBarMode"] = str(patch["supplementBarMode"])
            if "supplementClickAction" in patch and str(patch["supplementClickAction"]) in VALID_CLICK_ACTIONS:
                cur["supplementClickAction"] = str(patch["supplementClickAction"])

            if "entries" in patch and isinstance(patch["entries"], list):
                if len(patch["entries"]) > MAX_SNIPPET_ENTRIES:
                    raise ValueError(f"常用库最多支持 {MAX_SNIPPET_ENTRIES} 条记录。")
                old_map = {e["id"]: e for e in cur["entries"]}
                new_entries = []
                new_ids = set()
                for idx, raw_e in enumerate(patch["entries"]):
                    clean = _sanitize_snippet_entry(raw_e, idx)
                    if not clean or clean["id"] in new_ids:
                        continue
                    old_e = old_map.get(clean["id"])
                    if old_e:
                        if not str(raw_e.get("origin") or "").strip():
                            clean["origin"] = old_e.get("origin") or clean["origin"]
                        if old_e.get("userModified"):
                            clean["userModified"] = True
                        if (
                            old_e["title"] != clean["title"]
                            or old_e["content"] != clean["content"]
                            or old_e["position"] != clean["position"]
                            or old_e["enabled"] != clean["enabled"]
                            or old_e["autoInsert"] != clean["autoInsert"]
                            or old_e["chipLabel"] != clean["chipLabel"]
                            or old_e.get("sortOrder") != clean.get("sortOrder")
                            or old_e.get("injectStage") != clean.get("injectStage")
                            or old_e.get("anchorPattern") != clean.get("anchorPattern")
                            or old_e.get("anchorFallback") != clean.get("anchorFallback")
                            or old_e.get("showAsChip") != clean.get("showAsChip")
                        ):
                            clean["userModified"] = True
                    new_ids.add(clean["id"])
                    new_entries.append(clean)

                # 记录被用户主动删除的预置/远端条目到墓碑表，同步时绝不复活
                deleted_set = set(cur.get("deletedRemoteIds") or [])
                for old_id, old_e in old_map.items():
                    if old_id not in new_ids and old_e.get("origin") in ("preset", "remote"):
                        deleted_set.add(old_id)
                cur["deletedRemoteIds"] = sorted(deleted_set)[:500]
                new_entries.sort(key=lambda x: (x["sortOrder"], x["id"]))
                cur["entries"] = new_entries

            cur["rev"] = int(cur.get("rev") or 1) + 1
            self._persist()
            return self.snapshot()

    def add_or_update_entry(self, entry: dict) -> dict:
        with self.lock:
            clean = _sanitize_snippet_entry(entry, len(self._data["entries"]))
            if not clean:
                raise ValueError("常用库条目标题与内容均不能为空。")
            clean["userModified"] = True
            entries = list(self._data["entries"])
            idx = next((i for i, e in enumerate(entries) if e["id"] == clean["id"]), -1)
            if idx >= 0:
                entries[idx] = clean
            else:
                if len(entries) >= MAX_SNIPPET_ENTRIES:
                    raise ValueError(f"常用库已达上限 {MAX_SNIPPET_ENTRIES} 条。")
                entries.insert(0, clean)
            self._data["entries"] = entries
            self._data["rev"] = int(self._data.get("rev") or 1) + 1
            self._persist()
            return clean

    def get_pre_translate_habits(self, selected_ids=None) -> list:
        """收集译前轨道（pre_translate / hybrid）的结构化约束摘要，绝不污染原话 source"""
        with self.lock:
            if not self._data.get("enabled", True):
                return []
            sel_set = set(str(x) for x in (selected_ids or []))
            picked = []
            used_mutex = set()
            for e in self._data["entries"]:
                if not e.get("enabled"):
                    continue
                if e.get("injectStage") not in ("pre_translate", "hybrid"):
                    continue
                if not (e.get("autoInsert") or e["id"] in sel_set):
                    continue
                mg = e.get("mutexGroup") or ""
                if mg and mg in used_mutex:
                    continue
                if mg:
                    used_mutex.add(mg)
                picked.append({
                    "id": e["id"],
                    "title": e["title"],
                    "position": e["position"],
                    "content": e["content"],
                })
            return picked

    def compose_final_prompt(
        self,
        core_body: str,
        selected_ids=None,
        excluded_ids=None,
        disposition: str = "rewritten",
        include_auto: bool = True,
        bump_usage: bool = False,
    ) -> dict:
        """
        三层源译分离幂等装配：core_body + (手动 selected_ids ∪ 自动 autoInsert) - excluded_ids
        返回 finalBody、appliedSnippets、skippedSnippets（重复命中指纹/关键词被自动跳过）
        """
        body = str(core_body or "").strip()
        if not body or disposition in ("clarification", "unchanged"):
            return {
                "finalBody": body,
                "coreBody": body,
                "appliedIds": [],
                "appliedSnippets": [],
                "skippedSnippets": [],
            }

        with self.lock:
            if not self._data.get("enabled", True) and not selected_ids:
                return {
                    "finalBody": body,
                    "coreBody": body,
                    "appliedIds": [],
                    "appliedSnippets": [],
                    "skippedSnippets": [],
                }
            sel_set = set(str(x) for x in (selected_ids or []))
            exc_set = set(str(x) for x in (excluded_ids or []))
            max_chars = int(self._data.get("maxAutoSuffixChars") or MAX_AUTO_SUFFIX_CHARS_DEFAULT)

            # 按手动优先 + sortOrder 排序，支持 mutexGroup 仲裁
            candidates = []
            for e in self._data["entries"]:
                if not e.get("enabled"):
                    continue
                if e["id"] in exc_set:
                    continue
                if e.get("position") == "cursor_insert":
                    continue
                stage = e.get("injectStage") or "post_append"
                is_manual_pick = e["id"] in sel_set
                is_auto_pick = include_auto and bool(self._data.get("enabled", True)) and bool(e.get("autoInsert"))
                if stage == "pre_translate" and not is_manual_pick:
                    continue
                if is_manual_pick or is_auto_pick:
                    candidates.append((0 if is_manual_pick else 1, e["sortOrder"], e, is_manual_pick))

            candidates.sort(key=lambda x: (x[0], x[1], x[2]["id"]))

            norm_body = _norm_for_fp(body)
            used_mutex = set()
            applied_prefixes = []
            applied_anchors = []
            applied_suffixes = []
            applied_meta = []
            skipped_meta = []
            auto_chars_used = 0
            now_ms = int(time.time() * 1000)

            for _prio, _ord, e, is_manual in candidates:
                mg = e.get("mutexGroup") or ""
                if mg and mg in used_mutex:
                    skipped_meta.append({"id": e["id"], "title": e["title"], "reason": "mutex"})
                    continue

                # 幂等去重：正文归一化子串或全部关键词已命中则自动跳过
                norm_content = _norm_for_fp(e["content"])
                dup_hit = False
                if norm_content and len(norm_content) >= 8 and norm_content in norm_body:
                    dup_hit = True
                else:
                    kws = [k for k in (e.get("dedupKeywords") or []) if k]
                    if kws and all(_norm_for_fp(k) in norm_body for k in kws):
                        dup_hit = True
                if dup_hit and not is_manual:
                    skipped_meta.append({"id": e["id"], "title": e["title"], "reason": "already_covered"})
                    continue

                if not is_manual:
                    if auto_chars_used + len(e["content"]) > max_chars:
                        skipped_meta.append({"id": e["id"], "title": e["title"], "reason": "char_budget"})
                        continue
                    auto_chars_used += len(e["content"])

                if mg:
                    used_mutex.add(mg)
                pos = e.get("position") or "suffix"
                if pos == "prefix":
                    applied_prefixes.append(e)
                elif pos == "anchor":
                    applied_anchors.append(e)
                else:
                    applied_suffixes.append(e)

                applied_meta.append({
                    "id": e["id"],
                    "title": e["title"],
                    "chipLabel": e["chipLabel"],
                    "position": pos,
                    "manual": is_manual,
                })
                norm_body += norm_content

            # 恢复视觉阅读顺序（按 sortOrder）进行拼装
            applied_prefixes.sort(key=lambda x: x["sortOrder"])
            applied_anchors.sort(key=lambda x: x["sortOrder"])
            applied_suffixes.sort(key=lambda x: x["sortOrder"])

            composed = body
            for e in applied_anchors:
                composed = _insert_at_anchor(composed, e["content"], e.get("anchorPattern") or "", e.get("anchorFallback") or "suffix")

            parts = []
            if applied_prefixes:
                parts.append("\n".join(e["content"] for e in applied_prefixes))
            parts.append(composed)
            if applied_suffixes:
                parts.append("\n".join(e["content"] for e in applied_suffixes))
            final_body = "\n\n".join(p.strip() for p in parts if p and p.strip())

            if bump_usage and applied_meta:
                applied_id_set = {m["id"] for m in applied_meta}
                for e in self._data["entries"]:
                    if e["id"] in applied_id_set:
                        e["usageCount"] = int(e.get("usageCount") or 0) + 1
                        e["lastUsedAt"] = now_ms
                try:
                    self._persist()
                except Exception:
                    pass

            return {
                "finalBody": final_body,
                "coreBody": body,
                "appliedIds": [m["id"] for m in applied_meta],
                "appliedSnippets": applied_meta,
                "skippedSnippets": skipped_meta,
            }

    def merge_remote_pack(self, remote_entries: list, remote_version: str = "") -> dict:
        """三向合并线上常用库：绝不覆盖用户自定义条目与墓碑删除项"""
        with self.lock:
            cur = self._data
            deleted = set(cur.get("deletedRemoteIds") or [])
            local_map = {e["id"]: e for e in cur["entries"]}
            added, updated, kept_user = 0, 0, 0
            for idx, raw_r in enumerate(remote_entries or []):
                clean = _sanitize_snippet_entry(raw_r, idx)
                if not clean:
                    continue
                sid = clean["id"]
                if sid in deleted:
                    continue
                clean["origin"] = "remote"
                clean["userModified"] = False
                if sid not in local_map:
                    if len(local_map) < MAX_SNIPPET_ENTRIES:
                        local_map[sid] = clean
                        added += 1
                else:
                    loc = local_map[sid]
                    if loc.get("userModified") or loc.get("origin") == "user":
                        kept_user += 1
                    else:
                        clean["usageCount"] = loc.get("usageCount", 0)
                        local_map[sid] = clean
                        updated += 1
            merged_list = sorted(local_map.values(), key=lambda x: (x["sortOrder"], x["id"]))
            cur["entries"] = merged_list
            if remote_version:
                cur["remoteBaseVersion"] = str(remote_version)[:32]
            cur["rev"] = int(cur.get("rev") or 1) + 1
            self._persist()
            return {"added": added, "updated": updated, "keptUser": kept_user, "total": len(merged_list)}

    def export_pack(self, fmt: str = "json") -> tuple:
        snap = self.snapshot()
        entries = snap.get("entries") or []
        f = (fmt or "json").strip().lower()
        if f == "md":
            lines = [
                "# 个人常用库与固定习惯清单（土豆姐提示词翻译器）",
                f"> 导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')} · 共 {len(entries)} 条",
                "",
                "| 标题 | 芯片短标 | 分类 | 插入位置 | 自动追加 | 正文内容 |",
                "| --- | --- | --- | --- | --- | --- |",
            ]
            for e in entries:
                c = e["content"].replace("|", "\\|").replace("\n", " ")
                lines.append(f"| {e['title']} | {e['chipLabel']} | {e['category']} | {e['position']} | {'是' if e['autoInsert'] else '否'} | {c} |")
            return ("text/markdown; charset=utf-8", "snippets-pack.md", ("\n".join(lines) + "\n").encode("utf-8"))
        if f == "csv":
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(["id", "title", "chipLabel", "category", "position", "anchorPattern", "injectStage", "autoInsert", "enabled", "showAsChip", "content"])
            for e in entries:
                w.writerow([
                    _csv_safe_cell(e["id"]),
                    _csv_safe_cell(e["title"]),
                    _csv_safe_cell(e["chipLabel"]),
                    _csv_safe_cell(e["category"]),
                    _csv_safe_cell(e["position"]),
                    _csv_safe_cell(e["anchorPattern"]),
                    _csv_safe_cell(e["injectStage"]),
                    "1" if e["autoInsert"] else "0",
                    "1" if e["enabled"] else "0",
                    "1" if e["showAsChip"] else "0",
                    _csv_safe_cell(e["content"]),
                ])
            return ("text/csv; charset=utf-8", "snippets-pack.csv", ("\ufeff" + buf.getvalue()).encode("utf-8"))
        return (
            "application/json; charset=utf-8",
            "snippets-pack.json",
            json.dumps(snap, ensure_ascii=False, indent=2).encode("utf-8"),
        )

    def import_pack(self, raw_text: str, fmt: str = "json", mode: str = "merge") -> dict:
        entries = []
        f = (fmt or "json").strip().lower()
        if f == "csv":
            reader = csv.DictReader(io.StringIO(raw_text.lstrip("\ufeff")))
            for row in reader:
                if not row:
                    continue
                entries.append({
                    "id": (row.get("id") or "").lstrip("'"),
                    "title": (row.get("title") or "").lstrip("'"),
                    "chipLabel": (row.get("chipLabel") or "").lstrip("'"),
                    "category": (row.get("category") or "固定习惯").lstrip("'"),
                    "position": (row.get("position") or "suffix").lstrip("'"),
                    "anchorPattern": (row.get("anchorPattern") or "").lstrip("'"),
                    "injectStage": (row.get("injectStage") or "post_append").lstrip("'"),
                    "autoInsert": str(row.get("autoInsert") or "0").strip() in ("1", "true", "True", "是"),
                    "enabled": str(row.get("enabled") or "1").strip() in ("1", "true", "True", "是"),
                    "showAsChip": str(row.get("showAsChip") or "1").strip() in ("1", "true", "True", "是"),
                    "content": (row.get("content") or "").lstrip("'"),
                    "origin": "user",
                    "userModified": True,
                })
        else:
            obj = json.loads(raw_text.lstrip("\ufeff"))
            if isinstance(obj, list):
                entries = obj
            elif isinstance(obj, dict) and isinstance(obj.get("entries"), list):
                entries = obj["entries"]
            else:
                raise ValueError("无法识别的常用库 JSON 格式。")

        with self.lock:
            if mode == "replace":
                cleaned = []
                seen = set()
                for i, item in enumerate(entries[:MAX_SNIPPET_ENTRIES]):
                    c = _sanitize_snippet_entry(item, i)
                    if c and c["id"] not in seen:
                        c["userModified"] = True
                        seen.add(c["id"])
                        cleaned.append(c)
                if not cleaned:
                    raise ValueError("导入文件中没有有效的常用库条目。")
                self._data["entries"] = cleaned
                self._data["rev"] = int(self._data.get("rev") or 1) + 1
                self._persist()
                return {"imported": len(cleaned), "total": len(cleaned), "mode": "replace"}

            local_map = {e["id"]: e for e in self._data["entries"]}
            added, updated = 0, 0
            for i, item in enumerate(entries):
                c = _sanitize_snippet_entry(item, len(local_map) + i)
                if not c:
                    continue
                c["userModified"] = True
                if c["id"] not in local_map:
                    if len(local_map) < MAX_SNIPPET_ENTRIES:
                        local_map[c["id"]] = c
                        added += 1
                else:
                    local_map[c["id"]] = c
                    updated += 1
            self._data["entries"] = sorted(local_map.values(), key=lambda x: (x["sortOrder"], x["id"]))
            self._data["rev"] = int(self._data.get("rev") or 1) + 1
            self._persist()
            return {"added": added, "updated": updated, "total": len(self._data["entries"]), "mode": "merge"}
