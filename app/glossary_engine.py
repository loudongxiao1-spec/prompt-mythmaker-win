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

import csv
import io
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

# 懒加载 pypinyin：避免进程启动时立即占用 10~20MB 词表内存，首次中文拼音纠错时按需载入
_lazy_pinyin = None
_PinyinStyle = None
_pypinyin_checked = False


def _ensure_pypinyin():
    global _lazy_pinyin, _PinyinStyle, _pypinyin_checked
    if _pypinyin_checked:
        return _lazy_pinyin is not None
    _pypinyin_checked = True
    try:
        from pypinyin import lazy_pinyin as lp, Style as ps
        _lazy_pinyin = lp
        _PinyinStyle = ps
        return True
    except Exception:
        _lazy_pinyin = None
        _PinyinStyle = None
        return False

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

# 为首批 28 条基础内置词补齐精确分类，确保在「AI 模型 / 开发 / 提示词 / UI / 中文纠偏」筛选中精准落位
_BASE_ENTRY_CATEGORIES = {
    "term_workbuddy": "dev",
    "term_agent": "dev",
    "term_skill": "dev",
    "term_prompt": "prompt",
    "term_deepseek": "model",
    "term_gemini": "model",
    "term_antigravity": "dev",
    "term_github": "dev",
    "term_liquid_glass": "ui",
    "term_potato": "zh",
    "term_translator": "zh",
    "term_acceptance": "zh",
    "term_completeness": "zh",
    "term_web_search": "zh",
    "term_floating_win": "zh",
    "term_stop_mic": "zh",
    "term_skin": "zh",
    "term_submodel": "model",
    "term_apple_designer": "zh",
    "term_installer": "zh",
    "term_openai": "model",
    "term_codex": "model",
    "term_claude": "model",
    "term_qwen": "model",
    "term_kimi": "model",
    "term_glm": "model",
    "term_prompt_zh": "zh",
    "term_subagent": "dev",
}
for _be in DEFAULT_GLOSSARY_ENTRIES:
    _be.setdefault("category", _BASE_ENTRY_CATEGORIES.get(_be["id"], "dev"))
    _be.setdefault("origin", "preset")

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


def _load_extra_v7_entries() -> list:
    extra_file = Path(__file__).resolve().parent / "knowledge" / "glossary_extra_v7.json"
    if not extra_file.is_file():
        return []
    try:
        arr = json.loads(extra_file.read_text(encoding="utf-8-sig"))
        if isinstance(arr, list):
            return [x for x in arr if isinstance(x, dict) and x.get("id") and x.get("canonical")]
    except Exception:
        pass
    return []


def get_all_default_glossary_entries() -> list:
    out = []
    seen_ids = set()
    for e in DEFAULT_GLOSSARY_ENTRIES:
        cp = dict(e)
        cp.setdefault("category", "dev")
        cp.setdefault("origin", "preset")
        cp.setdefault("userModified", False)
        out.append(cp)
        seen_ids.add(cp["id"])
    for e in _load_extra_v7_entries():
        if e["id"] not in seen_ids:
            cp = dict(e)
            cp.setdefault("origin", "preset")
            cp.setdefault("userModified", False)
            out.append(cp)
            seen_ids.add(cp["id"])
    return out


def _is_user_memory_entry(entry: dict) -> bool:
    """用户优先级硬规则判定：个人记忆库(origin=='user' 或用户改过) > 预置/线上常用词"""
    if not isinstance(entry, dict):
        return False
    return str(entry.get("origin") or "preset") == "user" or bool(entry.get("userModified", False))


def _csv_safe_cell(val: str) -> str:
    s = str(val or "")
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def _estimate_whisper_tokens(text: str) -> float:
    """保守 Whisper BPE Token 估算（零重型 tokenizer 依赖）：汉字*2 + 英文词*1.4 + 标点*1"""
    if not text:
        return 0.0
    zh = len(re.findall(r"[\u4e00-\u9fff]", text))
    en_words = len(re.findall(r"[A-Za-z0-9_.-]+", text))
    punct = len(re.findall(r"[^\u4e00-\u9fffA-Za-z0-9_\s.-]", text))
    return zh * 2.0 + en_words * 1.4 + punct * 1.0


def zh_fuzzy_pinyin_list(text: str) -> list:
    """单次将中文片段转为逐字模糊拼音列表，供滑窗 O(1) 切片提速"""
    if not text:
        return []
    if _ensure_pypinyin():
        syllables = _lazy_pinyin(text, style=_PinyinStyle.NORMAL, errors="default")
    else:
        syllables = list(text.lower())
    out = []
    for syl in syllables:
        p = str(syl).lower().strip()
        if not p:
            out.append("")
            continue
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
        if p.endswith("ang") or p.endswith("eng") or p.endswith("ing"):
            p = p[:-1]
        out.append(p)
    return out


