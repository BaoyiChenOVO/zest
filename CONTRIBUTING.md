# 贡献指南（Contributing Guide）

感谢你关注并参与 **Zest（星柚）** 的开源建设！

## 开发流程

1. **Fork 本仓库**，并基于 `main` 创建功能分支：
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. **安装依赖**：
   ```bash
   npm install
   ```
3. **开发与自测**：
   - 如涉及前端/服务层逻辑，请运行：
     ```bash
     npm run typecheck && npm test && npm run build
     ```
   - 如涉及 Android 原生代码（`android/app/src/main/java/...`），请在具备 JDK 17 + Android SDK 的环境下验证 `npm run apk:debug` 可正常构建。
   - 如新增或调整核心工具、解析器或协议逻辑，请在 [`scripts/unit-test.mjs`](./scripts/unit-test.mjs) 中补充对应的单元测试。
4. **提交规范**：建议使用清晰的 Conventional Commits 前缀，例如 `feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`。
5. **发起 Pull Request**：简述改动动机、影响范围及验证结果。

## 安全与隐私红线

提交前请务必确认：
- **绝不提交** `.env.local`、真实 API Key、Token、私人服务器域名/IP、`*.keystore` / `*.jks` 或打包产物（`dist/`、`dist-apk/`、`*.apk`）。
- 新增敏感操作（支付、下单、外发消息、系统权限等）必须保留用户确认或硬熔断保护。
- 涉及短信、通知、支付与个人记忆的功能须坚持「本地优先」，避免将敏感原文直接发送至大模型。

## 问题反馈

如遇到 Bug 或有功能建议，欢迎在 [GitHub Issues](https://github.com/BaoyiChenOVO/zest/issues) 提交，附上复现步骤、Android 版本与脱敏日志。

---

*For international contributors: Fork → branch from `main` → run `npm run typecheck && npm test && npm run build` → never commit secrets or `.env.local` → open a PR.*
