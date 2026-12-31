# -*- coding: utf-8 -*-
"""
（土豆姐版）提示词翻译器 v5.1 · 常用术语记忆库与多信号纠错引擎

算法依据与工程设计：
1. 解码前置偏置（参考 SYSTRAN/faster-whisper 官方文档）：
   - 动态组装 hotwords 字符串与自然语句型 initial_prompt，严格控制在安全 token 预算内；
   - 不传 prefix 参数，确保 Faster-Whisper 1.2.1 hotwords 生效。
2. 音素 + 编辑距离两阶段检索与别名/黑名单机制（参考 HaujetZhao/CapsWriter-Offline 与 asr-hotword）：
   - 中文：pypinyin 转无声调拼音并做平翘舌（zh/z, ch/c, sh/s）、前后鼻音（ang/an, eng/en, ing/in）、l/n、f/h 模糊归一化；
   - 英文：rapidfuzz 编辑距离 + 面向中式口音的英文发音骨架（归并 v/w/f、p/b、t/d、k/g/c/q、s/z、r 弱读与叠字母）+ 音节首尾保真；
   - 上下文共现加权（Context Boost）：同句或滚动上下文命中关联词（如 WoRKBUDDY 关联 Agent/Skill）时自动抬高置信度；
   - 双重防误伤护栏：词条级 blacklist + 常见高频英文基础词保护表，严防误伤 nobody/body/kill/still 等日常词。
"""

import json
import math
import os
import re
import threading
import time
import uuid
from pathlib import Path

try:
    from rapidfuzz import fuzz as _rf_fuzz
except Exception:
    _rf_fuzz = None

try:
    from pypinyin import lazy_pinyin as _lazy_pinyin, Style as _PinyinStyle
except Exception:
    _lazy_pinyin = None
    _PinyinStyle = None

import difflib


# 高频英文日常词保护表：在模糊匹配阶段禁止被误替换（显式别名仍可覆盖，但黑名单优先拦截）
COMMON_EN_STOPWORDS = frozenset({
    "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her", "was", "one", "our", "out",
    "day", "get", "has", "him", "his", "how", "its", "may", "new", "now", "old", "see", "two", "way", "who",
    "boy", "did", "let", "put", "say", "she", "too", "use", "this", "that", "with", "have", "from", "they",
    "know", "want", "been", "good", "much", "some", "time", "very", "when", "come", "here", "just", "like",
    "long", "make", "many", "more", "only", "over", "such", "take", "than", "them", "well", "were", "what",
    "will", "work", "body", "nobody", "everybody", "somebody", "anybody", "kill", "still", "fill", "bill",
    "hill", "mill", "pill", "till", "page", "gentle", "code", "file", "test", "user", "data", "mode", "name",
    "list", "line", "view", "open", "save", "stop", "back", "next", "last", "need", "help", "show", "read",
    "cloud", "server", "service", "model", "flash", "admin", "clean", "clear", "build", "check"
})

