# 提示词翻译器（土豆姐版）v6.0 · Windows 10 / 11 正式版（开源仓库）

> **公网发布与功能介绍页（手机 / 电脑双端自适应）**：https://loudongxiao1-spec.github.io/prompt-mythmaker-win/  
> **Windows 64 位单文件安装包永久直链（646.28 MB · 免管理员权限）**：https://github.com/loudongxiao1-spec/prompt-mythmaker-win/releases/download/v6.0.0/PromptMythmaker-Setup-v6.0-win64.exe  
> **🍎 苹果电脑（macOS）原版仓库（原作者 do同学）**：https://github.com/do-tongxue/prompt-mythmaker

一款专为 **Windows 10 / 11** 打造的桌面级 AI 提示词实时翻译与语音听写工作台。把随口一说的想法，按 13 条土豆姐方法论快速翻译成结构清晰、约束明确、带验收标准的高水准 AI 提示词。

---

## 核心特性

1. **13 条提示词方法论 + 本机离线引擎**：完整保留 13 条方法论亮灯图谱、正文片段高亮溯源、原话「全文 / 精简 / 隐藏」三态自由切换与一键二次深化（更精简 / 补验收标准 / 偏技术架构）；无 API Key 也能本机零成本改写。
2. **8 大主流大模型生态 + 2.27 秒极速提纯**：原生支持 **DeepSeek、OpenAI / Codex（Responses + Chat 双协议）、Google Gemini、Anthropic Claude、阿里云 Qwen、月之暗面 Kimi、智谱 GLM、自定义 OpenAI 兼容接口 / Ollama**；精简输入指令 74%，DeepSeek 极速模式实测 **2.27 秒**出稿，内置全协议参数自适应降级、8192 token 上限、半截 JSON 智能抢救与 Windows DPAPI 本地密钥加密。
3. **4 档苹果 HIG 液态玻璃皮肤 + 5 款 3D 桌宠形象**：星夜液态 / 晨雾晴空 / 极光暖琥珀 / 纯净石墨 4 档皮肤 + 暖金土豆姐 / 水晶小猫 / 云朵柴犬 / 星际助手 / 冰蓝雪狐 5 款形象，四窗联动且重启持久化；关闭放大主窗或退出托盘均**优先切回桌面宠物形态**。
4. **极速双引擎离线中英语音 + 整句丢弃 + 28 条术语记忆库**：支持 **Faster-Whisper Small + SenseVoiceSmall** 双本地离线模型（免翻墙、硬锁定仅中英文、上下输入框与弹幕同帧同步）、9 边界「整句丢弃 / 撤回上句」状态机，以及四级多信号防误伤术语记忆库（如 `VoBody → WoRKBUDDY`、`业收 → 验收` 且 0 误伤“营业收入”）。
5. **独立双栏「历史与数据洞察」工作台 + 81.4 MB 轻盈常驻**：4 卡实时 KPI 仪表盘、收藏/批注/导出 Markdown & JSON，默认开启低内存省电模式（空闲 5 分钟自动释放语音模型，后台私有提交内存约 81.4 MB）。

---

## 仓库目录结构

```text
├── index.html                   # GitHub Pages 公网双端自适应宣传发布页
├── images/                      # 宣传页真机实拍截图与角色图标
├── docs/                        # 完整安装与模型配置说明、SHA-256 校验文件
├── .github/workflows/           # 云端 Windows 自动拉模型 + Inno Setup 编译发布流
└── app/                         # Windows 正式版 v6.0 完整开源源码
    ├── backend.py               # Python 本地后端（8 大模型适配 + 离线双语音 + SSE 实时流）
    ├── glossary_engine.py       # 28 条常用词与四级多信号防误伤术语纠错引擎
    ├── index.html               # 主浮窗 / 独立历史工作台 / 独立偏好设置前端页面
    ├── css/style.css            # 4 档苹果 HIG 液态玻璃皮肤与布局样式
    ├── js/                      # 前端核心状态机、13 条方法论库、本机规则引擎与动效套件
    ├── host/FloatingHost.cs     # C# WinForms + WebView2 零毛刺 DWM 透明抗锯齿四窗宿主
    ├── assets/                  # 应用图标与 5 款 3D 角色素材
    ├── tests/                   # 132 项规则单测与语音/术语纠错测试套件
    ├── requirements.txt         # Python 运行依赖清单
    ├── build_host.ps1           # 编译桌面宿主 PromptMythmaker.exe
    ├── build_installer.ps1      # Inno Setup 6 单文件打包脚本
    └── installer.iss            # Inno Setup 6 安装向导脚本
```

---

## 快速开始

### 方式一：直接下载安装包（推荐普通用户）
直接从 [Releases v6.0.0](https://github.com/loudongxiao1-spec/prompt-mythmaker-win/releases/tag/v6.0.0) 下载 `PromptMythmaker-Setup-v6.0-win64.exe`（646.28 MB，内置精简 Python 运行时与双离线中英语音模型），双击 30 秒即可免管理员权限安装使用。

- **SHA-256**：`ADD0B244590D59E141D1DF67DC622F60D97DF412F92C060167879B04DDD207DE`

### 方式二：从源码本地运行（适合开发者）
1. 克隆仓库并安装 Python 3.10+ 依赖：
   ```powershell
   git clone https://github.com/loudongxiao1-spec/prompt-mythmaker-win.git
   cd prompt-mythmaker-win/app
   pip install -r requirements.txt
   ```
2. 启动本地后端并在浏览器打开调试：
   ```powershell
   python backend.py --port 18765
   # 浏览器访问 http://127.0.0.1:18765/
   ```
3. 如需编译无边框 WebView2 原生桌面宿主 `PromptMythmaker.exe`：
   将 NuGet 包 `Microsoft.Web.WebView2` 中的 `Microsoft.Web.WebView2.Core.dll`、`Microsoft.Web.WebView2.WinForms.dll`、`WebView2Loader.dll` 放入 `app/` 后运行：
   ```powershell
   .uild_host.ps1
   ```

---

## 开源协议与致敬

- 本仓库源码基于 **MIT License** 开源，欢迎 Star、Fork、提 Issue 与 PR。
- 致敬原作者 **do同学** 的开源项目与提示词方法论灵感（**macOS 苹果电脑原版仓库**：https://github.com/do-tongxue/prompt-mythmaker ）；13 条方法论参考自 [poteto.fyi/prompts](https://poteto.fyi/prompts/)。

