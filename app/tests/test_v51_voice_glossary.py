# -*- coding: utf-8 -*-
"""v5.1 整句丢弃状态机 + 常用术语记忆库多信号纠错自动化测试"""

import json
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import glossary_engine as ge


def test_glossary_unit():
    with tempfile.TemporaryDirectory() as td:
        gm = ge.GlossaryManager(Path(td) / "glossary.json", lambda p, t: p.write_text(t, encoding="utf-8"))

        # 1. Whisper 前置热词与自然语句 prompt 生成
        hw, pr = gm.build_whisper_bias("base")
        assert "WoRKBUDDY" in hw and "Agent" in hw and "Skill" in hw
        assert "WoRKBUDDY" in pr and len(hw) < 400

        # 2. 显式别名命中
        r1 = gm.correct_text("我在 VoBody 里给 Agent 装了个 Skill")
        assert r1["text"] == "我在 WoRKBUDDY 里给 Agent 装了个 Skill", r1
        assert r1["corrections"][0]["method"] == "alias"

        # 3. 删光 WoRKBUDDY 别名，验证「发音骨架 + 编辑距离 + 上下文共现加权」独立生效
        snap = gm.snapshot()
        for e in snap["entries"]:
            if e["id"] == "term_workbuddy":
                e["aliases"] = []
        gm.save({"entries": snap["entries"]})

        r2 = gm.correct_text("帮我看看 VoBody 里面的 Agent 和 Skill 目录")
        assert "WoRKBUDDY" in r2["text"], f"无别名+上下文未能纠回: {r2}"
        assert r2["corrections"][0]["method"] == "phonetic+context"
        assert "Agent" in r2["corrections"][0]["contextHits"]

        # 4. 2-gram 拆词误识（Vo Body -> WoRKBUDDY）
        r2b = gm.correct_text("在 Vo Body 上配置 Agent Skill")
        assert "WoRKBUDDY" in r2b["text"], f"2-gram 未能纠回: {r2b}"

        # 5. 无上下文且命中日常基础词 / 黑名单 -> 0 误伤
        r3 = gm.correct_text("nobody knows my body and kill it still")
        assert r3["text"] == "nobody knows my body and kill it still", f"误伤日常英文词: {r3}"
        assert not r3["corrections"]

        # 6. 中文模糊拼音（平翘舌/同音错字，完全不在别名表中）
        r4 = gm.correct_text("优化一下图豆节的繁译器提示词")
        assert "土豆姐" in r4["text"] and "翻译器" in r4["text"], f"中文模糊拼音失败: {r4}"

        # 7. 一键反馈：撤销并加入黑名单 + 记住为别名
        fb1 = gm.record_feedback("term_workbuddy", "undo_blacklist", "VoBody")
        assert fb1["ok"]
        r5 = gm.correct_text("帮我看看 VoBody 里面的 Agent 和 Skill")
        assert "VoBody" in r5["text"], f"黑名单未拦截: {r5}"

        fb2 = gm.record_feedback("term_workbuddy", "remember_alias", "VoBody")
        assert fb2["ok"]
        r6 = gm.correct_text("打开 VoBody")
        assert "WoRKBUDDY" in r6["text"], f"记住别名未生效: {r6}"

        # 8. 保护令牌防碰撞 + 防链式展开 + hitCount 非法值容错
        r7 = gm.correct_text("测试 VoBody 以及用户原话 \uE000T1\uE001 结束")
        assert "\uE000T1\uE001" in r7["text"] and r7["text"].count("WoRKBUDDY") == 1, f"令牌碰撞: {r7}"
        gm.save({"entries": [
            {"id": "t_a", "canonical": "ALPHA_\uE000T2\uE001", "aliases": ["AAA"], "hitCount": "abc"},
            {"id": "t_b", "canonical": "BETA", "aliases": ["BBB"], "hitCount": 2}
        ]})
        r8 = gm.correct_text("AAA BBB")
        assert r8["text"] == "ALPHA_T2 BETA", f"链式展开或清洗异常: {r8}"
        assert [c["from"] for c in r8["corrections"]] == ["AAA", "BBB"], f"纠错顺序非从左到右: {r8}"

        # 9. build_whisper_bias 严格字符预算测试（28 条超长词条不超预算）
        long_entries = [{"id": f"t_{i}", "canonical": f"SuperLongTechTermNameNumber{i:02d}XYZ123456", "enabled": True} for i in range(28)]
        gm.save({"entries": long_entries})
        hw2, pr2 = gm.build_whisper_bias("base")
        assert len(hw2) <= 220 and len(pr2) <= 260, f"超出 Whisper 字符预算: hw={len(hw2)} pr={len(pr2)}"

    print("[PASS] test_glossary_unit (9/9)")


def test_cross_session_discard_guard():
    import backend
    asr = backend.LocalRealtimeASR()
    asr.active_session_id = 1
    asr.current_utt_id = 5
    asr.recording = True
    asr.speech_active = True
    res = asr.discard_current()
    assert res["ok"] and (1, 5) in asr.discarded_utt_ids
    # 模拟静默态再次丢弃，不应置位 discard_current_event 误清预缓冲
    asr.discard_current_event.clear()
    asr.speech_active = False
    asr.discard_current()
    assert not asr.discard_current_event.is_set()
    # 模拟重开麦 sid=2，确认 (1, 5) 依然保留不被清空
    asr.active_session_id = 2
    assert (1, 5) in asr.discarded_utt_ids
    print("[PASS] test_cross_session_discard_guard (3/3)")


def test_live_http_api():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def req(path, method="GET", body=None):
        url = f"http://127.0.0.1:18765{path}"
        headers = {"Host": "127.0.0.1:18765"}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Origin"] = "http://127.0.0.1:18765"
        elif method == "POST":
            headers["Origin"] = "http://127.0.0.1:18765"
        r = urllib.request.Request(url, data=data, headers=headers, method=method)
        with opener.open(r, timeout=8) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    st, status = req("/api/status")
    assert st == 200 and status.get("edition") == "5.1.0-win", status
    assert status.get("glossaryEnabled") is True and status.get("glossaryCount", 0) >= 8

    st, gl = req("/api/glossary")
    assert st == 200 and any(e["canonical"] == "WoRKBUDDY" for e in gl.get("entries", []))

    st, t_res = req("/api/glossary/test", "POST", {"text": "我在 VoBody 里给 Agent 装了个 Skill"})
    assert st == 200 and "WoRKBUDDY" in t_res.get("text", ""), t_res

    st, neg_res = req("/api/glossary/test", "POST", {"text": "nobody wants to kill this body"})
    assert st == 200 and neg_res.get("text") == "nobody wants to kill this body", neg_res

    st, disc = req("/api/asr/discard", "POST")
    assert st == 200 and disc.get("ok") is True, disc

    print("[PASS] test_live_http_api (5/5)")


if __name__ == "__main__":
    test_glossary_unit()
    test_cross_session_discard_guard()
    test_live_http_api()
    print("ALL_V51_BACKEND_TESTS_PASSED")
