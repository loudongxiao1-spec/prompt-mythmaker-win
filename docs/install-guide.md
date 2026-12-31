# 提示词翻译器（土豆姐版）v6.0 · Windows 安装与使用说明

## 一、系统要求

- **操作系统**：Windows 10（1809 及以上）或 Windows 11（64 位）
- **运行组件**：Microsoft Edge WebView2 运行时（Windows 11 默认自带；如在部分精简版 Windows 10 上缺失，安装向导会自动检测并引导至微软官网下载安装）
- **权限要求**：**无需管理员权限**，默认安装至当前用户目录 `%LOCALAPPDATA%\Programs\PromptMythmaker\`
- **硬件友好（非高配电脑优化）**：默认开启「低内存省电模式」，按需懒加载离线语音模型，空闲 5 分钟自动释放语音引擎内存，待机常驻占用极低。

---

## 二、安装与启动步骤

1. 双击安装包 `PromptMythmaker-Setup-v6.0-win64.exe`。
2. 按向导提示一路点击 **Next → Install**（可按需勾选「创建桌面快捷方式」或「开机自动启动」）。
3. 安装完成后勾选 **立即启动 提示词翻译器（土豆姐版）** 并点 Finish，屏幕上方即可出现悬浮指令栏，右下角系统托盘也会驻留快捷图标。
4. **隐私与数据隔离**：您的 API Key（经 Windows DPAPI 本机账号加密）、历史对照记录与个人术语库均保存在 `%LOCALAPPDATA%\PromptMythmaker\data\`，卸载软件时可自由选择保留或清除。

---

## 三、核心功能速览

- **4 档苹果 HIG 皮肤 + 5 款 3D 液态玻璃形象**：打开右上角齿轮「偏好设置 → 外观与形象」，可即时切换「星夜液态 / 晨雾晴空 / 极光暖琥珀 / 纯净石墨」皮肤、「暖金土豆姐 / 水晶小猫 / 云朵柴犬 / 星际助手 / 冰蓝雪狐」角色形象，以及窗口基准宽度、正文字号与字体风格。
- **开箱即用双引擎仅中英离线语音 + 整句丢弃 + 术语记忆库**：内置 Faster-Whisper Small 与 SenseVoiceSmall 双本地语音模型，无需联网下载；听写支持「丢弃本句 / 撤回上句」与常用术语自动纠错。
- **离线即用 + 8 大在线大模型自由切换**：未填任何 API Key 时即可使用「本机土豆姐规则引擎」0 消耗离线改写；填入任意一家 API Key 后立即解锁深度在线改写与多视角重译。

---

## 四、主流大模型调研与 API Key 配置说明

> 以下模型与接入方式均基于各厂商官方 API 文档整理（仅列公开核实接口；各平台实时定价与免费额度会随官方策略调整，请以对应控制台页面为准）。安装包内**不含任何他人 API Key**，请在首次使用时于「偏好设置 → 模型与 API」填入您自己的 Key：

| 服务商 | 官方接入地址（软件已预设） | 推荐默认模型 | 适用场景与特点 | 密钥获取入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DeepSeek 官方** | `https://api.deepseek.com` | `deepseek-flash` / `deepseek-v4-pro` | 中文提示词改写极速流畅、性价比高，支持可选深度思考开关 | DeepSeek 开放平台 |
| **OpenAI / Codex** | `https://api.openai.com/v1` | `gpt-6-luna` / `gpt-5.3-codex` | 自动兼容官方 `/v1/responses` 与 `/v1/chat/completions` 双协议，适合编码与工程指令改写 | `https://platform.openai.com/api-keys` |
| **Google Gemini** | `https://generativelanguage.googleapis.com` | `gemini-flash-latest` / `gemini-3.8-flash` | 响应快、长上下文能力强；注意 Google Gemini Plus / AI 网页订阅**不包含**独立 API 额度，需在 AI Studio 单独申请 API Key | `https://aistudio.google.com/apikey` |
| **Anthropic Claude** | `https://api.anthropic.com` | `claude-sonnet-5-6` / `claude-opus-5-6` | 原生 `/v1/messages` 协议接入，文字结构感与审慎追问能力强 | Anthropic Console |
| **阿里云百炼 (Qwen)** | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` / `qwen-max` | 国内直连低延迟，中文理解扎实 | 阿里云百炼控制台 |
| **月之暗面 (Kimi)** | `https://api.moonshot.cn/v1` | `kimi-k3` / `kimi-k2.6` | 国内直连，擅长超长口述整理与结构化拆解 | Moonshot 开放平台 |
| **智谱 BigModel (GLM)** | `https://open.bigmodel.cn/api/paas/v4` | `glm-5` / `glm-5.3-flash` | 国内直连，支持极速版与强推理版自由切换 | 智谱 AI 开放平台 |
| **自定义兼容接口** | 任意 OpenAI 兼容 `https://` 地址或本机 Ollama `http://127.0.0.1:11434/v1` | 填入后点击「拉取」即可在独立下拉框选择具体模型 | 兼容 One-API / New-API 中转站、企业网关与本地部署模型 | 对应平台或本机服务 |

### 配置步骤
1. 点击浮窗右下角齿轮打开 **偏好设置 → 模型与 API**。
2. 点击顶部 8 大服务商卡片中的任意一家。
3. 粘贴您的 API Key，在「选择具体模型」下拉框挑选模型（或点击右侧「拉取」刷新实时模型列表），然后点「测试 API 链路」验证连通性。
4. 点击右下角 **保存并同步**，顶部横幅即会显示当前正在生效的服务商与具体模型。

---

## 五、常用快捷键与卸载

- **呼出 / 隐藏主浮窗**：`Alt + Space`（可在设置中修改，打游戏可一键开启「游戏防误触模式」）
- **一键开始 / 停止语音听写**：`Alt + V`
- **单击左上角角色 Logo**：秒变桌面纯角色浮球；**右键点击 Logo**：打开统一苹果风格放大/缩小与快捷菜单
- **卸载软件**：在 Windows「设置 → 应用 → 已安装的应用」或开始菜单中选择「卸载 提示词翻译器（土豆姐版）」即可干净卸载。