def zh_fuzzy_pinyin(text: str) -> str:
    """中文转模糊拼音音素串：平翘舌、前后鼻音、l/n、f/h 统一归一"""
    return "".join(zh_fuzzy_pinyin_list(text))


def ratio_sim(a: str, b: str) -> float:
    return _sim_ratio(a, b)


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


MAX_GLOSSARY_ENTRIES = 500
WHISPER_TOKEN_HARD_BUDGET = 160
WHISPER_BASE_PROMPT_SLIM = "以下是简体中文普通话与英语混合的软件开发、自媒体与AI提示词对话，严禁日文和粤语。"


class _CompiledGlossaryIndex:
    """
    不可变预编译高速检索索引（零热路径深拷贝、支持「个人记忆库 > 预置常用词」绝对优先级）：
    - tier=0: 个人记忆库（origin=='user' 或 userModified==True）
    - tier=1: 预置/线上常用词（origin in ('preset', 'remote')）
    """

    def __init__(self, data: dict):
        self.enabled = bool(data.get("enabled", True))
        self.auto_inject_hotwords = bool(data.get("autoInjectHotwords", True))
        self.fuzzy_threshold = float(data.get("fuzzyThreshold", 0.78))
        self.context_boost = float(data.get("contextBoost", 0.18))
        self.entries = [dict(e) for e in (data.get("entries") or []) if e.get("enabled") and e.get("canonical")]

        # Level 1 按 tier(0=个人记忆库, 1=常用词) 分两阶段单遍正则编译，同别名冲突时个人记忆库绝对覆盖常用词
        self.l1_stages = []
        for tier in (0, 1):
            tier_entries = [e for e in self.entries if (0 if _is_user_memory_entry(e) else 1) == tier]
            if not tier_entries:
                continue
            ascii_map = {}  # lower_pat -> (pat, entry, kind, bl_list, bl_lower, need_ctx, case_sens)
            cjk_map = {}
            for e in tier_entries:
                bl_list = [b for b in (e.get("blacklist") or []) if b]
                bl_lower = frozenset(b.lower() for b in bl_list)
                ctx_req_lower = frozenset(x.lower() for x in (e.get("contextRequiredAliases") or []))
                case_sens = bool(e.get("caseSensitive", False))
                can = e["canonical"]
                rec_can = (can, e, "canonical", bl_list, bl_lower, False, case_sens)
                target_map = ascii_map if _is_ascii_term(can) else cjk_map
                k_can = can if case_sens else can.lower()
                if k_can not in target_map:
                    target_map[k_can] = rec_can
                for al in (e.get("aliases") or []):
                    if not al or al.lower() in bl_lower:
                        continue
                    need_ctx = al.lower() in ctx_req_lower
                    rec_al = (al, e, "alias", bl_list, bl_lower, need_ctx, case_sens)
                    t_map = ascii_map if _is_ascii_term(al) else cjk_map
                    k_al = al if case_sens else al.lower()
                    if k_al not in t_map:
                        t_map[k_al] = rec_al

            ascii_rx = None
            if ascii_map:
                pats = sorted({r[0] for r in ascii_map.values()}, key=lambda s: -len(s))
                ascii_rx = re.compile(r"(?<![A-Za-z0-9])(?:" + "|".join(re.escape(p) for p in pats) + r")(?![A-Za-z0-9])", re.IGNORECASE)
            cjk_rx = None
            if cjk_map:
                pats = sorted({r[0] for r in cjk_map.values()}, key=lambda s: -len(s))
                cjk_rx = re.compile("(?:" + "|".join(re.escape(p) for p in pats) + ")", re.IGNORECASE)
            self.l1_stages.append((tier, ascii_rx, ascii_map, cjk_rx, cjk_map))

        # Level 2 英文音素首簇倒排桶（只比对同首音簇及短词相近长度，复杂度从 O(N) 降至 O(3~10)）
        self.en_buckets = {}
        self.en_all = []
        for e in self.entries:
            can = e["canonical"]
            if not _is_ascii_term(can):
                continue
            tier = 0 if _is_user_memory_entry(e) else 1
            t_norm = re.sub(r"[\s\-_]+", "", can.lower())
            sk = en_phonetic_skeleton(t_norm)
            core = en_consonant_core(t_norm)
            bl_lower = frozenset(b.lower() for b in (e.get("blacklist") or []) if b)
            meta = (tier, e, can, t_norm, sk, core, bl_lower)
            self.en_all.append(meta)
            if sk:
                self.en_buckets.setdefault(sk[0], []).append(meta)

        # Level 2b 中文拼音桶（延迟到首次实际有纯中文词且首次纠错时再懒加载 pypinyin 构建）
        self._cjk_raw_entries = [e for e in self.entries if _RE_PURE_CJK.match(e["canonical"])]
        self._cjk_buckets = None
        self._cjk_lens = ()
        self._cjk_lock = threading.Lock()

        # 预热 Whisper <= 160 token 热词缓存（开麦 O(1) 读取）
        self.cached_whisper_bias = self._build_whisper_cache()

    def get_cjk_buckets(self):
        if self._cjk_buckets is not None:
            return self._cjk_buckets, self._cjk_lens
        with self._cjk_lock:
            if self._cjk_buckets is not None:
                return self._cjk_buckets, self._cjk_lens
            buckets = {}
            lens = set()
            if self._cjk_raw_entries and _ensure_pypinyin():
                for e in self._cjk_raw_entries:
                    can = e["canonical"]
                    syls = zh_fuzzy_pinyin_list(can)
                    if not syls or not syls[0]:
                        continue
                    fp_can = "".join(syls)
                    bl_set = frozenset(e.get("blacklist") or [])
                    tier = 0 if _is_user_memory_entry(e) else 1
                    clen = len(can)
                    lens.add(clen)
                    buckets.setdefault((syls[0], clen), []).append((tier, e, can, fp_can, clen, bl_set))
            self._cjk_buckets = buckets
            self._cjk_lens = tuple(sorted(lens, reverse=True))
            return self._cjk_buckets, self._cjk_lens

    def _build_whisper_cache(self) -> tuple:
        if not self.enabled or not self.auto_inject_hotwords:
            return "", WHISPER_BASE_PROMPT_SLIM
        base_tokens = _estimate_whisper_tokens(WHISPER_BASE_PROMPT_SLIM)
        remain_tokens = max(24.0, WHISPER_TOKEN_HARD_BUDGET - base_tokens)
        now_ms = int(time.time() * 1000)

        scored = []
        for e in self.entries:
            term = e["canonical"]
            # 2 字常见纯中文词禁入 Whisper hotwords 防静音幻觉（它们由译后拼音引擎纠错）
            if _RE_PURE_CJK.match(term) and len(term) <= 2:
                continue
            tier_bonus = 6.0 if _is_user_memory_entry(e) else 0.0
            hits = int(e.get("hitCount") or 0)
            last_hit = int(e.get("lastHitAt") or 0)
            days = max(0.0, (now_ms - last_hit) / 86400000.0) if last_hit > 0 else 30.0
            recency = 3.0 * math.exp(-days / 14.0) if last_hit > 0 else 0.0
            ascii_bonus = 1.5 if _is_ascii_term(term) else 0.0
            score = tier_bonus + 2.0 * math.log1p(hits) + recency + ascii_bonus
            scored.append((-score, term))
        scored.sort()

        picked = []
        used_tokens = 0.0
        for _neg_s, term in scored[:60]:
            t_cost = _estimate_whisper_tokens(term) + (1.0 if picked else 0.0)
            if used_tokens + t_cost > remain_tokens or len(picked) >= 25:
                continue
            picked.append(term)
            used_tokens += t_cost
        return (", ".join(picked), WHISPER_BASE_PROMPT_SLIM) if picked else ("", WHISPER_BASE_PROMPT_SLIM)


