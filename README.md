# 提示词翻译器（土豆姐版）· Windows 10 / 11 正式版 (v7.0.2)

> 🍎 **使用苹果电脑（macOS）？** 请前往原作者 **do同学** 的 macOS 原版仓库：[https://github.com/do-tongxue/prompt-mythmaker](https://github.com/do-tongxue/prompt-mythmaker)  
> 🌐 **公网双端介绍页与 222 条词库独立下载**：[https://loudongxiao1-spec.github.io/prompt-mythmaker-win/](https://loudongxiao1-spec.github.io/prompt-mythmaker-win/)

专为 Windows 10 / 11 打造的桌面级 AI 提示词实时翻译与离线语音工作台：100% 传承 13 条土豆姐提示词方法论与本机离线引擎，内置 **9 款苹果 3D 液态玻璃桌宠形象**、个人常用库与固定习惯自动插入、消息下方可自定义补充框、222 条专业词库（个人记忆库绝对优先）、每段话后语言习惯自学习、8 大模型地区科普与全 VPN/SOCKS5 自愈、双引擎离线中英语音与 GitHub 一键自动更新。

## v7.0.2 核心稳定性升级（强烈建议全员更新）

- **彻底根治 Win10/双屏卡顿与拖拽锁死**：安全拖拽机制强校验左键态与真实光标坐标，彻底杜绝桌面图标/任务栏/Win 键失灵；移除致死 SVG 位移滤镜与待机 WebGL2/CSS 空转，隐藏成桌宠自动挂起 WebView2，实测渲染内存直降 **94.3%**（1.44GB → 82.8MB）、GPU 待机 CPU 直降 **99.7%**！
- **根治句柄泄漏与后端防阻塞**：修复端口看门狗句柄泄漏、加固 `/api/audio/devices` 2.5s 超时保护与 `/api/asr/stream` 连接回收，25 并发压测 P50 仅 9.2ms。
- **9 款苹果 3D 液态玻璃角色桌宠（3×3 九宫格）**：暖金土豆姐 / 水晶小猫 / 云朵柴犬 / 星际助手 / 冰蓝雪狐 / **樱粉拉布布 / 薄荷拉布布 / 聪明边牧 / 呆萌二哈**。
- **个人常用库 + 222 条词库（记忆库绝对优先）+ 语言习惯自学习 + 8 大模型地区科普**。

## 立即下载

- **Windows 10 (1809+) / Windows 11 64 位安装包**：[下载 PromptMythmaker-Setup-v7.0.2-win64.exe](https://github.com/loudongxiao1-spec/prompt-mythmaker-win/releases/download/v7.0.2/PromptMythmaker-Setup-v7.0.2-win64.exe)
- **SHA-256**：`0000000000000000000000000000000000000000000000000000000000000000`
- **安装与模型科普指南**：[docs/install-guide.md](docs/install-guide.md)
- **独立词库与常用习惯包**：[packs/glossary-pack.json](packs/glossary-pack.json) | [packs/glossary-pack.csv](packs/glossary-pack.csv) | [packs/glossary-pack.md](packs/glossary-pack.md) | [packs/snippets-pack.json](packs/snippets-pack.json)

## 开源协议与致敬

本项目采用 MIT License 开源；核心提示词方法论致敬原作者 [do-tongxue/prompt-mythmaker](https://github.com/do-tongxue/prompt-mythmaker)（macOS 版）及 [poteto.fyi/prompts](https://poteto.fyi/prompts/)。
