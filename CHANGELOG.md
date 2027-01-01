# Changelog

## 0.1.4 — 2027-01-02

README 优化（无代码改动）。

- 移除 README 中全部装饰性 emoji（✏️ ⏪ ⚙️ 🧩），功能与按钮名称统一改用文字和加粗表示。
- 结构精简：安装的 DSH 版本要求提前；原「与 dsh-rewind-plugin 的关系」与「与其他编辑类插件的共存」合并为「兼容性」一节，去掉与「回退引擎设置」重复的说明；截图为每张图补充图注；仓库结构表补充 `screenshots.json` 与 `assets/screenshots/`。

## 0.1.3 — 2027-01-01

图标与图片重做 + 使用示例截图。

- 重做插件图标 `icon.svg`：按 DSH 图标规范改为 36×36、无底板的「对话气泡 + 铅笔」蓝渐变图形（旧版是带底板的 64×64 白描图标）；`package.json` 增加 `icon` 字段。
- 重做 `docs/preview.svg` 功能插图（640×300）：对话流 + 虚线编辑框 + 铅笔 + 回退弧箭头。
- 新增 `screenshots.json` 与 `assets/screenshots/` 三张真实使用截图（编辑回复、调整思考+回复语气、编辑后继续对话），供插件市场详情页展示；README 增加「截图」一节。

## 0.1.2 — 2026-12-31

修复：回退标记不再向模型上下文注入 `(empty message)` 用户消息。

- 内置回退引擎的 rewind marker 改用真正的空 content（`content: []`），不再写 `"(empty message)"` 占位文本；DSH 0.4 允许空 content 的 user/message，provider 序列化时会丢弃空 user 消息 → 标记不再作为 user 消息进入模型上下文（对齐 dsh-rewind #140 / #141 的修复）。
- 旧日志里的 `(empty message)` 标记保持原样（append-only，界面隐藏逻辑照旧）；只影响新的回退。
- README 补充说明 marker 为「空 content 的 user/message」。
- 支持范围随 DSH 0.4 线更新：`engines.dsh` 从 `^0.3.0-rc.4` 调整为 `>=0.4.0-rc.1 <0.5.0-0`，`peerDependencies` 的 `@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-session` 同步改为 0.4 线（空 content 标记依赖 0.4 的行为）。

## 0.1.1 — 2026-12-25

文档与元数据更新（无代码改动）。

- 重写 README：安装方式（npm / 图形界面 / GitHub 源码 / 纯 npm）、使用说明、回退引擎设置、兼容性、原理与边界、仓库结构。
- 更新 `locale` 中英文描述：补充「编辑」「回退」按钮位置与「回退引擎」设置入口，明确编辑需回合空闲、回退自动停止回合、文件还原 v1 未启用。
- 新增 CHANGELOG；`package.json` 描述与关键词补充 `dsh-plugin`。

## 0.1.0 — 2026-12-20

首个公开版本。

### 新增

- **就地编辑**：编辑用户消息、助手回复与思考内容（支持多条思考块）；只替换被编辑的那一条，模型视角与界面同步更新。
- **同窗口回退**：回退到任意更早的用户消息，目标及其后内容从上下文与界面撤回；目标文字与图片回填输入框。
- **内置回退引擎**，以及插件页设置卡片的「回退引擎」选项：`auto` / `builtin` / `dsh-rewind`。
- 与 `dsh-rewind-plugin`、`dsh-message-amend` 同装共存。
- 会话日志 append-only：编辑与回退均以规范的表面替换事件追加，原始记录保留在日志中。
- 插件详情页：`docs/DETAIL*.md` 单行预览图 + `locale` 中英文描述；安装支持 npm、GitHub 源码与图形界面。

### 已知限制

- 文件还原（「回退对话和文件」）在 v1 未启用；file 类附件不回填（图片会回填）。
- 仅普通会话可用；回退边界必须是模型仍可见的人类用户消息。
- 编辑需回合空闲；回退会自动停止正在运行的回合。