class GlossaryManager:
    """线程安全的术语记忆库读写、个人记忆库优先调度、高速索引与三向同步管理器"""

    def __init__(self, glossary_file: Path, atomic_writer):
        self.file = Path(glossary_file)
        self._atomic_write = atomic_writer
        self.lock = threading.RLock()
        self._data = None
        self._index = None
        self.load()

    def _rebuild_index_unlocked(self):
        self._index = _CompiledGlossaryIndex(self._data)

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
        try:
            last_hit_at = max(0, int(raw.get("lastHitAt", 0) or 0))
        except (ValueError, TypeError):
            last_hit_at = 0
        origin = str(raw.get("origin") or ("user" if eid.startswith("usr_") else "preset")).strip()
        if origin not in ("preset", "user", "remote"):
            origin = "user"
        cat = str(raw.get("category") or "dev").strip()[:20] or "dev"
        return {
            "id": eid,
            "canonical": canonical,
            "category": cat,
            "aliases": _clean_str_list(raw.get("aliases"), max_items=30, max_len=40),
            "contextRequiredAliases": _clean_str_list(raw.get("contextRequiredAliases"), max_items=30, max_len=40),
            "contextWords": _clean_str_list(raw.get("contextWords"), max_items=24, max_len=32),
            "blacklist": _clean_str_list(raw.get("blacklist"), max_items=30, max_len=32),
            "caseSensitive": bool(raw.get("caseSensitive", False)),
            "enabled": bool(raw.get("enabled", True)),
            "hitCount": hit_cnt,
            "lastHitAt": last_hit_at,
            "origin": origin,
            "userModified": bool(raw.get("userModified", origin == "user")),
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

    def _build_default_data(self) -> dict:
        all_defs = get_all_default_glossary_entries()
        norm_entries = [self._normalize_entry(x) for x in all_defs]
        return {
            "version": 4,
            "enabled": True,
            "autoInjectHotwords": True,
            "fuzzyThreshold": 0.78,
            "contextBoost": 0.18,
            "remoteBaseVersion": "2026.12.31",
            "deletedRemoteIds": [],
            "entries": [x for x in norm_entries if x],
        }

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
                        deleted_ids = [str(x)[:40] for x in (raw.get("deletedRemoteIds") or []) if str(x or "").strip()][:500]
                        self._data = {
                            "version": 4,
                            "enabled": bool(raw.get("enabled", True)),
                            "autoInjectHotwords": bool(raw.get("autoInjectHotwords", True)),
                            "fuzzyThreshold": self._safe_float(raw.get("fuzzyThreshold", 0.78), 0.78, 0.55, 0.95),
                            "contextBoost": self._safe_float(raw.get("contextBoost", 0.18), 0.18, 0.0, 0.35),
                            "remoteBaseVersion": str(raw.get("remoteBaseVersion") or "2026.12.31")[:32],
                            "deletedRemoteIds": deleted_ids,
                            "entries": entries
                        }
                        try:
                            orig_ver = int(raw.get("version", 1) or 1)
                        except (ValueError, TypeError):
                            orig_ver = 1
                        if orig_ver < 4:
                            self._merge_v4_defaults_unlocked()
                        self._rebuild_index_unlocked()
                        return self.snapshot()
                except Exception:
                    try:
                        bak = self.file.with_name(f"{self.file.name}.corrupt.{int(time.time())}.bak")
                        bak.write_bytes(self.file.read_bytes())
                    except Exception:
                        pass
            self._data = self._build_default_data()
            self._persist_unlocked()
            self._rebuild_index_unlocked()
            return self.snapshot()

    def _merge_v4_defaults_unlocked(self):
        """升级至 v4（222 条深度词库）：绝不覆盖用户修改条目与已删墓碑条目"""
        by_id = {e["id"]: e for e in self._data["entries"]}
        by_can_low = {e["canonical"].lower(): e for e in self._data["entries"]}
        deleted = set(self._data.get("deletedRemoteIds") or [])
        for raw_d in get_all_default_glossary_entries():
            d = self._normalize_entry(raw_d)
            if not d or d["id"] in deleted:
                continue
            if d["id"] not in by_id and d["canonical"].lower() not in by_can_low:
                if len(self._data["entries"]) < MAX_GLOSSARY_ENTRIES:
                    self._data["entries"].append(d)
                    by_id[d["id"]] = d
                    by_can_low[d["canonical"].lower()] = d
            elif d["id"] in by_id:
                cur = by_id[d["id"]]
                if not cur.get("category") or cur.get("category") == "dev":
                    cur["category"] = d["category"]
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
        self._data["version"] = 4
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
                if len(patch["entries"]) > MAX_GLOSSARY_ENTRIES:
                    raise ValueError(f"术语记忆库最多支持 {MAX_GLOSSARY_ENTRIES} 条词条。")
                old_map = {e["id"]: e for e in candidate.get("entries", [])}
                entries = []
                seen_ids = set()
                for it in patch["entries"]:
                    norm = self._normalize_entry(it)
                    if not norm or norm["id"] in seen_ids:
                        continue
                    old_e = old_map.get(norm["id"])
                    if old_e is None:
                        # 用户在界面/接口新建的词条自动归入个人记忆库（优先级高于常用词）
                        if str(it.get("origin") or "") not in ("preset", "remote"):
                            norm["origin"] = "user"
                            norm["userModified"] = True
                    else:
                        if not str(it.get("origin") or "").strip():
                            norm["origin"] = old_e.get("origin") or norm["origin"]
                        if old_e.get("userModified"):
                            norm["userModified"] = True
                        if (
                            old_e["canonical"] != norm["canonical"]
                            or old_e["aliases"] != norm["aliases"]
                            or old_e.get("contextWords", []) != norm.get("contextWords", [])
                            or old_e.get("contextRequiredAliases", []) != norm.get("contextRequiredAliases", [])
                            or old_e["blacklist"] != norm["blacklist"]
                            or old_e.get("caseSensitive", False) != norm.get("caseSensitive", False)
                            or old_e["enabled"] != norm["enabled"]
                        ):
                            norm["userModified"] = True
                    seen_ids.add(norm["id"])
                    entries.append(norm)
                # 被用户主动删除的预置/远端词条记入墓碑表，同步时绝不复活
                del_set = set(candidate.get("deletedRemoteIds") or [])
                for old_id, old_e in old_map.items():
                    if old_id not in seen_ids and old_e.get("origin") in ("preset", "remote"):
                        del_set.add(old_id)
                candidate["deletedRemoteIds"] = sorted(del_set)[:500]
                candidate["entries"] = entries
            self._data = candidate
            self._persist_unlocked()
            self._rebuild_index_unlocked()
            return self.snapshot()

    def reset_defaults(self) -> dict:
        with self.lock:
            self._data = self._build_default_data()
            self._persist_unlocked()
            self._rebuild_index_unlocked()
            return self.snapshot()

    def merge_remote_pack(self, remote_entries: list, remote_version: str = "") -> dict:
        """三向合并线上词库：绝不覆盖个人记忆库(user/userModified)与墓碑删除项"""
        with self.lock:
            deleted = set(self._data.get("deletedRemoteIds") or [])
            local_by_id = {e["id"]: e for e in self._data["entries"]}
            local_by_can = {e["canonical"].lower(): e for e in self._data["entries"]}
            added, updated, kept_user = 0, 0, 0
            for raw_r in (remote_entries or []):
                norm = self._normalize_entry(raw_r)
                if not norm:
                    continue
                if norm["id"] in deleted:
                    continue
                norm["origin"] = "remote"
                norm["userModified"] = False
                id_hit = local_by_id.get(norm["id"])
                can_hit = local_by_can.get(norm["canonical"].lower())
                if (id_hit and _is_user_memory_entry(id_hit)) or (can_hit and _is_user_memory_entry(can_hit)):
                    kept_user += 1
                    continue
                exist = id_hit or can_hit
                if exist is None:
                    if len(self._data["entries"]) < MAX_GLOSSARY_ENTRIES:
                        self._data["entries"].append(norm)
                        local_by_id[norm["id"]] = norm
                        local_by_can[norm["canonical"].lower()] = norm
                        added += 1
                else:
                    norm["hitCount"] = exist.get("hitCount", 0)
                    norm["lastHitAt"] = exist.get("lastHitAt", 0)
                    old_id = exist.get("id")
                    old_can = str(exist.get("canonical") or "").lower()
                    idx = self._data["entries"].index(exist)
                    self._data["entries"][idx] = norm
                    if old_id and old_id != norm["id"]:
                        local_by_id.pop(old_id, None)
                    if old_can and old_can != norm["canonical"].lower():
                        local_by_can.pop(old_can, None)
                    local_by_id[norm["id"]] = norm
                    local_by_can[norm["canonical"].lower()] = norm
                    updated += 1
            if remote_version:
                self._data["remoteBaseVersion"] = str(remote_version)[:32]
            self._persist_unlocked()
            self._rebuild_index_unlocked()
            return {"added": added, "updated": updated, "keptUser": kept_user, "total": len(self._data["entries"])}

    def export_pack(self, fmt: str = "json") -> tuple:
        snap = self.snapshot()
        entries = snap.get("entries") or []
        f = (fmt or "json").strip().lower()
        if f == "md":
            lines = [
                "# 术语记忆库与常用词词表（土豆姐提示词翻译器）",
                f"> 导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')} · 共 {len(entries)} 条（个人记忆库优先于预置常用词）",
                "",
                "| 规范词 | 层级 | 分类 | 常见错词/别名 | 防误伤黑名单 |",
                "| --- | --- | --- | --- | --- |",
            ]
            for e in entries:
                tier_lbl = "个人记忆库" if _is_user_memory_entry(e) else "常用词基线"
                al = " / ".join(e.get("aliases") or []).replace("|", "\\|")
                bl = " / ".join(e.get("blacklist") or []).replace("|", "\\|")
                lines.append(f"| {e['canonical']} | {tier_lbl} | {e.get('category', 'dev')} | {al} | {bl} |")
            return ("text/markdown; charset=utf-8", "glossary-pack.md", ("\n".join(lines) + "\n").encode("utf-8"))
        if f == "csv":
            buf = io.StringIO()
            w = csv.writer(buf)
            w.writerow(["id", "canonical", "category", "tier", "aliases", "contextWords", "blacklist", "contextRequiredAliases", "enabled"])
            for e in entries:
                w.writerow([
                    _csv_safe_cell(e["id"]),
                    _csv_safe_cell(e["canonical"]),
                    _csv_safe_cell(e.get("category", "dev")),
                    "memory" if _is_user_memory_entry(e) else "common",
                    _csv_safe_cell(" | ".join(e.get("aliases") or [])),
                    _csv_safe_cell(" | ".join(e.get("contextWords") or [])),
                    _csv_safe_cell(" | ".join(e.get("blacklist") or [])),
                    _csv_safe_cell(" | ".join(e.get("contextRequiredAliases") or [])),
                    "1" if e.get("enabled", True) else "0",
                ])
            return ("text/csv; charset=utf-8", "glossary-pack.csv", ("\ufeff" + buf.getvalue()).encode("utf-8"))
        return (
            "application/json; charset=utf-8",
            "glossary-pack.json",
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
                is_mem = str(row.get("tier") or "memory").strip().lower() == "memory"
                entries.append({
                    "id": (row.get("id") or "").lstrip("'"),
                    "canonical": (row.get("canonical") or "").lstrip("'"),
                    "category": (row.get("category") or "dev").lstrip("'"),
                    "aliases": (row.get("aliases") or "").lstrip("'"),
                    "contextWords": (row.get("contextWords") or "").lstrip("'"),
                    "blacklist": (row.get("blacklist") or "").lstrip("'"),
                    "contextRequiredAliases": (row.get("contextRequiredAliases") or "").lstrip("'"),
                    "enabled": str(row.get("enabled") or "1").strip() in ("1", "true", "True", "是"),
                    "origin": "user" if is_mem else "remote",
                    "userModified": is_mem,
                })
        else:
            obj = json.loads(raw_text.lstrip("\ufeff"))
            if isinstance(obj, list):
                entries = obj
            elif isinstance(obj, dict) and isinstance(obj.get("entries"), list):
                entries = obj["entries"]
            else:
                raise ValueError("无法识别的术语库 JSON 格式。")

        with self.lock:
            if mode == "replace":
                cleaned = []
                seen = set()
                for item in entries[:MAX_GLOSSARY_ENTRIES]:
                    c = self._normalize_entry(item)
                    if c and c["id"] not in seen:
                        seen.add(c["id"])
                        cleaned.append(c)
                if not cleaned:
                    raise ValueError("导入文件中没有有效的术语词条。")
                self._data["entries"] = cleaned
                self._persist_unlocked()
                self._rebuild_index_unlocked()
                return {"imported": len(cleaned), "total": len(cleaned), "mode": "replace"}

            by_id = {e["id"]: e for e in self._data["entries"]}
            added, updated = 0, 0
            for item in entries:
                c = self._normalize_entry(item)
                if not c:
                    continue
                if c["id"] not in by_id:
                    if len(self._data["entries"]) < MAX_GLOSSARY_ENTRIES:
                        self._data["entries"].append(c)
                        by_id[c["id"]] = c
                        added += 1
                else:
                    idx = self._data["entries"].index(by_id[c["id"]])
                    self._data["entries"][idx] = c
                    by_id[c["id"]] = c
                    updated += 1
            self._persist_unlocked()
            self._rebuild_index_unlocked()
            return {"added": added, "updated": updated, "total": len(self._data["entries"]), "mode": "merge"}

    def record_feedback(self, term_id: str, action: str, word: str) -> dict:
        w = _sanitize_text_token(word, 40)
        if not term_id or not w:
            return {"ok": False, "message": "缺少词条 ID 或反馈词。"}
        with self.lock:
            target = next((it for it in self._data["entries"] if it["id"] == term_id), None)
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
                target["userModified"] = True
                self._persist_unlocked()
                self._rebuild_index_unlocked()
                return {"ok": True, "message": f"已将「{w}」加入 {target['canonical']} 的防误伤黑名单。", "glossary": self.snapshot()}
            if action == "remember_alias":
                target["blacklist"] = [b for b in target["blacklist"] if b.lower() != wl]
                if wl != target["canonical"].lower() and not any(a.lower() == wl for a in target["aliases"]):
                    if len(target["aliases"]) >= 30:
                        target["aliases"] = target["aliases"][-29:]
                    target["aliases"].append(w)
                target["origin"] = "user"
                target["userModified"] = True
                self._persist_unlocked()
                self._rebuild_index_unlocked()
                return {"ok": True, "message": f"已记住别名「{w} → {target['canonical']}」（已升级为个人记忆库优先）。", "glossary": self.snapshot()}
            return {"ok": False, "message": "不支持的反馈类型。"}

    def bump_hit_counts(self, term_ids):
        if not term_ids:
            return
        with self.lock:
            changed = False
            id_set = set(term_ids)
            now_ms = int(time.time() * 1000)
            for it in self._data["entries"]:
                if it["id"] in id_set:
                    it["hitCount"] = int(it.get("hitCount", 0)) + 1
                    it["lastHitAt"] = now_ms
                    changed = True
            if changed:
                self._persist_unlocked()
                self._rebuild_index_unlocked()

    def build_whisper_bias(self, base_prompt: str):
        """O(1) 读取预热好的 Whisper <=160 token 热词与极简语种锚点缓存"""
        idx = self._index
        if idx is None:
            return "", base_prompt
        hw, pr = idx.cached_whisper_bias
        return hw, (pr or base_prompt)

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

    def _score_english_candidate_fast(self, c_norm: str, sk_c: str, core_c: str, t_norm: str, sk_t: str, core_t: str) -> tuple:
        if not c_norm or not t_norm:
            return 0.0, 0.0, 0.0
        len_ratio = min(len(c_norm), len(t_norm)) / max(len(c_norm), len(t_norm))
        if len_ratio < 0.45:
            return 0.0, 0.0, 0.0
        char_sim = _sim_ratio(c_norm, t_norm)
        phon_sk = _sim_ratio(sk_c, sk_t)
        phon_core = _sim_ratio(core_c, core_t)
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
        零深拷贝高速四级多信号术语纠错（严格执行：个人记忆库 > 预置/线上常用词）
        """
        raw_text = str(text or "")
        if not raw_text.strip():
            return {"text": raw_text, "rawText": raw_text, "corrections": []}

        idx = self._index
        if idx is None or not idx.enabled or not idx.entries:
            return {"text": raw_text, "rawText": raw_text, "corrections": []}

        threshold = idx.fuzzy_threshold
        ctx_boost = idx.context_boost
        out = raw_text
        corrections = []
        hit_term_ids = []

        nonce = f"{uuid.uuid4().int % 100000000:08d}"
        protected_spans = {}
        tok_seq = 0

        def _protect(canonical_str: str) -> str:
            nonlocal tok_seq
            tok_seq += 1
            key = f"\uE000{nonce}_{tok_seq}\uE001"
            protected_spans[key] = canonical_str
            return key

        # ---------- Level 1：两阶段单遍正则（Stage 0: 个人记忆库先扫锁区 -> Stage 1: 常用词补漏） ----------
        for tier, ascii_rx, ascii_map, cjk_rx, cjk_map in idx.l1_stages:
            tier_name = "memory" if tier == 0 else "common"
            for rx, pmap in ((ascii_rx, ascii_map), (cjk_rx, cjk_map)):
                if rx is None:
                    continue
                out_low_snap = out.lower()

                def _stage_repl(m, _pmap=pmap, _olow=out_low_snap, _tname=tier_name):
                    matched = m.group(0)
                    rec = _pmap.get(matched) or _pmap.get(matched.lower())
                    if not rec:
                        return matched
                    pat, entry, kind, bl_list, bl_lower, need_ctx, case_sens = rec
                    if case_sens and matched != pat:
                        return matched
                    canonical = entry["canonical"]
                    if matched == canonical:
                        return _protect(canonical)
                    if matched.lower() in bl_lower:
                        return matched
                    ctx_hits = []
                    if need_ctx and kind == "alias":
                        ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                        if not ctx_hits:
                            return matched
                    if kind == "alias" and bl_list:
                        ms, me = m.start(), m.end()
                        pat_len = len(pat)
                        for bterm in bl_list:
                            bl_s = bterm.lower()
                            if not bl_s or len(bl_s) <= pat_len:
                                continue
                            win_s = max(0, ms - len(bl_s))
                            win_e = min(len(_olow), me + len(bl_s))
                            sub_pos = _olow.find(bl_s, win_s, win_e)
                            if sub_pos >= 0 and ms < sub_pos + len(bl_s) and me > sub_pos:
                                return matched
                    corrections.append({
                        "from": matched,
                        "to": canonical,
                        "termId": entry["id"],
                        "tier": _tname,
                        "method": "alias+context" if need_ctx else kind,
                        "score": 1.0,
                        "contextHits": ctx_hits,
                        "_pos": m.start()
                    })
                    hit_term_ids.append(entry["id"])
                    return _protect(canonical)

                out = rx.sub(_stage_repl, out)

        # ---------- Level 2 + Level 3：英文首音簇倒排桶模糊音素匹配（个人记忆库优先） ----------
        if idx.en_buckets:
            tok_ranges = [(m.start(), m.end()) for m in re.finditer(rf"\uE000{nonce}_\d+\uE001", out)]
            tokens = [
                m for m in _RE_ASCII_WORD.finditer(out)
                if not any(m.start() < te and m.end() > ts for ts, te in tok_ranges)
            ]
            replacements = []
            used_idx = set()

            for i in range(len(tokens)):
                if i in used_idx:
                    continue
                candidates = []
                if i + 1 < len(tokens) and out[tokens[i].end():tokens[i + 1].start()] == " ":
                    candidates.append((tokens[i].start(), tokens[i + 1].end(), out[tokens[i].start():tokens[i + 1].end()], (i, i + 1)))
                candidates.append((tokens[i].start(), tokens[i].end(), tokens[i].group(0), (i,)))

                for st, ed, cand_txt, idx_tuple in candidates:
                    cand_low = cand_txt.lower()
                    c_norm = re.sub(r"[\s\-_]+", "", cand_low)
                    if len(re.sub(r"[^a-z]", "", c_norm)) < 3:
                        continue
                    if len(idx_tuple) == 1 and cand_low in COMMON_EN_STOPWORDS:
                        continue

                    sk_c = en_phonetic_skeleton(c_norm)
                    if not sk_c:
                        continue
                    core_c = en_consonant_core(c_norm)
                    # 首音簇桶检索 + 少量跨首音回退（仅当主桶无命中）
                    pool = idx.en_buckets.get(sk_c[0], ())
                    if not pool:
                        continue

                    best_rank = None
                    best_entry = None
                    best_meta = None

                    for tier, entry, canonical, t_norm, sk_t, core_t, bl_lower in pool:
                        if cand_low == canonical.lower() or cand_low in bl_lower:
                            continue
                        if len(idx_tuple) == 2 and (" " not in canonical and len(canonical) < 6):
                            continue
                        base_s, char_s, phon_s = self._score_english_candidate_fast(c_norm, sk_c, core_c, t_norm, sk_t, core_t)
                        if base_s < 0.56:
                            continue
                        ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                        boost = min(0.22, ctx_boost + (0.04 if len(ctx_hits) >= 2 else 0.0)) if ctx_hits else 0.0
                        final_s = min(1.0, round(base_s + boost, 3))
                        eff_thresh = threshold if ctx_hits else max(threshold, 0.84)
                        if final_s >= eff_thresh:
                            # 个人记忆库（tier=0）绝对优先于预置/线上常用词（tier=1）
                            rank_key = (1 if tier == 0 else 0, final_s)
                            if best_rank is None or rank_key > best_rank:
                                best_rank = rank_key
                                best_entry = entry
                                best_meta = (tier, final_s, ctx_hits)

                    if best_entry is not None:
                        tier, final_s, ctx_hits = best_meta
                        corr = {
                            "from": cand_txt,
                            "to": best_entry["canonical"],
                            "termId": best_entry["id"],
                            "tier": "memory" if tier == 0 else "common",
                            "method": "phonetic+context" if ctx_hits else "phonetic+fuzzy",
                            "score": final_s,
                            "contextHits": ctx_hits[:4],
                            "_pos": st
                        }
                        replacements.append((st, ed, _protect(best_entry["canonical"]), corr))
                        hit_term_ids.append(best_entry["id"])
                        for u in idx_tuple:
                            used_idx.add(u)
                        break

            for st, ed, rep_tok, corr in sorted(replacements, key=lambda x: -x[0]):
                out = out[:st] + rep_tok + out[ed:]
                corrections.append(corr)

        # ---------- Level 2b + Level 3：中文单次拼音切分 + (首音节, 字长) 倒排桶（个人记忆库优先） ----------
        cjk_buckets, cjk_lens = idx.get_cjk_buckets()
        if cjk_buckets and cjk_lens:
            cjk_repls = []
            for run in _RE_CJK_RUN.finditer(out):
                seg = run.group(0)
                seg_start = run.start()
                seg_len = len(seg)
                seg_syls = zh_fuzzy_pinyin_list(seg)
                if len(seg_syls) != seg_len:
                    continue
                pos = 0
                while pos < seg_len:
                    first_syl = seg_syls[pos]
                    best = None
                    best_rank = None
                    for clen in cjk_lens:
                        if pos + clen > seg_len:
                            continue
                        bucket = cjk_buckets.get((first_syl, clen))
                        if not bucket:
                            continue
                        sub = seg[pos:pos + clen]
                        fp_sub = "".join(seg_syls[pos:pos + clen])
                        for tier, entry, can, fp_can, can_len, bl_set in bucket:
                            if sub == can or sub in bl_set:
                                continue
                            psim = _sim_ratio(fp_sub, fp_can)
                            if psim < 0.80:
                                continue
                            ctx_hits = self._check_context_hit(entry, raw_text, rolling_context)
                            boost = min(0.18, ctx_boost) if ctx_hits else 0.0
                            final_s = min(1.0, round(psim + boost, 3))
                            eff_thresh = (0.92 if ctx_hits else 1.0) if can_len <= 2 else (0.86 if ctx_hits else 0.92)
                            if final_s >= eff_thresh:
                                rank_key = (1 if tier == 0 else 0, final_s, can_len)
                                if best_rank is None or rank_key > best_rank:
                                    best_rank = rank_key
                                    best = (tier, final_s, can_len, sub, entry, ctx_hits)
                    if best is not None:
                        tier, final_s, can_len, sub, entry, ctx_hits = best
                        corr = {
                            "from": sub,
                            "to": entry["canonical"],
                            "termId": entry["id"],
                            "tier": "memory" if tier == 0 else "common",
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

        if protected_spans:
            tok_rx = re.compile(rf"\uE000{nonce}_\d+\uE001")
            out = tok_rx.sub(lambda m: protected_spans.get(m.group(0), m.group(0)), out)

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