DEFAULT_GLOSSARY_ENTRIES = [
    {
        "id": "term_workbuddy",
        "canonical": "WoRKBUDDY",
        "aliases": ["VoBody", "WorkBody", "Work Buddy", "WorkBuddy", "沃克巴迪", "沃克帕迪"],
        "contextWords": ["Agent", "Skill", "工作区", "目录", "提示词", "插件", "项目", "代码", "工具"],
        "blacklist": ["nobody", "everybody", "somebody", "anybody", "body"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_agent",
        "canonical": "Agent",
        "aliases": ["艾真特", "阿真特", "A gent", "Aigent"],
        "contextWords": ["WoRKBUDDY", "Skill", "子代理", "Prompt", "AI", "模型", "工具", "验收"],
        "blacklist": ["page", "gentle", "urgent"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_skill",
        "canonical": "Skill",
        "aliases": ["斯基尔", "斯凯欧", "Skil", "skew"],
        "contextWords": ["WoRKBUDDY", "Agent", "技能", "SKILL.md", "插件", "规则", "提示词"],
        "blacklist": ["kill", "still", "fill", "bill", "will", "hill"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_prompt",
        "canonical": "Prompt",
        "aliases": ["普朗特", "普罗姆特", "Promt"],
        "contextWords": ["Agent", "Skill", "提示词", "翻译", "模型", "AI"],
        "blacklist": ["promote", "remote"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_deepseek",
        "canonical": "DeepSeek",
        "aliases": ["迪普希克", "迪普西克", "迪西普", "深度求索", "Deep Seek", "DeepSick"],
        "contextWords": ["模型", "API", "Key", "Flash", "Pro", "AI", "思考", "接口"],
        "blacklist": ["sleep", "seek"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_gemini",
        "canonical": "Gemini",
        "aliases": ["杰米尼", "吉米尼", "几米尼", "哲米尼", "Gmini", "Gimini"],
        "contextWords": ["Google", "模型", "API", "Key", "Flash", "Pro", "AI"],
        "blacklist": ["mini", "menu"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_antigravity",
        "canonical": "Antigravity",
        "aliases": ["反重力", "Anti Gravity", "AntiGravity"],
        "contextWords": ["插件", "IDE", "Agent", "模型", "额度", "规则"],
        "blacklist": ["gravity"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_github",
        "canonical": "GitHub",
        "aliases": ["吉特哈布", "Git Hub", "GetHub"],
        "contextWords": ["仓库", "代码", "开源", "项目", "PR", "Issue", "部署"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_liquid_glass",
        "canonical": "Liquid Glass",
        "aliases": ["液态玻璃"],
        "contextWords": ["苹果", "UI", "动效", "界面", "毛玻璃", "圆角"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_potato",
        "canonical": "土豆姐",
        "aliases": ["土豆解", "土豆结", "土豆界"],
        "contextWords": ["翻译器", "提示词", "方法论", "头像", "浮窗"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_translator",
        "canonical": "翻译器",
        "aliases": ["翻热器", "发译器", "番译器"],
        "contextWords": ["土豆姐", "提示词", "语音", "浮窗"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    # 以下词条均基于项目真实历史误识别样本（history.json）与基础 AI 对话高频术语补充
    {
        "id": "term_acceptance",
        "canonical": "验收",
        "aliases": ["业收", "验搜", "业手", "验手"],
        "contextRequiredAliases": ["业收", "业手", "验手"],
        "contextWords": ["Agent", "子代理", "测试", "项目", "截图", "交付", "通过", "标准", "复核", "改动", "验收", "验搜", "功能", "完善度", "实机"],
        "blacklist": ["营业收入", "行业手册", "作业手册", "企业收购", "物业收费"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_completeness",
        "canonical": "完善度",
        "aliases": ["玩伤度", "玩善度"],
        "contextWords": ["功能", "提示词", "优化", "界面", "补充"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_web_search",
        "canonical": "联网搜索",
        "aliases": ["连往搜索", "连网搜索"],
        "contextWords": ["GitHub", "文档", "调研", "开源", "方案", "模型"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_floating_win",
        "canonical": "浮窗",
        "aliases": ["浮冲"],
        "contextWords": ["桌面", "设置", "窗口", "皮肤", "土豆姐", "右键"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_stop_mic",
        "canonical": "停麦",
        "aliases": ["体脉", "停迈"],
        "contextWords": ["语音", "录音", "翻译", "一键", "听写"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_skin",
        "canonical": "皮肤",
        "aliases": ["皮膚"],
        "contextWords": ["外观", "设置", "主题", "样式", "选择", "切换"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_submodel",
        "canonical": "子模型",
        "aliases": ["字模型"],
        "contextWords": ["Agent", "AI", "角色", "设计", "验收", "分工"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_apple_designer",
        "canonical": "苹果3D设计师",
        "aliases": ["苹果3D设计时", "苹果3d设计时"],
        "contextWords": ["角色", "Agent", "风格", "Logo", "皮肤", "外观"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_installer",
        "canonical": "安装包",
        "aliases": ["按装包", "安装报"],
        "contextWords": ["打包", "电脑", "Windows", "软件", "交付"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_openai",
        "canonical": "OpenAI",
        "aliases": ["欧喷AI", "Open AI"],
        "contextWords": ["Codex", "API", "Key", "模型", "GPT", "接口"],
        "blacklist": ["open"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_codex",
        "canonical": "Codex",
        "aliases": ["科德克斯", "CodeX", "Codexx"],
        "contextWords": ["OpenAI", "API", "Key", "模型", "config.toml", "代码"],
        "blacklist": ["code", "index"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_claude",
        "canonical": "Claude",
        "aliases": ["克劳德", "Claud", "Cloud"],
        "contextRequiredAliases": ["Cloud"],
        "contextWords": ["Anthropic", "Sonnet", "Opus", "Haiku", "模型", "API", "AI", "提示词"],
        "blacklist": ["loud", "cloud service", "cloud server", "cloud 服务器", "cloud 集群", "cloud 节点", "云服务器", "云计算"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_qwen",
        "canonical": "Qwen",
        "aliases": ["通义千问", "Q wen"],
        "contextWords": ["阿里", "百炼", "模型", "API", "DashScope"],
        "blacklist": ["when", "queen"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_kimi",
        "canonical": "Kimi",
        "aliases": ["基米", "奇米"],
        "contextWords": ["月之暗面", "Moonshot", "模型", "API", "AI"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_glm",
        "canonical": "GLM",
        "aliases": ["智谱GLM"],
        "contextWords": ["智谱", "BigModel", "模型", "API", "AI"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_prompt_zh",
        "canonical": "提示词",
        "aliases": ["提示是", "提式词"],
        "contextRequiredAliases": ["提示是"],
        "contextWords": ["土豆姐", "翻译器", "模型", "AI", "优化", "改写", "安装包", "写作", "苹果3D"],
        "blacklist": ["提示是这样", "提示是指", "提示是否", "提示是说"],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    },
    {
        "id": "term_subagent",
        "canonical": "子代理",
        "aliases": ["紫代理", "子带理"],
        "contextWords": ["Agent", "验收", "分工", "模型", "任务"],
        "blacklist": [],
        "caseSensitive": False,
        "enabled": True,
        "hitCount": 0
    }
]

DEFAULT_GLOSSARY_DATA = {
    "version": 3,
    "enabled": True,
    "autoInjectHotwords": True,
    "fuzzyThreshold": 0.78,
    "contextBoost": 0.18,
    "entries": DEFAULT_GLOSSARY_ENTRIES
}

_RE_ASCII_WORD = re.compile(r"[A-Za-z][A-Za-z0-9\-_]*")
_RE_CJK_RUN = re.compile(r"[\u4e00-\u9fff]+")
_RE_PURE_CJK = re.compile(r"^[\u4e00-\u9fff]{2,}$")
_RE_PRIVATE_CTRL = re.compile(r"[\uE000-\uF8FF\x00-\x1F\x7F]")


def _sanitize_text_token(s: str, max_len: int) -> str:
    return _RE_PRIVATE_CTRL.sub("", str(s or "")).strip()[:max_len]


def _sim_ratio(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if _rf_fuzz is not None:
        return float(_rf_fuzz.ratio(a, b)) / 100.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def _is_cjk(text: str) -> bool:
    return bool(re.search(r"[\u4e00-\u9fff]", text or ""))


def _is_ascii_term(text: str) -> bool:
    t = (text or "").strip()
    return bool(t) and all(ord(c) < 128 for c in t) and any(c.isalpha() for c in t)


def en_phonetic_skeleton(word: str) -> str:
    """
    面向中英混说口音的英文发音骨架（融合 Double Metaphone 思路与中式发音混淆特征）：
    - v/w/f 归并为 F（解决 Work -> Vo 等常见唇齿清浊混淆）
    - p/b -> B, t/d -> D, k/g/c/q -> K, s/z/x -> S, j/ch/sh/zh -> J, m/n -> N
    - 保留首音节元音轮廓，弱化词中非重读元音与 r/h，合并叠字母
    """
    s = re.sub(r"[^a-z]", "", (word or "").lower())
    if not s:
        return ""
    # 常见英文组合音素先行归一
    s = s.replace("ph", "f").replace("gh", "").replace("ck", "k").replace("qu", "k")
    s = s.replace("sh", "j").replace("ch", "j").replace("th", "d").replace("wh", "f")
    s = s.replace("wr", "r").replace("kn", "n")
    # 去除词尾静音 e
    if len(s) > 3 and s.endswith("e"):
        s = s[:-1]
    # 词中 r 在辅音前常被中式英语弱读吞音（如 WoRKBUDDY -> VoBody 中的 rk 弱化）
    s = re.sub(r"(?<=[aeiou])r(?=[bcdfghjklmnpqrstvwxyz])", "", s)
    # 逐字母映射为音素簇
    table = {
        "v": "F", "w": "F", "f": "F",
        "p": "B", "b": "B",
        "t": "D", "d": "D",
        "k": "K", "g": "K", "c": "K", "q": "K",
        "s": "S", "z": "S", "x": "S",
        "j": "J",
        "m": "N", "n": "N",
        "l": "L", "r": "L",
        "y": "I",
        "a": "A", "e": "A", "i": "I", "o": "O", "u": "O",
    }
    mapped = []
    for idx, ch in enumerate(s):
        code = table.get(ch, "")
        if not code:
            continue
        # 词中非首尾弱元音省略，仅保留首字母元音与尾音 y/i，突出辅音骨架
        if code in ("A", "O", "I") and 0 < idx < len(s) - 1:
            continue
        if not mapped or mapped[-1] != code:
            mapped.append(code)
    return "".join(mapped)


def en_consonant_core(word: str) -> str:
    """更紧凑的辅音核（去掉所有元音与词中弱 k/r，专捕吞音型误识如 VoBody <-> WoRKBUDDY）"""
    sk = en_phonetic_skeleton(word)
    core = re.sub(r"[AOI]", "", sk)
    return core or sk


def zh_fuzzy_pinyin(text: str) -> str:
    """中文转模糊拼音音素串：平翘舌、前后鼻音、l/n、f/h 统一归一（参考 CapsWriter-Offline）"""
    if not text:
        return ""
    if _lazy_pinyin is not None and _PinyinStyle is not None:
        syllables = _lazy_pinyin(text, style=_PinyinStyle.NORMAL, errors="default")
    else:
        syllables = list(text.lower())
    out = []
    for syl in syllables:
        p = str(syl).lower().strip()
        if not p:
            continue
        # 平翘舌归一
        if p.startswith("zh"):
            p = "z" + p[2:]
        elif p.startswith("ch"):
            p = "c" + p[2:]
        elif p.startswith("sh"):
            p = "s" + p[2:]
        elif p.startswith("l"):
            p = "n" + p[1:]
        elif p.startswith("f"):
            p = "h" + p[1:]
        # 前后鼻音归一
        if p.endswith("ang"):
            p = p[:-1]
        elif p.endswith("eng"):
            p = p[:-1]
        elif p.endswith("ing"):
            p = p[:-1]
        out.append(p)
    return "".join(out)


def _clean_str_list(raw, max_items=30, max_len=40):
    if isinstance(raw, str):
        parts = re.split(r"[,，;\n|]+", raw)
    elif isinstance(raw, list):
        parts = raw
    else:
        return []
    out = []
    seen = set()
    for p in parts:
        s = _sanitize_text_token(p, max_len)
        if not s:
            continue
        k = s.lower()
        if k in seen:
            continue
        seen.add(k)
        out.append(s)
        if len(out) >= max_items:
            break
    return out


class GlossaryManager:
    """线程安全的术语记忆库读写、热词组装与四级多信号纠错管理器"""

    def __init__(self, glossary_file: Path, atomic_writer):
        self.file = Path(glossary_file)
        self._atomic_write = atomic_writer
        self.lock = threading.RLock()
        self._data = None
        self.load()

    def _normalize_entry(self, raw: dict) -> dict:
        if not isinstance(raw, dict):
            return None
        canonical = _sanitize_text_token(raw.get("canonical"), 48)
        if not canonical:
            return None
        eid = _sanitize_text_token(raw.get("id"), 40) or ("term_" + uuid.uuid4().hex[:8])
        try:
            hit_cnt = max(0, int(raw.get("hitCount", 0) or 0))
        except (ValueError, TypeError):
            hit_cnt = 0
        return {
            "id": eid,
            "canonical": canonical,
            "aliases": _clean_str_list(raw.get("aliases"), max_items=30, max_len=40),
            "contextRequiredAliases": _clean_str_list(raw.get("contextRequiredAliases"), max_items=30, max_len=40),
            "contextWords": _clean_str_list(raw.get("contextWords"), max_items=24, max_len=32),
            "blacklist": _clean_str_list(raw.get("blacklist"), max_items=30, max_len=32),
            "caseSensitive": bool(raw.get("caseSensitive", False)),
            "enabled": bool(raw.get("enabled", True)),
            "hitCount": hit_cnt
        }

    @staticmethod
    def _safe_float(val, default: float, lo: float, hi: float) -> float:
        try:
            f = float(val)
            if not math.isfinite(f):
                return default
            return max(lo, min(hi, round(f, 2)))
        except (ValueError, TypeError):
            return default

    def load(self) -> dict:
        with self.lock:
            if self.file.exists():
                try:
                    raw = json.loads(self.file.read_text(encoding="utf-8-sig"))
                    if isinstance(raw, dict):
                        entries = []
                        seen_ids = set()
                        raw_entries = raw.get("entries")
                        if not isinstance(raw_entries, list):
                            raw_entries = []
                        for it in raw_entries:
                            norm = self._normalize_entry(it)
                            if norm and norm["id"] not in seen_ids:
                                seen_ids.add(norm["id"])
                                entries.append(norm)
                        self._data = {
                            "version": 3,
                            "enabled": bool(raw.get("enabled", True)),
                            "autoInjectHotwords": bool(raw.get("autoInjectHotwords", True)),
                            "fuzzyThreshold": self._safe_float(raw.get("fuzzyThreshold", 0.78), 0.78, 0.55, 0.95),
                            "contextBoost": self._safe_float(raw.get("contextBoost", 0.18), 0.18, 0.0, 0.35),
                            "entries": entries
                        }
                        try:
                            orig_ver = int(raw.get("version", 1) or 1)
                        except (ValueError, TypeError):
                            orig_ver = 1
                        if orig_ver < 3:
                            self._merge_v3_defaults_unlocked()
                        return self.snapshot()
                except Exception:
                    try:
                        bak = self.file.with_name(f"{self.file.name}.corrupt.{int(time.time())}.bak")
                        bak.write_bytes(self.file.read_bytes())
                    except Exception:
                        pass
            self._data = json.loads(json.dumps(DEFAULT_GLOSSARY_DATA, ensure_ascii=False))
            self._data["version"] = 3
            self._persist_unlocked()
            return self.snapshot()

    def _merge_v3_defaults_unlocked(self):
        by_id = {e["id"]: e for e in self._data["entries"]}
        for d in DEFAULT_GLOSSARY_ENTRIES:
            if d["id"] not in by_id:
                self._data["entries"].append(json.loads(json.dumps(d, ensure_ascii=False)))
            else:
                cur = by_id[d["id"]]
                bl = {b.lower() for b in (cur.get("blacklist") or [])}
                ex_al = {a.lower() for a in (cur.get("aliases") or [])}
                for al in d.get("aliases") or []:
                    if al.lower() not in ex_al and al.lower() not in bl:
                        cur["aliases"].append(al)
                        ex_al.add(al.lower())
                for b in d.get("blacklist") or []:
                    if b.lower() not in bl:
                        cur.setdefault("blacklist", []).append(b)
                        bl.add(b.lower())
                ex_ctx_req = {x.lower() for x in (cur.get("contextRequiredAliases") or [])}
                for ca in d.get("contextRequiredAliases") or []:
                    if ca.lower() not in ex_ctx_req:
                        cur.setdefault("contextRequiredAliases", []).append(ca)
                        ex_ctx_req.add(ca.lower())
                ex_ctx_words = {x.lower() for x in (cur.get("contextWords") or [])}
                for cw in d.get("contextWords") or []:
                    if cw.lower() not in ex_ctx_words:
                        cur.setdefault("contextWords", []).append(cw)
                        ex_ctx_words.add(cw.lower())
        self._data["version"] = 3
        self._persist_unlocked()

    def _persist_unlocked(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self._atomic_write(self.file, json.dumps(self._data, ensure_ascii=False, indent=2))

    def snapshot(self) -> dict:
        with self.lock:
            return json.loads(json.dumps(self._data, ensure_ascii=False))

    def save(self, patch: dict) -> dict:
        if not isinstance(patch, dict):
            raise ValueError("术语库配置格式无效。")
        with self.lock:
            candidate = json.loads(json.dumps(self._data, ensure_ascii=False))
            if "enabled" in patch:
                candidate["enabled"] = bool(patch["enabled"])
            if "autoInjectHotwords" in patch:
                candidate["autoInjectHotwords"] = bool(patch["autoInjectHotwords"])
            if "fuzzyThreshold" in patch:
                candidate["fuzzyThreshold"] = self._safe_float(patch["fuzzyThreshold"], candidate.get("fuzzyThreshold", 0.78), 0.55, 0.95)
            if "contextBoost" in patch:
                candidate["contextBoost"] = self._safe_float(patch["contextBoost"], candidate.get("contextBoost", 0.18), 0.0, 0.35)
            if "entries" in patch:
                if not isinstance(patch["entries"], list):
                    raise ValueError("entries 必须为数组。")
                if len(patch["entries"]) > 200:
                    raise ValueError("术语记忆库最多支持 200 条词条。")
                entries = []
                seen_ids = set()
                for it in patch["entries"]:
                    norm = self._normalize_entry(it)
                    if norm and norm["id"] not in seen_ids:
                        seen_ids.add(norm["id"])
                        entries.append(norm)
                candidate["entries"] = entries
            self._data = candidate
            self._persist_unlocked()
            return self.snapshot()

    def reset_defaults(self) -> dict:
        with self.lock:
            self._data = json.loads(json.dumps(DEFAULT_GLOSSARY_DATA, ensure_ascii=False))
            self._persist_unlocked()
            return self.snapshot()

    def record_feedback(self, term_id: str, action: str, word: str) -> dict:
        """
        用户一键反馈闭环：
        - action == 'undo_blacklist': 将误替换词加入黑名单，并从 aliases 中剔除（防再次误换）
        - action == 'remember_alias': 将模糊命中的错词沉淀为显式别名（以后 100% 确定性秒换）
        """
        w = _sanitize_text_token(word, 40)
        if not term_id or not w:
            return {"ok": False, "message": "缺少词条 ID 或反馈词。"}
        with self.lock:
            target = None
            for it in self._data["entries"]:
                if it["id"] == term_id:
                    target = it
                    break
            if not target:
                return {"ok": False, "message": "未找到对应术语词条。"}
            wl = w.lower()
            if action == "undo_blacklist":
                if wl == target["canonical"].lower():
                    return {"ok": False, "message": "不能将规范词本身加入防误伤黑名单。"}
                target["aliases"] = [a for a in target["aliases"] if a.lower() != wl]
                if not any(b.lower() == wl for b in target["blacklist"]):
                    if len(target["blacklist"]) >= 30:
                        target["blacklist"] = target["blacklist"][-29:]
                    target["blacklist"].append(w)
                self._persist_unlocked()
                return {"ok": True, "message": f"已将「{w}」加入 {target['canonical']} 的防误伤黑名单。", "glossary": self.snapshot()}
            if action == "remember_alias":
                target["blacklist"] = [b for b in target["blacklist"] if b.lower() != wl]
                if wl != target["canonical"].lower() and not any(a.lower() == wl for a in target["aliases"]):
                    if len(target["aliases"]) >= 30:
                        target["aliases"] = target["aliases"][-29:]
                    target["aliases"].append(w)
                self._persist_unlocked()
                return {"ok": True, "message": f"已记住别名「{w} → {target['canonical']}」，下次将精准替换。", "glossary": self.snapshot()}
            return {"ok": False, "message": "不支持的反馈类型。"}

    def bump_hit_counts(self, term_ids):
        if not term_ids:
            return
        with self.lock:
            changed = False
            id_set = set(term_ids)
            for it in self._data["entries"]:
                if it["id"] in id_set:
                    it["hitCount"] = int(it.get("hitCount", 0)) + 1
                    changed = True
            if changed:
                self._persist_unlocked()

    def build_whisper_bias(self, base_prompt: str):
        """
        动态构造 Faster-Whisper 1.2.1 的 hotwords 与自然语句型 initial_prompt：
        - 严格控制在安全字符预算内（hotwords <= 220 字符、initial_prompt <= 260 字符），防超出 448-token 预算
        """
        with self.lock:
            if not self._data.get("enabled") or not self._data.get("autoInjectHotwords"):
                return "", base_prompt
            active = [e for e in self._data["entries"] if e.get("enabled")]
            active.sort(key=lambda x: (-int(x.get("hitCount", 0)), x.get("canonical", "")))
            picked_hw = []
            hw_len = 0
            for e in active[:28]:
                term = e["canonical"]
                add_len = len(term) + (2 if picked_hw else 0)
                if hw_len + add_len > 220:
                    break
                picked_hw.append(term)
                hw_len += add_len
        if not picked_hw:
            return "", base_prompt
        hotwords_str = ", ".join(picked_hw)
        prefix = "以下是简体中文普通话和英语混合的软件开发与AI提示词对话，严禁日文和粤语。常用专有名词写法："
        budget = max(20, 260 - len(prefix) - 1)
        picked_pr = []
        pr_len = 0
        for term in picked_hw[:22]:
            add_len = len(term) + (2 if picked_pr else 0)
            if pr_len + add_len > budget:
                break
            picked_pr.append(term)
            pr_len += add_len
        prompt_str = f"{prefix}{', '.join(picked_pr)}。" if picked_pr else base_prompt
        return hotwords_str, prompt_str

    def _check_context_hit(self, entry: dict, full_text: str, rolling_context: str) -> list:
        ctx_words = entry.get("contextWords") or []
        if not ctx_words:
            return []
        haystack = (f"{rolling_context or ''} {full_text or ''}").lower()
        hits = []
        for cw in ctx_words:
            cwl = cw.lower()
            if not cwl:
                continue
            if _is_ascii_term(cw):
                if re.search(rf"(?<![A-Za-z0-9]){re.escape(cwl)}(?![A-Za-z0-9])", haystack):
                    hits.append(cw)
            else:
                if cwl in haystack:
                    hits.append(cw)
        return hits

    def _score_english_candidate(self, cand: str, canonical: str) -> tuple:
        """
        计算英文/驼峰候选片段与规范术语的综合相似度：
        返回 (base_score, char_sim, phon_sim)
        """
        c_norm = re.sub(r"[\s\-_]+", "", cand.lower())
        t_norm = re.sub(r"[\s\-_]+", "", canonical.lower())
        if not c_norm or not t_norm:
            return 0.0, 0.0, 0.0
        # 长度差异过大直接跳过（防短词误碰长词）
        len_ratio = min(len(c_norm), len(t_norm)) / max(len(c_norm), len(t_norm))
        if len_ratio < 0.45:
            return 0.0, 0.0, 0.0

        char_sim = _sim_ratio(c_norm, t_norm)
        sk_c = en_phonetic_skeleton(c_norm)
        sk_t = en_phonetic_skeleton(t_norm)
        core_c = en_consonant_core(c_norm)
        core_t = en_consonant_core(t_norm)

        phon_sk = _sim_ratio(sk_c, sk_t)
        phon_core = _sim_ratio(core_c, core_t)
        # 尾音节一致性加成（例如 buddy / body 同尾 dy，且首音唇齿同类 F）
        edge_bonus = 0.0
        if sk_c and sk_t and sk_c[0] == sk_t[0]:
            edge_bonus += 0.05
        if len(c_norm) >= 4 and len(t_norm) >= 4 and c_norm[-2:] == t_norm[-2:]:
            edge_bonus += 0.08
        phon_sim = min(1.0, max(phon_sk, phon_core) + edge_bonus)

        base_score = 0.36 * char_sim + 0.64 * phon_sim
        return round(base_score, 3), round(char_sim, 3), round(phon_sim, 3)

    def correct_text(self, text: str, rolling_context: str = "", commit_hits: bool = False) -> dict:
        """
        对识别文本执行四级多信号术语纠错：
        返回：
          {
            "text": 纠正后文本,
            "rawText": 纠正前文本,
            "corrections": [{ "from", "to", "termId", "method", "score", "contextHits" }]
          }
        """
        raw_text = str(text or "")
        if not raw_text.strip():
            return {"text": raw_text, "rawText": raw_text, "corrections": []}

        cfg = self.snapshot()
        if not cfg.get("enabled", True):
            return {"text": raw_text, "rawText": raw_text, "corrections": []}

        entries = [e for e in cfg.get("entries", []) if e.get("enabled") and e.get("canonical")]
        if not entries:
            return {"text": raw_text, "rawText": raw_text, "corrections": []}

        threshold = float(cfg.get("fuzzyThreshold", 0.78))
        ctx_boost = float(cfg.get("contextBoost", 0.18))
        out = raw_text
        corrections = []
        hit_term_ids = []

        # ---------- Level 1：显式别名与全部规范词保护（含外层整词黑名单区间保护与易歧义别名上下文门禁） ----------
        det_rules = []
        for e in entries:
            bl_list = [b for b in (e.get("blacklist") or []) if b]
            bl_lower = {b.lower() for b in bl_list}
            ctx_req_lower = {x.lower() for x in (e.get("contextRequiredAliases") or [])}
            case_sens = bool(e.get("caseSensitive", False))
            # 所有规范词均进入 Level 1（已完全正确时仅加保护令牌，防止后续模糊层二次误改）
            det_rules.append((e["canonical"], e, "canonical", bl_list, bl_lower, False, case_sens))
            for al in (e.get("aliases") or []):
                if al and al.lower() not in bl_lower:
                    need_ctx = al.lower() in ctx_req_lower
                    det_rules.append((al, e, "alias", bl_list, bl_lower, need_ctx, case_sens))
        det_rules.sort(key=lambda x: -len(x[0]))

        # 使用纯数字随机 nonce 令牌（不含 [A-Za-z]）+ 单遍正则回调还原，彻底杜绝令牌被英文层误改与链式展开
        nonce = f"{uuid.uuid4().int % 100000000:08d}"
        protected_spans = {}
        tok_seq = 0

        def _protect(canonical_str: str) -> str:
            nonlocal tok_seq
            tok_seq += 1
            key = f"\uE000{nonce}_{tok_seq}\uE001"
            protected_spans[key] = canonical_str
            return key

        for pat, entry, kind, bl_list, bl_lower, need_ctx, case_sens in det_rules:
            canonical = entry["canonical"]
            ctx_hits = []
            if need_ctx and kind == "alias":
                ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                if not ctx_hits:
                    continue
            rx_flags = 0 if case_sens else re.IGNORECASE
            if _is_ascii_term(pat):
                rx = re.compile(rf"(?<![A-Za-z0-9]){re.escape(pat)}(?![A-Za-z0-9])", rx_flags)
            else:
                rx = re.compile(re.escape(pat), rx_flags)

            # 预先计算当前文本中“比当前别名更长”的黑名单长词覆盖区间（如 "营业收入" 覆盖 "业收"，绝不让短黑名单 "body" 误拦 "VoBody"）
            blocked_ranges = []
            if kind == "alias" and bl_list:
                out_low = out.lower()
                pat_len = len(pat)
                for bterm in bl_list:
                    bl_s = bterm.lower()
                    if not bl_s or len(bl_s) <= pat_len:
                        continue
                    pos = 0
                    while True:
                        idx = out_low.find(bl_s, pos)
                        if idx < 0:
                            break
                        blocked_ranges.append((idx, idx + len(bl_s)))
                        pos = idx + 1

            def _repl(m):
                matched = m.group(0)
                if matched == canonical:
                    return _protect(canonical)
                if matched.lower() in bl_lower:
                    return matched
                ms, me = m.start(), m.end()
                for bs, be in blocked_ranges:
                    if ms < be and me > bs:
                        return matched
                corrections.append({
                    "from": matched,
                    "to": canonical,
                    "termId": entry["id"],
                    "method": "alias+context" if need_ctx else kind,
                    "score": 1.0,
                    "contextHits": ctx_hits,
                    "_pos": ms
                })
                hit_term_ids.append(entry["id"])
                return _protect(canonical)

            out = rx.sub(_repl, out)

        # ---------- Level 2 + Level 3：英文模糊音素 + 编辑距离 + 上下文共现加权 ----------
        ascii_entries = [e for e in entries if _is_ascii_term(e["canonical"])]
        if ascii_entries:
            # 双保险：显式跳过本次 nonce 绑定的保护令牌区间，防孤立 \uE000 误吞后续文本
            tok_ranges = [(m.start(), m.end()) for m in re.finditer(rf"\uE000{nonce}_\d+\uE001", out)]
            tokens = [
                m for m in _RE_ASCII_WORD.finditer(out)
                if not any(m.start() < te and m.end() > ts for ts, te in tok_ranges)
            ]
            # 先按从左到右尝试 2-gram（两个相邻英文词仅由单空格分隔）再尝试单 token
            replacements = []  # (start, end, replacement_token, correction_dict)
            used_idx = set()

            for i in range(len(tokens)):
                if i in used_idx:
                    continue
                candidates = []
                # 优先检查 2-gram 组合（例如 "Vo Body" / "Deep Sick"）
                if i + 1 < len(tokens):
                    gap = out[tokens[i].end():tokens[i + 1].start()]
                    if gap == " ":
                        candidates.append((tokens[i].start(), tokens[i + 1].end(), out[tokens[i].start():tokens[i + 1].end()], (i, i + 1)))
                candidates.append((tokens[i].start(), tokens[i].end(), tokens[i].group(0), (i,)))

                matched_here = False
                for st, ed, cand_txt, idx_tuple in candidates:
                    cand_low = cand_txt.lower()
                    if len(re.sub(r"[^a-z]", "", cand_low)) < 3:
                        continue
                    # 停用词强保护（针对单词）
                    if len(idx_tuple) == 1 and cand_low in COMMON_EN_STOPWORDS:
                        continue

                    best_entry = None
                    best_final = 0.0
                    best_meta = None

                    for entry in ascii_entries:
                        canonical = entry["canonical"]
                        if cand_low == canonical.lower():
                            continue
                        bl_lower = {b.lower() for b in (entry.get("blacklist") or [])}
                        if cand_low in bl_lower:
                            continue
                        # 仅当目标词含空格或长度>=6 时才允许 2-gram 合并匹配，避免误吞两个短词
                        if len(idx_tuple) == 2 and (" " not in canonical and len(canonical) < 6):
                            continue

                        base_s, char_s, phon_s = self._score_english_candidate(cand_txt, canonical)
                        if base_s < 0.56:
                            continue
                        ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                        boost = min(0.22, ctx_boost + (0.04 if len(ctx_hits) >= 2 else 0.0)) if ctx_hits else 0.0
                        final_s = min(1.0, round(base_s + boost, 3))
                        # 若无上下文且字符相似度偏低，提高门槛至 max(threshold, 0.84) 防误伤
                        eff_thresh = threshold if ctx_hits else max(threshold, 0.84)
                        if final_s >= eff_thresh and final_s > best_final:
                            best_final = final_s
                            best_entry = entry
                            best_meta = (base_s, char_s, phon_s, ctx_hits)

                    if best_entry is not None:
                        base_s, char_s, phon_s, ctx_hits = best_meta
                        method = "phonetic+context" if ctx_hits else "phonetic+fuzzy"
                        corr = {
                            "from": cand_txt,
                            "to": best_entry["canonical"],
                            "termId": best_entry["id"],
                            "method": method,
                            "score": best_final,
                            "contextHits": ctx_hits[:4],
                            "_pos": st
                        }
                        replacements.append((st, ed, _protect(best_entry["canonical"]), corr))
                        hit_term_ids.append(best_entry["id"])
                        for u in idx_tuple:
                            used_idx.add(u)
                        matched_here = True
                        break
                if matched_here:
                    continue

            for st, ed, rep_tok, corr in sorted(replacements, key=lambda x: -x[0]):
                out = out[:st] + rep_tok + out[ed:]
                corrections.append(corr)

        # ---------- Level 2b + Level 3：中文拼音音素模糊匹配（仅针对纯汉字词条，支持平翘舌/前后鼻音/同音错字） ----------
        cjk_entries = [e for e in entries if _RE_PURE_CJK.match(e["canonical"])]
        if cjk_entries and _lazy_pinyin is not None:
            # 预先为每个中文词条计算模糊拼音
            cjk_index = []
            for e in cjk_entries:
                can = e["canonical"]
                fp = zh_fuzzy_pinyin(can)
                bl_set = set(e.get("blacklist") or [])
                if fp:
                    cjk_index.append((e, can, fp, len(can), bl_set))

            cjk_repls = []
            for run in _RE_CJK_RUN.finditer(out):
                seg = run.group(0)
                seg_start = run.start()
                seg_len = len(seg)
                pos = 0
                while pos < seg_len:
                    best = None
                    for entry, can, fp_can, can_len, bl_set in cjk_index:
                        if pos + can_len > seg_len:
                            continue
                        sub = seg[pos:pos + can_len]
                        if sub == can or sub in bl_set:
                            continue
                        fp_sub = zh_fuzzy_pinyin(sub)
                        psim = _sim_ratio(fp_sub, fp_can)
                        if psim < 0.80:
                            continue
                        ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                        boost = min(0.18, ctx_boost) if ctx_hits else 0.0
                        final_s = min(1.0, round(psim + boost, 3))
                        # 2 字短中文词要求拼音完全一致（1.0）或有上下文且 >=0.92，防同音高频词误伤
                        eff_thresh = (0.92 if ctx_hits else 1.0) if can_len <= 2 else (0.86 if ctx_hits else 0.92)
                        if final_s >= eff_thresh:
                            if best is None or final_s > best[0] or (final_s == best[0] and can_len > best[1]):
                                best = (final_s, can_len, sub, entry, ctx_hits)
                    if best is not None:
                        final_s, can_len, sub, entry, ctx_hits = best
                        corr = {
                            "from": sub,
                            "to": entry["canonical"],
                            "termId": entry["id"],
                            "method": "pinyin+context" if ctx_hits else "pinyin",
                            "score": final_s,
                            "contextHits": ctx_hits[:4],
                            "_pos": seg_start + pos
                        }
                        cjk_repls.append((seg_start + pos, seg_start + pos + can_len, _protect(entry["canonical"]), corr))
                        hit_term_ids.append(entry["id"])
                        pos += can_len
                    else:
                        pos += 1

            for st, ed, rep_tok, corr in sorted(cjk_repls, key=lambda x: -x[0]):
                out = out[:st] + rep_tok + out[ed:]
                corrections.append(corr)

        # 单遍正则回调还原全部保护令牌（杜绝链式二次展开与用户输入碰撞）
        if protected_spans:
            tok_rx = re.compile(rf"\uE000{nonce}_\d+\uE001")
            out = tok_rx.sub(lambda m: protected_spans.get(m.group(0), m.group(0)), out)

        # 按原文出现顺序从左到右整理纠错列表
        corrections.sort(key=lambda c: c.get("_pos", 0))
        for c in corrections:
            c.pop("_pos", None)

        if commit_hits and hit_term_ids:
            self.bump_hit_counts(hit_term_ids)

        return {
            "text": out,
            "rawText": raw_text,
            "corrections": corrections
        }
