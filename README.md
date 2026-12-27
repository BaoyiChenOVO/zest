<div align="center">

# Zest（星柚）

**零部署纯手机个人 AI 助手（Android / Capacitor）**

无需电脑 · 无需服务器 · 装上 APK，填一个 API Key，30 秒拥有会记事、能识屏、会主动关心、还能帮你记账与操作手机的随身 AI 搭档。

[![License: MIT](https://img.shields.io/badge/License-MIT-orange.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-v1.1.1-blue.svg)](https://github.com/BaoyiChenOVO/zest/releases)
[![Platform](https://img.shields.io/badge/Android-Capacitor%207-3DDC84.svg?logo=android&logoColor=white)](https://capacitorjs.com/)
[![PWA](https://img.shields.io/badge/iOS%20Safari-PWA-000000.svg?logo=safari&logoColor=white)](https://baoyichenovo.github.io/zest/)
[![Stack](https://img.shields.io/badge/React%2019-TypeScript%205.8-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)

</div>

---

## 下载与在线使用

| 平台 | 入口 | 说明 |
| :--- | :--- | :--- |
| **Android APK 直链** | [Zest-debug.apk (Latest)](https://github.com/BaoyiChenOVO/zest/releases/latest/download/Zest-debug.apk) | 完整原生能力（短信/通知自动抓取、无障碍代操作、离线中文 OCR/PDF、SQLite FTS5、原生定时主动推送） |
| **GitHub Releases** | [查看所有版本](https://github.com/BaoyiChenOVO/zest/releases/latest) | 含 APK 与 `latest.json`（SHA-256 校验） |
| **应用内自动更新源** | `https://api.github.com/repos/BaoyiChenOVO/zest/releases/latest` | 新版 APK 已默认内置，开箱支持 OTA 检查与校验更新 |
| **iOS Safari / 网页版 PWA** | [https://baoyichenovo.github.io/zest/](https://baoyichenovo.github.io/zest/) | 在 Safari 打开后点击底部「分享 → 添加到主屏幕」，即可全屏使用对话、30+ 内置工具、沙箱微插件、视觉看图、手动记账及 `.ics` 日历导出 |

---

## 简介

**Zest（星柚）** 是一款完全运行在 Android 手机本地的开源个人 AI 助手。它采用「React 19 + TypeScript 前端 + Capacitor 7 Android 原生插件」架构，把大模型对话、长期记忆、离线 OCR/PDF、自动记账、原生定时主动提醒、无障碍代操作以及远程生活 MCP 直连全部集成进一个 APK 里。

- **零后端部署**：不需要 Mac / Linux 常开服务器，不需要中转服务，手机直连模型与工具接口。
- **数据本地优先**：记忆、账本、对话摘要、API Key 均保存在手机本地（SQLite + FTS5 / LocalStorage），敏感数据不经第三方托管。
- **开源友好**：采用 [MIT License](./LICENSE)，支持自定义构建、私有 `.env.local` 预填与 GitHub Releases 应用内自更新。

## 核心特性（v1.1.1）

### 1. 10 大预置模型厂商（BYOK）
- 内置 **DeepSeek**、**通义千问（百炼）**、**智谱 GLM（含 AutoGLM）**、**火山方舟（豆包 / UI-TARS）**、**Kimi（Moonshot）**、**硅基流动 SiliconFlow**、**OpenAI**、**Google Gemini**、**OpenRouter**，以及 **自定义 OpenAI 兼容接口**（Ollama、vLLM、LM Studio 或任意中转站）。
- 对话模型与视觉操控模型可**独立配置**；高级视觉模型未配置或异常时自动降级到普通视觉模型，保证流程不断。

### 2. 端侧 SQLite + FTS5 长期记忆引擎
- 通过原生 [`ZestSqliteStore`](android/app/src/main/java/app/zest/assistant/ZestSqliteStore.java) 实现端侧 SQLite 持久化与 **FTS5 全文检索**（在老旧 ROM 上自动降级到 FTS4 / LIKE）。
- 统一管理个人档案（`USER`）、助手人设（`SOUL`）、结构化事实记忆（`MEMORY`）与过往会话摘要。
- 聊天中零额外请求静默记/改/忘（`memory_save` / `memory_forget`），基于中文分词自动回忆上下文，支持 JSON 导入与导出备份。

### 3. 离线中文 OCR、PDF 解析与下拉快捷识屏
- **离线中文 OCR**：集成 **ML Kit Text Recognition Chinese**（[`ZestOcrHelper`](android/app/src/main/java/app/zest/assistant/ZestOcrHelper.java)），后台线程离线识别截图与照片文字，不上传第三方 OCR 服务。
- **原生 PDF 提取**：集成 **PDFBox-Android**（[`ZestPdfExtractor`](android/app/src/main/java/app/zest/assistant/ZestPdfExtractor.java)），自动提取文本层；遇到扫描件或纯图片页自动回退到 `PdfRenderer` + ML Kit 离线 OCR。
- **系统快捷磁贴「星柚看屏幕」**：通过 [`ZestQuickTileService`](android/app/src/main/java/app/zest/assistant/ZestQuickTileService.java) + [`QuickCaptureActivity`](android/app/src/main/java/app/zest/assistant/QuickCaptureActivity.java) 在下拉控制中心一键收起通知栏、通过无障碍服务截屏并完成离线 OCR，无需反复弹出 `MediaProjection` 录屏授权。

### 4. 纯本地隐私自动记账
- [`src/services/ledger.ts`](src/services/ledger.ts) 采用纯本地规则解析**微信支付、支付宝、云闪付及银行消费通知/短信**，绝不将原始短信或支付通知发送给大模型，并自动过滤 OTP 验证码、推广广告与信用卡还款提醒。
- 内置 10 大消费分类（餐饮、交通出行、购物、日用百货、娱乐休闲、住房水电、医疗健康、学习办公、人情转账、其他），提供月度与分类统计视图（[`LedgerView.tsx`](src/components/LedgerView.tsx)）。
- 暴露内置工具 `zest_ledger_query`，可直接用自然语言询问「这个月外卖花了多少钱」「本周账单复盘」。

### 5. 内置联网搜索、网页阅读器与直连生态
- **联网搜索 `zest_web_search`**：内置多后端引擎（`auto` / **Bocha** / **Tavily** / **Serper** / 免费回退），支持时效性过滤（近 1 天 / 1 周 / 1 月）。
- **网页阅读器 `zest_read_webpage`**：抓取 `http/https` 网页标题与正文 Markdown，自动识别 UTF-8 / GBK 编码并清洗冗余广告。
- **原生 HTTP 直连与 7 大生活 MCP**：绕开 WebView CORS 限制，直连高德地图、和风天气 / Open-Meteo（免 Key）、快递查询、飞书、RSS / GitHub 动态，以及 **高德打车、滴滴出行、瑞幸咖啡、麦当劳中国、飞常准航班、飞猪旅行、快递 100**（以及可选 12306 远程 MCP）。涉及下单/叫车等敏感工具时自动弹窗确认。

### 6. Android 原生主动关怀与早晚简报
- 基于 `AlarmManager.setExactAndAllowWhileIdle()` 与开机自启广播，独立运行：
  - 早安天气与带伞建议、突发降雨 / 骤降温差预警
  - 出发前路况耗时提醒、晚安与明日日程预告
  - 晚间未取快递汇总、喝水护眼与自定义重复提醒
- 遵循 [`skills/zest-voice/SKILL.md`](skills/zest-voice/SKILL.md) 自然口语规范：拒绝客服腔与内部技术词，短而准。支持聊天中用自然语言直接调整提醒时间与开关。

### 7. 100% 端侧无障碍代操作
- 基于 720p 清晰截图 + Canvas **SoM 视觉标号** + 多窗口纯图标控件识别 + 双帧稳态等待 + 画面无变化防死循环反馈。
- 独立 Java 后台线程直连视觉/GUI 模型，兼容 **SoM** 与 **AutoGLM**（`do(...)` / `finish(...)`）双协议。
- 内置原生与引擎双层安全硬熔断：到达付款、结算、呼叫确认页自动停下，交由用户亲自确认。

### 8. AI 沙箱微插件、对话体验与国内生活联动
- **本地沙箱微插件**：对话中一句话生成独立 HTML 小工具（`window.cca` SDK + 严格 CSP 沙箱 `iframe` 禁外网），并内置 `zest_plugin_list` / `zest_plugin_save` / `zest_plugin_delete` 管理工具。
- **流畅对话交互**：支持思考过程折叠块、消息长按操作菜单（复制 / 追问 / 编辑 / 重新生成 / 自由选字 / 撤回）。
- **国内生活小组件**：短信/通知取件码与取餐码自动抓取（双端过滤 OTP）、闹钟 / 倒计时 / 日历 / 定位 / 网易云音乐控制与系统「分享 → Zest」。

### 9. 双通道应用内自更新
- 支持 **GitHub Releases API**（`https://api.github.com/repos/BaoyiChenOVO/zest/releases/latest`）与自建私有更新源（例如 `/api/app/latest?app=zest`），下载 APK 时自动执行 SHA-256 校验并引导安装。

## 项目结构

```text
zest/
├── android/                         # Capacitor 7 Android 工程（app.zest.assistant）
│   └── app/src/main/java/app/zest/assistant/
│       ├── CcaBridgePlugin.java     # Web ↔ Android 原生桥（HTTP/OCR/PDF/SQLite/通知/更新）
│       ├── CcaAccessibilityService.java
│       ├── DirectPhoneAgentEngine.java  # 端侧无障碍代操作引擎（SoM / AutoGLM）
│       ├── ZestSqliteStore.java     # SQLite + FTS5 长期记忆与账本存储
│       ├── ZestOcrHelper.java       # ML Kit 离线中文 OCR
│       ├── ZestPdfExtractor.java    # PDFBox-Android + 扫描页 OCR 回退
│       ├── ZestQuickTileService.java    # 系统快捷磁贴「星柚看屏幕」
│       ├── QuickCaptureActivity.java
│       ├── ZestImageHelper.java
│       └── ProactiveAlarmReceiver.java  # 原生定时主动提醒
├── src/
│   ├── bridge/ccaBridge.ts          # TypeScript 原生桥封装
│   ├── components/                  # 对话、账本、任务、连接器、长按菜单等 UI 组件
│   ├── data/                        # 默认配置、10 大模型厂商预设与人设 Skill
│   ├── hooks/                       # 流式输出、智能滚动、动画状态 Hook
│   ├── plugins/                     # 本地 AI 沙箱微插件宿主与 SDK
│   ├── services/
│   │   ├── builtinTools.ts          # 内置工具（搜索/网页/账本/微插件管理）
│   │   ├── connectors/              # 高德、和风天气、快递、飞书、RSS/GitHub、搜索、网页阅读
│   │   ├── ledger.ts                # 纯本地隐私记账解析与统计
│   │   ├── memoryEngine.ts          # 长期记忆与摘要检索
│   │   ├── directLlm.ts             # 直连大模型与工具调用循环
│   │   ├── mcpClient.ts             # 远程 HTTP MCP 客户端
│   │   └── updater.ts               # 双通道应用内自更新
│   └── types/cca.ts                 # 核心类型定义
├── scripts/
│   ├── build-apk.mjs                # 同步构建、生成元数据并打包 Debug APK
│   ├── gen-icons.mjs                # 生成全密度 Android 启动图标
│   ├── release-meta.mjs             # 生成 latest.json 发布元数据
│   └── unit-test.mjs                # 核心逻辑单元测试
├── skills/zest-voice/SKILL.md       # 对话与主动关怀语气规范
├── .github/workflows/ci.yml         # GitHub Actions CI（typecheck / test / build）
├── .env.example                     # 可选构建期预填模板（公开仓库全部留空）
├── CONTRIBUTING.md                  # 贡献指南
└── LICENSE                          # MIT 开源协议
```

## 隐私与安全

- **本地优先**：长期记忆、会话记录、记账数据与 API Key 均保存在设备本地，无中心化业务服务器。
- **敏感消息不送云**：OTP 验证码自动双端过滤；微信支付/支付宝/银行消费通知与短信均由本地正则解析记账，不送大模型。
- **操作确认熔断**：敏感 MCP 工具（下单、打车等）自动弹窗确认；无障碍代操作在付款、结算、呼叫确认页强制停下，由用户亲自完成。
- **防泄漏**：构建期可选预填配置放在 `.env.local`（已加入 `.gitignore`）；请勿提交 `.env.local`、`*.apk`、`*.keystore` / `*.jks` 或任何真实密钥。

## 快速开始与本地构建

### 环境要求
- **Node.js** 20+ 与 **npm**
- 打包 Android APK 额外需要：**JDK 17** 与 **Android SDK**（`ANDROID_HOME`）

### 常用命令

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/BaoyiChenOVO/zest.git
cd zest
npm install

# 2. （可选）复制环境变量模板，用于构建期预填模型/连接器/更新源
cp .env.example .env.local

# 3. 本地开发调试（浏览器预览 Web 层）
npm run dev

# 4. 代码检查、单元测试与生产构建
npm run typecheck
npm test
npm run build

# 5. （可选）重新生成全密度 Android 启动图标
npm run gen:icons

# 6. 同步 Web 资源、生成 latest.json 并打包 Debug APK（输出到 dist-apk/Zest-debug.apk）
npm run apk:debug
```

> Android 包名为 `app.zest.assistant`，支持与同类工具同机共存。如需离线 Gradle 构建，可设置 `GRADLE_OFFLINE=1 npm run apk:debug`。

## 参与贡献

欢迎提交 Issue 或 Pull Request！在提交 PR 前请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)，并确保本地通过：

```bash
npm run typecheck && npm test && npm run build
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
