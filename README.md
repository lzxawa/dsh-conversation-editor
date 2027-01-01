# dsh-conversation-editor

DeepSeek Harness 插件「对话编辑」：**就地编辑消息与思考内容**，并把对话**回退到任意更早的用户消息**——同窗口内完成，不新建分支、不残留副本，目标消息自动填回输入框。

Edit messages and reasoning in place, and rewind a conversation to an earlier user message in the same window — with composer text and image refill and a configurable rewind engine.

![就地编辑消息与同窗口回退对话](docs/preview.svg)

## 功能

- **就地编辑**：修改用户消息，或修改助手回复及其思考内容（支持多条思考块）。只替换被编辑的那一条，模型视角与界面同步更新，其他消息不受任何影响。
- **回退对话**：把对话回退到任意更早的用户消息；目标消息及其后的全部内容同时从模型上下文与界面中撤回（不新建分支、不残留副本）。目标原文（文字与图片）自动填回输入框，可直接重发。
- **回退引擎可配置**：在插件页的设置卡片选择回退按钮由谁提供：`auto` / `builtin` / `dsh-rewind`（见下文「回退引擎设置」）。
- **与同类插件共存**：可与 `dsh-rewind-plugin`、`dsh-message-amend` 同装。

> **v1 未启用**：工作区文件还原（「回退对话和文件」选项置灰，提示「文件还原暂不可用（尚未记录检查点）」）。file 类附件不回填，图片会回填。

## 截图

真实使用示例（在 DSH 对话里就地编辑「测试」的思考与回复，然后继续对话）：

![就地编辑回复：把「测试」的回复改成正式语气](assets/screenshots/01-edit-reply.png)

*编辑回复：把「测试」的回复改成正式语气*

![编辑思考与回复：把回复改成「喵」语气](assets/screenshots/02-edit-tone.png)

*调整语气：同时修改思考与回复内容*

![编辑后继续对话：模型沿用编辑后的内容](assets/screenshots/03-continue-after-edit.png)

*编辑后继续对话：模型沿用编辑后的内容*

> 截图由仓库根目录的 `screenshots.json` 声明，供插件市场详情页展示。

## 安装

需要 DSH `0.4.0-rc.1` 及以上（`engines.dsh: >=0.4.0-rc.1 <0.5.0-0`）。

**命令行（npm 源）**：

```sh
dsh plugin --profile <name> add dsh-conversation-editor
```

**图形界面**：**插件**页 → **添加插件** → 填入 `dsh-conversation-editor` → 安装。

**GitHub 源码安装**（不经过 npm 的备用方式）：

```sh
dsh plugin --profile <name> add github:lzxawa/dsh-conversation-editor
```

**纯 npm**：`npm install dsh-conversation-editor`。

## 使用

### 编辑

1. 每条**用户消息**的操作行有 **编辑** 与 **回退** 按钮；每条**回复**尾部的操作行有 **编辑** 按钮（可同时修改「思考内容」与「回复内容」）。
2. 点 **编辑** → 修改 → **保存**（提示「已编辑」）。只修改这一条，其他消息不受影响；模型视角与界面同步更新。

编辑需在回合空闲时进行；若回复仍在进行，会提示「请先停止当前回复」。

### 回退

1. 在某条**用户消息**的操作行点 **回退** → 弹出「回退对话」浮层。
2. 选择 **仅回退对话** → 点 **回退** 确认。
3. 该消息及其后的所有内容从上下文与界面撤回；目标原文（文字与图片）自动填回输入框，可修改后重新发送。
4. 「回退对话和文件」在 v1 置灰（文件还原未启用）。

说明：

- 回退目标必须是**模型仍可见的人类用户消息**；已被压缩或撤回的消息会提示「目标消息不可用（可能已被压缩或撤回）」。
- 正在回复时也可以回退：会先自动停止当前正在运行的回合，再撤回内容。
- 仅普通会话可用（子会话 / 侧聊禁用）。

### 回退引擎设置

**插件**页 → **对话编辑** 的设置卡片 → **回退引擎** → 保存后即时生效：

| 选项 | 含义 |
|---|---|
| `auto`（默认） | 装了 `dsh-rewind-plugin` 时把回退按钮让给它（只保留本插件的编辑按钮），否则使用内置回退引擎 |
| `builtin` | 始终使用本插件的内置回退引擎 |
| `dsh-rewind` | 委托给 dsh-rewind（未安装时回落内置引擎） |

## 兼容性

- **dsh-rewind-plugin**：本插件**不依赖**它，内置回退引擎随包自带。检测到已安装时，默认（`rewindEngine: auto`）把回退按钮让位给它，本插件专注编辑；未安装时回退功能由内置引擎承担。两者都会包装聊天视图构造器，链式共存，各自的事件标记互不干扰。可在「回退引擎」设置中切换为 `builtin`（始终用内置引擎）或 `dsh-rewind`（委托）。
- **dsh-message-amend**：可同装，但同一消息行会出现两套编辑入口（它注入「修改输入 / 编辑回复」文字按钮）。建议只使用本插件的编辑功能：本插件的编辑**即时生效**，且不修改隐藏的原始行。两者对会话日志文件的改写采用同一写租约尽力串行化。

## 原理与边界

- 会话日志 append-only，从不删改：编辑与回退都是向日志追加**规范的表面替换事件**（与官方 `/compact` 同机制），原始记录始终保留在日志中（轨迹面板 / 会话导出可见）。
- 回退标记是一条 **content 为空的 user/message**（surface replace）：不再写入 `(empty message)` 占位文本，因此不会作为空用户消息进入模型上下文（多次回退也不会累积）。旧版本写下的 `(empty message)` 标记仍留在旧日志里，界面照旧隐藏。
- 回退边界必须是**模型仍可见的人类用户消息**（`source.kind === 'user'`）。
- 编辑回复时，会按「思考内容 + 回复内容」重建该回复的 reasoning / text 块（其他块保留）。
- 文件还原（规划中，v1 未启用）：未来将基于插件开启期间记录的检查点，只追踪 DSH 文件工具触碰过的文件，仅改写真实不一致的文件。

## 仓库结构

| 路径 | 说明 |
|---|---|
| `index.js` | Host 侧：Config、API 路由（`/api/dsh-conversation-editor/v1/*`）、回退与编辑引擎 |
| `client.js` | Client 侧：会话视图包装（遮蔽被撤回的行、渲染编辑/回退按钮）、编辑浮层、回退浮层、设置卡片 |
| `cordis.patch.yml` | Bundle 入口 |
| `locale/*.json` | 插件标题、描述、详情页路径（`meta.detail`） |
| `docs/DETAIL*.md` | 插件详情页内容（单行预览图，按 DSH 规范） |
| `docs/preview.svg` | 功能预览插图 |
| `icon.svg` | 插件图标 |
| `screenshots.json` | 插件市场详情页的使用截图清单 |
| `assets/screenshots/` | 使用示例截图（见「截图」） |

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 许可

[MIT](LICENSE)
