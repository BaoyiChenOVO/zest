# Zest（小脆橙）

> **零部署纯手机个人 AI 助手** — 无需电脑、无需服务器、无需 OpenClaw；装一个 APK，填一个 API Key，30 秒拥有会记事、会提醒带伞、能帮你点外卖打车的随身橙子搭档。

## 核心亮点

- **预置 10 大模型厂商，填 Key 即用**：内置 DeepSeek、通义千问、智谱 GLM（含 AutoGLM）、火山方舟（豆包 / UI-TARS）、Kimi、硅基流动、OpenAI、Google Gemini、OpenRouter 与自定义 OpenAI 兼容接口；对话模型与视觉操控模型可独立配置，高级模型未配或异常时自动退化到普通视觉模型。
- **本地长期记忆引擎**：个人档案（`USER`）+ 人设（`SOUL`）+ 结构化事实记忆条（`MEMORY`）+ 过往会话摘要。聊天中零额外请求静默记/改/忘（`memory_save` / `memory_forget`），基于中文二元分词自动回忆过往摘要，支持 JSON 一键导出与导入备份。
- **纯手机原生主动推送**：基于 Android 原生 `AlarmManager.setExactAndAllowWhileIdle()` + 开机自启，独立运行早间天气带伞（和风天气 / 免费 Open-Meteo 免 Key）、日间降雨预警、晚安早睡、晚间未取快递汇总、喝水护眼与自定义重复提醒，内置电池优化白名单引导。
- **100% 端侧无障碍代操作**：720p/Q78 清晰截图 + Canvas SoM 视觉标号 + 多窗口纯图标控件识别 + 双帧稳态等待 + 画面无变化防死循环 feedback，独立 Java 后台线程直连视觉/GUI 模型（兼容 AutoGLM `do(...)` / `finish(...)` 语法），自带原生与引擎双层支付/叫车硬熔断。
- **7 大远程生活 MCP 直连**：通过 Android 原生 HTTP 桥绕开 CORS，手机直连高德打车、滴滴出行、瑞幸咖啡、麦当劳中国、飞常准航班、飞猪旅行、快递 100 MCP（以及可选的 12306 远程 HTTP MCP），敏感下单/叫车工具自动弹窗确认。
- **本地 AI 沙箱微插件**：对话中一句话生成独立 HTML 小工具（`window.cca` SDK，严格 CSP 禁外网 `iframe`），秒级保存在手机本地运行。
- **国内原生生活联动**：短信/通知取件码与取餐码自动抓取（双端过滤 OTP，微信消息仅本地处理不送大模型）、锁屏大字置顶、闹钟、倒计时、日历、定位、网易云音乐控制与系统「分享 → 小脆橙」。

## 包名与共存

- Android 包名：`app.zest.assistant`（可与原版「小钳子」`app.cca.companion` 同机共存）
- 默认视觉风格：暖奶油橙色主题 + 可爱橙子吉祥物（4 款柑橘系皮肤：元气脆橙 / 清甜柚子 / 晚霞血橙 / 青柠薄荷）
- **双通道应用内自更新**：在「我 → 更新源设置」同时支持 Tailscale 私有更新源（`https://.../api/app/latest?app=zest`）与 GitHub Releases API（`https://api.github.com/repos/<owner>/<repo>/releases/latest`），下载时自动执行 SHA-256 校验与安装引导。

## 开发与打包

```bash
cp .env.example .env.local  # 可选：私有预填 API Key / MCP / 更新源（已 gitignore）
npm run typecheck   # TypeScript 检查
npm run build       # Vite 生产构建
npm test            # 核心单元测试（模型退化 / 长期记忆 / MCP 协议 / 双通道更新）
npm run gen:icons   # 重新生成全密度可爱橙子 PNG 启动图标
npm run apk:debug   # 同步资源、写入 latest.json 并打包 dist-apk/Zest-debug.apk
```
