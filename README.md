# 提示词翻译器（土豆姐版）v6.2 · Windows 10 / 11 正式版（开源仓库）

> **公网发布与功能介绍页（手机 / 电脑双端自适应）**：https://loudongxiao1-spec.github.io/prompt-mythmaker-win/  
> **Windows 64 位单文件安装包永久直链（约 645 MB · 免管理员权限）**：https://github.com/loudongxiao1-spec/prompt-mythmaker-win/releases/download/v6.2.0/PromptMythmaker-Setup-v6.2.0-win64.exe  
> **🍎 苹果电脑（macOS）原版仓库（原作者 do同学）**：https://github.com/do-tongxue/prompt-mythmaker

一款专为 **Windows 10 / 11** 打造的桌面级 AI 提示词实时翻译与语音听写工作台。把随口一说的想法，按 13 条土豆姐方法论快速翻译成结构清晰、约束明确、带验收标准的高水准 AI 提示词。

---

## 核心特性（v6.2 全 VPN 自愈 + 8 大模型深度加固版）

1. **纯标准库零依赖多代理 / VPN 自适应引擎（v6.2 新增）**：实时读取 Windows 最新 HTTP/HTTPS/SOCKS5 系统代理与环境变量；内置 RFC 1928 SOCKS5 远程域名解析隧道（兼容 v2rayN / Clash / Sakura CAT / Sing-box）；僵尸死代理毫秒级自动故障转移至 TUN 虚拟网卡与强制 IPv4 兜底；自动重试 VPN 节点断流抖动；第一时间识别并中文提示香港/国内节点地区封禁。
2. **8 大主流大模型生态 + Gemini/OpenAI 2026 新模型与智能自愈**：原生支持 **DeepSeek、OpenAI / Codex（默认 `gpt-6-luna`，官方 Responses + 中转直走 Chat 双路由）、Google Gemini（完整兼容最新 `AQ.` 与 `AIza` 密钥，默认免费高速 `gemini-3.5-flash-lite` 1.5 秒出稿，旧模型 404 自动切换推荐模型自愈）、Anthropic Claude、阿里云 Qwen、月之暗面 Kimi、智谱 GLM、自定义接口 / 本机 Ollama 免 Key 直连**；设置页「测试链路」通过后自动保存同步并显示当前网络通道。
3. **GitHub Releases 一键检测更新与无损自动升级**：支持启动静默检测、设置页「软件更新」与托盘右键一键检测更新；内置官方域名白名单防 SSRF、HTTP Range 断点续传、双源 SHA-256 + PE `MZ` 魔数强校验与无损静默覆盖重启，**100% 保留个人 Key、皮肤、3D 形象、历史记录与术语记忆库**。
4. **13 条提示词方法论 + 本机离线引擎**：完整保留 13 条方法论亮灯图谱、正文片段高亮溯源、原话「全文 / 精简 / 隐藏」三态自由切换与一键二次深化；无 API Key 也能本机零成本改写。
5. **4 档苹果 HIG 液态玻璃皮肤 + 5 款 3D 桌宠形象**：星夜液态 / 晨雾晴空 / 极光暖琥珀 / 纯净石墨 4 档皮肤 + 5 款 3D 形象，嵌入 Win10/11 `PerMonitorV2` 高分屏 DPI 清单，关闭放大主窗或退出托盘均**优先切回桌面宠物形态**。
6. **极速双引擎离线中英语音 + 整句丢弃 + 28 条术语记忆库 + 双栏数据洞察**：内置 **Faster-Whisper Small + SenseVoiceSmall** 双本地离线模型（免翻墙、硬锁定仅中英文、上下同帧同步）、9 边界整句丢弃、四级多信号防误伤术语记忆库与 81.4 MB 轻盈常驻。

---

## 仓库目录结构

```text
├── index.html                   # GitHub Pages 公网双端自适应宣传发布页
├── images/                      # 宣传页真机实拍截图与角色图标
├── docs/                        # 完整安装与模型配置说明、SHA-256 校验文件
├── .github/workflows/           # 云端 Windows 自动编译打包与发布工作流
└── app/                         # Windows 正式版 v6.2 完整开源源码
    ├── backend.py               # Python 本地后端（8 大模型全协议适配 + 离线双语音 + SSE 实时流）
    ├── net_transport.py         # 纯标准库动态代理 + RFC 1928 SOCKS5 + TUN/IPv4 VPN 自愈传输引擎
    ├── updater.py               # GitHub Releases 检测更新、断点续传、SHA-256 强校验与无损自动升级引擎
    ├── glossary_engine.py       # 28 条常用词与四级多信号防误伤术语纠错引擎
    ├── index.html               # 主浮窗 / 独立历史工作台 / 独立偏好设置（含软件更新页）
    ├── css/style.css            # 4 档苹果 HIG 液态玻璃皮肤与布局样式
    ├── js/                      # 前端核心状态机、13 条方法论库、本机规则引擎与动效套件
    ├── host/
    │   ├── FloatingHost.cs      # C# WinForms + WebView2 零毛刺 DWM 透明抗锯齿四窗宿主
    │   └── app.manifest         # Windows 10/11 兼容声明与 PerMonitorV2 高分屏 DPI 清单
    ├── assets/                  # 应用图标与 5 款 3D 角色素材
    ├── tests/                   # 132 项规则单测与语音/术语纠错测试套件
    ├── requirements.txt         # Python 运行依赖清单
    ├── build_host.ps1           # 编译桌面宿主 PromptMythmaker.exe
    ├── build_installer.ps1      # Inno Setup 6 单文件打包脚本
    └── installer.iss            # Inno Setup 6 安装向导脚本（支持无损静默覆盖升级与自动重启）
```

---

## 快速开始

### 方式一：直接下载安装包（推荐普通用户）
直接从 [Releases v6.2.0](https://github.com/loudongxiao1-spec/prompt-mythmaker-win/releases/tag/v6.2.0) 下载 `PromptMythmaker-Setup-v6.2.0-win64.exe`（内置精简 Python 运行时与双离线中英语音模型），双击 30 秒即可免管理员权限安装使用。已安装 `v6.1.0` 的用户可直接在软件「偏好设置 → 软件更新」一键自动升级。

- **SHA-256**：`0000000000000000000000000000000000000000000000000000000000000000`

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

---

## 开源协议与致敬

- 本仓库源码基于 **MIT License** 开源，欢迎 Star、Fork、提 Issue 与 PR。
- 致敬原作者 **do同学** 的开源项目与提示词方法论灵感（**macOS 苹果电脑原版仓库**：https://github.com/do-tongxue/prompt-mythmaker ）；13 条方法论参考自 [poteto.fyi/prompts](https://poteto.fyi/prompts/)。
