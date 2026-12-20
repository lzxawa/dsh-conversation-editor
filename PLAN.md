# DSH 插件「对话编辑」计划与可行性分析（修订版 v4.1）

> 分析基于运行中的安装版本 **DSH 0.3.0-rc.4**（app.asar 源码逐文件核实 + `cordis_inspect` 运行时查询），并**实测研读**了用户已安装的参考插件 `dsh-rewind-plugin@0.29.0`（`C:\Users\34576\.dsh\profiles\desktop\node_modules\dsh-rewind-plugin\`，含其全部 .d.ts 契约、README、样式）。
> 本文件是计划，不包含任何实现代码。研究辅助脚本在 `.plan-research/`。
>
> **v4 变更（按用户要求）**：
> 1. 插件定名「**对话编辑**」（§0）。
> 2. 回退功能的 UI 与机制**参考 dsh-rewind-plugin**：改为同会话「遮蔽 + 替换」（不新建分支、不归档源会话），UI 数值逐一对照该插件（§2.4、§5）。
>
> **v4.1 变更（引擎依赖决策）**：
> 1. **dsh-rewind-plugin 不是前置依赖**：内置回退引擎与内置文件检查点随包自带，插件自洽可用。
> 2. 引擎选择：`rewindEngine: 'auto'（默认，已装 dsh-rewind 时回退让位委托，未装用内置）/ 'builtin' / 'dsh-rewind'`（§2.5）。

---

## 0. 插件名称与标识（定稿）

| 项 | 值 |
|---|---|
| 包名（package name / 插件 id） | `dsh-conversation-editor` |
| 显示名（中文） | 对话编辑 |
| 显示名（英文） | Conversation Editor |
| 一句话描述 | 就地编辑消息与思考内容；一键回退对话并可还原工作区文件 |
| 图标概念 | 铅笔 + 回拨时钟箭头（双元素表达"编辑/回退"，原创矢量 SVG，DSH 插件图标规格） |
| 详情页 | 功能三点 + 限制说明（仅普通会话；文件还原依赖检查点；原文保留在日志） |

> **文件夹说明**：定名后请用户按约定重命名工作目录并重建工作区。bundle 代码以 `dsh-conversation-editor` 包名承载，目录名不影响按目录安装。
> 命名不与官方 `@deepseek-ai/dsh-*` 及已装 `dsh-rewind-plugin` 冲突。

---

## 1. 结论速览

| 需求 | 可行性 | 实现机制 |
|---|---|---|
| 回退对话（同窗口、不新建分支、不残留副本、目标消息填回输入框） | ✅ 完全可行（参考插件同款机制，已在同版本 DSH 上验证） | 追加一条「回退标记」（表面替换原语）遮蔽目标及其后全部内容；客户端视图包装隐藏对应节点 |
| 删除对话记录 | ✅ 可行（= 回退） | 消息行「⏪ 回退」/ 回合级「删除本回合」；不做「只删中间、保留后缀」（用户已确认） |
| 编辑用户消息（原地，不影响其他任何记录） | ✅ 可行 | 单节点 `surfaceOp:'replace'`；客户端视图包装隐藏原节点、原位渲染新内容 |
| 编辑回复 / 思考内容（原地，不影响其他任何记录） | 🟡 基本可行 | 模型层单节点 replace；UI 层视图包装隐藏原 assistant 节点并原位渲染新版本（回合过程派生需实测，见 §9） |
| 物理删除/截断日志 | ❌ 不可行 | 日志为 append-only 事件溯源（参考插件同结论） |
| 一并还原工作区文件 | ✅ 可行（参考插件同款检查点语义） | 消息边界检查点 + 首次触碰捕获 + 版本复用；还原只动真实不一致的文件 |
| 兼容后续 DSH 更新 | 🟢 可控 | 公开缝优先 + 私有缝形状校验/卸载恢复（同参考插件防御策略）+ `engines.dsh` 锁定（§8） |

---

## 2. 关键架构事实（含参考插件实测验证）

### 2.1 会话日志：append-only 事件溯源
- `SessionData` 只有 `append()`；持久化层明确 append-only；插件不得新增事件类型（live append 无法标记 `ignorable`）。
- 参考插件结论一致：「会话日志仅追加回退标记，从不删改」——一切编辑/删除都以**追加事件 + 表面语义**表达。

### 2.2 模型层替换原语（编辑与回退的共同基础）
`Session.append(type, data, { surfaceOp: { op:'replace', startSeq, endSeq }, sourceEventSeqs })`（`surface.ts`，明言开放给任何 producer）：
- `startSeq === endSeq` 单节点替换（**编辑**）；`[target..surfaceEnd]` 整段替换（**回退**）。只动目标区间，其他表面节点不变。
- **消息 source 由生产者声明**：`declare module '@deepseek-ai/dsh-llm' { interface MessageSourceMap { ... } }`（参考插件声明 `'dsh-rewind'`；我们声明 `'dsh-conversation-editor'`）。
- **标记内容必须非空**：参考插件实测（其 Issue #21）——严格的 OpenAI 兼容网关拒绝空 user 消息（HTTP 400）。**v4.4 修正**：我们的回退标记改用**空内容的 `developer/message`**（derive 为 null，模型转录零痕迹），比参考插件的非空 user 标记（会以"(empty message)"进入模型上下文）更干净。
- 编辑用户消息：新 `user/message`（新文本 + source `{kind:'dsh-conversation-editor', op:'edit', editedSeq, editedTime, editedMessageId}`；**保留原消息 id** 以支持再编辑/再回退）。
- **⚠️ 框架约束（实测发现，v4.2 修正，v4.3 定稿）**：`assistant/message` **结构上不能**作为表面替换事件——surface fold 强制 `sourceEventSeqs` 覆盖被遮蔽节点，而 assistant 类型禁止携带 `sourceEventSeqs`（两者互斥，离线复现确认）。因此**编辑回复/思考**采用双模式：
  - **改写模式（默认，保持 assistant 角色）**：受保护地改写已提交事件（磁盘多帧 zstd 工件 + 内存日志 + 派生缓存版本号 bump + 探针回验 + 失败回滚），参考 dsh-message-amend 的防御式实现，并先 flush 保证工件完整；
  - **追加模式（自动回退，任何存储后端可用）**：改写不可用（如 SQLite 后端/格式不支持）时，以 `developer/message` 替换事件承载修正消息（模型角色降为 developer，后续与无关消息不受影响）。
  - 两种模式的编辑原文/新思考均写入 source 元数据供 UI 原位渲染；改写模式刷新页面后由重写后的日志原生渲染。

### 2.3 UI 转录层：遮蔽与接管（参考插件已验证的完整链路）
- 客户端 journal 传原始事件流；Chat 只渲染 append-origin 事件；replacement 事件默认不可见。
- **Chat 节点原生支持 `visibility:'hidden'`**：隐藏节点留在节点库（composer 仍可读其文本/图片），但退出 `order`/`locations`/回合导航/分组（`chat-snapshot-builder.ts` 已核实）。
- **参考插件做法（照搬）**：
  1. 注册「标记节点」Definition（`uiConversation.events.register`）：匹配本插件标记事件（replacement 面 + 生产者 source），发布**隐藏节点**（`kind:'context'`、`location:{kind:'session'}`、`visibility:'hidden'`），data 携带回退切点 `{target, marker}`。
  2. **包装已注册的 `chat` 视图构造器**：把 `[target..marker]` 区间节点标记为 `visibility:'hidden'` 后再交给原构造器；正向转发全部方法、保持原节点对象引用、增量 `apply` 路径不变（`visibility.d.ts` 全文已读）。
  3. 该缝是**私有缝**（`uiConversation.views` 是一方注册表、`definition.create()` 非扩展点）——参考插件的防御：**形状校验 + 卸载时恢复原构造器 + 幂等（HMR）+ 任何形状不匹配时原样透传（最坏结果只是少一个功能，绝不损坏宿主行）**。我们采用同样的防御策略。
- **编辑的 UI 呈现**（我们的增量，基于同一包装器）：编辑操作执行后，包装器把**原消息节点**标记 hidden，并把**编辑替换节点**重锚定到原位置（复制原节点的 `anchorSeq`/`location`）——原位渲染编辑后内容，其他节点不动。回复/思考编辑还需处理回合过程派生（参考插件包装器已有 `deriveTurnProcess` 同类逻辑，M2 实测）。

### 2.4 回退机制（参考 dsh-rewind 定稿语义，替代原 fork 方案）
- **一条追加**：`user/message` 标记（replace surfaceOp 覆盖 `[target..surfaceEnd]`、source `{kind:'dsh-conversation-editor', op:'rewind'}`、非空固定内容、`sourceEventSeqs` 含全部被遮蔽节点）。模型上下文回退到目标之前；客户端视图包装隐藏区间。
- **不新建会话、不 fork、不归档**：同一份日志，无副本无分支——比 fork 方案更贴合"不新建分支、不残留副本"。
- **回退边界只允许人类用户消息**（`source.kind==='user'`），且必须在当前表面上（被压缩遮蔽的消息不可选）；候选列表 = 表面上的人类用户消息，最新在前，预览 80 字符，上限 100（与检查点保留窗口一致）。
- **执行时序**（照搬参考引擎）：preview（只读、可重复，返回 `headSeq`+撤回文本+文件影响）→ commit 校验目标 → 会话级 inflight 排他 → 对比 head（`head-changed`）→ **先取消并等待 agent 空闲**（`agent.whenIdle()`，覆盖取消期间工具追加的表面事件）→ 规划表面 → 追加标记 →（可选）文件效果。错误码：`target-missing / head-changed / turn-running / commit-in-flight / internal` + `no-user-messages / not-a-user-message / not-on-surface`。
- 回退后：目标消息文本 + 图片回填输入框（facade `setDraft` 优先，DOM 兜底，参考插件已验证）。
- 原生 fork（`origin:'rewind'`）机制仍存在但不采用——用户要求参考 dsh-rewind 的同会话做法。

### 2.5 共存与回退引擎选择（**无前置依赖**，v4.1 定稿）
- **本插件不依赖 dsh-rewind-plugin**：内置回退引擎 + 内置轻量文件检查点随包自带，未装 dsh-rewind 时功能完整可用。
- 检测到 `ctx.dshRewind`（dsh-rewind 已装）时，配置 `rewindEngine` 决定回退行为：
  - `auto`（**默认**）：回退按钮**让位**给 dsh-rewind（隐藏我们的 ↶/⏪ 按钮，避免重复 UI，复用其更稳的文件还原与快照）；我们保留 ✏️ 编辑；「删除本回合」改为打开其面板定位到回合首条消息。dsh-rewind 卸载或其 API 变化 → 自动回落内置引擎。
  - `builtin`：始终用内置引擎（两个插件并存时各自显示按钮，用户自行取舍）。
  - `dsh-rewind`：显式委托（未装则回落内置）。
- 两个插件都包装 `chat` 视图构造器时天然链式兼容（各自形状校验 + 正向转发 + 卸载恢复，参考插件已如此设计）。

### 2.6 输入框回填、操作按钮槽位
- `ctx.conversation.input.for(actx).setDraft(text)`（首选）+ 结构性 `ComposerDraftWriter` 面（不 import conversation UI 包）+ DOM 兜底 `[data-composer-input]`（限 `data-conversation-session` 作用域）。
- 官方槽位：`conversation.chat.user-actions`（`{messageId}`，参考插件在此挂 ↶）、`conversation.chat.assistant-actions`（`{messageId}`）、`conversation.chat.turnTail`（`{turn,seq}`）。steering 插话行的操作座是私有缝（参考插件 mount.tsx 的同款接管方案，形状校验 + 恢复），v2 再启用。

### 2.7 插件 Remote 与引擎契约
- 参考插件用 HTTP 路由（`/api/dsh-rewind/v1/{preview,commit,candidates}`，webServer 注册）；我们沿用其**契约形状**（preview→commit、稳定错误码、head 绑定），传输层用 `TypertRemoteService` + `@Remote`（已核实 `dsh-action-cards` 同款模式），少一层 HTTP 面。

### 2.8 文件检查点（参考插件语义，JS 实现）
- **首次触碰捕获**：监听文件编辑工具（fs write/edit、str-replace、apply_patch）→ 首次触碰的文件备份其改动前内容；**消息边界检查点**：每个开启新回合的提示被接收前，对已跟踪文件做一次检查点（版本复用：未变化文件不复制，沿用上一版本引用）。
- **还原**：以备份为唯一标准，对照磁盘只动真实不一致的文件；逐字节存储；路径沙箱化不越备份根；符号/硬链接跳过；单文件失败不中断整轮；检查点原子落盘（临时文件 + rename）；崩溃后重跑收敛。
- 存储：`<dsh home>/conversation-editor-snapshots/`（与参考插件的 `rewind-snapshots/` 同层，互不干扰）；每会话保留 100 个检查点；配置项：快照备份开关（默认开）、自动清理（默认关）。
- 委托模式下全部由 dsh-rewind 承担，我们不重复实现。

---

## 3. 产品语义（定稿）

### 3.1 回退（需求 2 主体；删除走同一条路）
- 用户消息行「⏪ 回退」→ 浮层选模式：「仅回退对话」/「回退对话和文件」（后者先展示文件影响清单再确认）→ 目标及其后内容从模型与界面同时消失（日志保留可审计）→ 目标原文（含图片）回填输入框。
- 回合尾部「⏪ 删除本回合」→ 同上，定位到该回合首条人类消息。
- **不做**：删除中间一条、保留其后内容（用户已确认）。
- 键盘：候选/浮层 ↑↓ 移动、Enter 确认、Esc 取消（参考插件行为）。

### 3.2 编辑（原地，不触碰其他记录）
- 用户消息行「✏️ 编辑」→ 就地编辑框（预填原文）→ 确认后仅该条被替换：模型视角、界面显示同步更新，后续与无关消息逐字节不变。
- 回复尾部「✏️ 编辑回复与思考」→ 正文 + 思考区编辑 → 同上。UI 呈现两方案 M2 实测（§2.3）：优先原位替换；回合过程派生受损超限则降级为「已编辑」标记卡（原文保留+新版本可展开）。
- 编辑事件即日志记录（source 携带被编辑 seq/time/messageId），可支撑「编辑历史 / 撤销编辑」（v2 可选）。

### 3.3 边界与限制（如实告知）
- 仅普通会话（子会话/侧聊禁用，与参考插件一致）；操作时需 agent 空闲（回退会自动取消并等待当前回合停止）。
- 回填仅文本 + 图片（file 类附件不回填，提示说明）。
- 原文始终保留在原始日志（轨迹面板/会话导出可见；禁用插件后遮蔽内容重新显示——与参考插件行为一致）。
- 文件还原依赖检查点（插件安装后开始记录；委托模式依赖 dsh-rewind 的记录）。

---

## 4. 架构设计

```
┌─ Host（插件 host 模块）────────────────────────────────────────────┐
│  ConversationEditorService extends TypertRemoteService('conversationEditor')│
│   @Remote previewRewind(sessionId, target) → { headSeq, withdraw, files } │
│   @Remote commitRewind(sessionId, target, headSeq, mode) → CommitValue    │
│   @Remote previewEdit(sessionId, messageId|seq) → { seq, text, kind }     │
│   @Remote commitEdit(sessionId, seq, newContent|newBlocks) → { seq }      │
│   @Remote candidates(sessionId) → RewindCandidate[]                       │
│   ├─ 回退引擎（照搬参考：候选/规划/排他/head 绑定/取消等待/单标记追加）    │
│   ├─ 编辑引擎（单节点 replace + 编辑元数据 source）                       │
│   ├─ 文件检查点器（首次触碰 + 消息边界检查点 + 版本复用，JS 存储）          │
│   └─ 文件还原器（diff 驱动、跳过不安全路径、失败隔离、可撤销）             │
└────────────────────────────────────────────────────────────────────┘
        ▲ Typert Remote「remote.conversationEditor」
┌─ Client（插件 client 模块）────────────────────────────────────────┐
│  apply(ctx)                                                        │
│   ├─ 按钮：user-actions（✏️ 编辑 / ⏪ 回退）、assistant-actions（✏️ 编辑│
│   │         回复与思考）、turnTail（⏪ 删除本回合）                    │
│   ├─ 回退浮层（纯 DOM，参考插件：模式选择 + 影响清单 + 键盘支持）      │
│   ├─ 编辑对话框（纯 DOM，Escape/焦点圈定）                          │
│   ├─ 标记/编辑节点 Definition（uiConversation.events.register）      │
│   ├─ 视图构造器包装（隐藏回退区间 / 原位替换编辑节点，形状校验+恢复）   │
│   ├─ 回填：facade setDraft 优先 → DOM 兜底 → 图片恢复                 │
│   ├─ 共存：检测 ctx.dshRewind → 自动委托回退按钮（防重复 UI）         │
│   └─ 反馈：toast / notify()；busy 禁用                             │
└────────────────────────────────────────────────────────────────────┘
```

---

## 5. 回退 UI 参考 dsh-rewind 的具体规范（照搬其数值）

- **行内按钮**：与官方复制/分支按钮同规格——`28px` 方（加 `--dsh-content-font-delta`）、内边距 `6px`、图标 `15px`、圆角 `var(--dsw-radius-sm, 8px)`、静止色 `var(--dsw-alias-label-tertiary)`、hover `var(--dsw-alias-interactive-bg-hover)` + `var(--dsw-alias-label-secondary)`；`aria-label` + Tooltip（参考插件 `.dsh-rewind-action` 的逐值样式）。
- **模式浮层**：`position:fixed; z-index:1100`；宽 `min(300px, 100vw-24px)`；`padding:16px`；圆角 `var(--dsw-radius-lg)`；背景 `var(--dsw-specific-menu, var(--dsw-alias-bg-layer-3))`；阴影 `var(--dsw-elevation-prominent)`；字 `12px/18px`；两档选项「仅回退对话 / 回退对话和文件」+ 影响清单步骤 + ghost/primary 按钮；↑↓/Enter/Esc 键盘；关闭后焦点还回输入框。
- **确认与反馈**：回退必确认（文件模式先看影响清单）；失败 toast 显示稳定错误码的本地化文案；操作中禁用。
- 我们所有样式类加 `dshce-*` 前缀（避免与 `dsh-rewind-*` 冲突）。

## 6. 工作区文件还原（无前置依赖）
- **内置实现（随包自带，默认能力）**：§2.8 的检查点语义（JS 存储于 `<dsh home>/conversation-editor-snapshots/`）：首次触碰捕获 + 消息边界检查点 + 版本复用；还原仅动真实不一致的文件、失败隔离、原子写、还原前备份可撤销；仅跟踪 DSH 文件工具触碰的文件（bash 外部改动在下一检查点重读捕获，与参考一致）。
- **内置版的质量边界（如实标注）**：面向中小文本文件与 DSH 文件工具触碰范围；单文件与总量设上限（超出者列为跳过并提示）；大文件/重度仓库场景建议用 git 或 dsh-rewind（其 Rust 原生存储）。
- **增强路径**：`rewindEngine: 'auto'` 且 dsh-rewind 已装时，回退文件还原完全由其承担（无新代码）。

---

## 7. 里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| M0 | Bundle 骨架：`dsh-conversation-editor`、host+client、`cordis.patch.yml`、`engines.dsh: ^0.3.0-rc.4`、图标/详情、安装启用 | 插件页可见「对话编辑」；Client 加载无报错 |
| M1 | 内置回退引擎（对话回退：标记+遮蔽+回填）+ 按钮 + 浮层（模式/影响清单；文件模式先禁用提示）+ `rewindEngine` 配置与 dsh-rewind 让位检测 | 回退同窗口完成、无副本、目标回填输入框；与 dsh-rewind 并存无重复按钮 |
| M2 | 原地编辑：用户消息（原位替换，后续逐条核对不变）；回复/思考（方案 A/B 实测二选一）；编辑元数据 | 编辑后模型与 UI 同步；其他消息字节级不变 |
| M3 | 内置文件检查点与还原（轻量 JS 版，含质量边界与跳过提示） | 未装 dsh-rewind 时文件还原+撤销正常；上限外文件明确跳过 |
| M4 | 打磨：中英 locale、无障碍、键盘、冷加载闪烁优化、兼容性守卫、文档 | UI 一致性复查；卸载干净（恢复被包装构造器、清除样式/监听） |

V1 交付 = M0–M4。**内置引擎为主路径**；dsh-rewind 仅作为 `auto` 模式下的增强回退引擎（无前置依赖）。

---

## 8. 兼容性策略（面向后续 DSH 更新）
1. `"engines": { "dsh": "^0.3.0-rc.4" }`（参考插件用 `>=0.3.0-rc.1 <0.4.0-0`；我们按 dsh-version.md 以运行版本为下界）。
2. 公开缝优先（surface replace、uiConversation 注册表、actions 槽、SessionInput、TypertRemoteService）；**私有缝两处**（视图构造器包装、steering 行接管）完全照搬参考插件的防御：形状校验、卸载恢复、幂等 HMR、形状不符原样透传。
3. 不用：新事件类型、appendPluginRecord、DOM 乱写（仅 composer 兜底与自管浮层）、`dsh-client-ui-primitives` 导入、抢占视图座位。
4. 能力探测降级：`uiConversation`/`remote.*`/`ctx.dshRewind` 缺失逐级降级；两个视图包装器链式共存。
5. Config 开关（`rewindEngine`、`enableCheckpoints` 等）；peer 依赖最小化、跨插件包只走服务面。
6. 升级回归清单：回退（委托/内置）× 编辑（用户消息/回复）× 文件还原 各一次。

---

## 9. 主要风险与待验证项

| # | 风险 | 等级 | 缓解 |
|---|---|---|---|
| 1 | 视图构造器包装是私有缝，DSH 升级可能改变其形状 | 中 | 照搬参考插件防御（形状校验+恢复+透传）；它已在此缝上维护 0.29 版本，实证可行 |
| 2 | 编辑回复时隐藏 assistant 节点对回合过程派生/统计的影响 | 中 | 参考包装器 `deriveTurnProcess` 同类逻辑；M2 实测，超限降级方案 B |
| 3 | 编辑替换节点重锚定（anchorSeq/location）的渲染位置正确性 | 中 | 包装器内重写 location/anchor；M2 白盒测试 + 视觉验收 |
| 4 | 与 dsh-rewind 双包装链式共存的稳定性 | 低 | 两者均正向转发；自动委托模式默认不重复功能；卸载恢复各自构造器 |
| 5 | 回退标记的非空内容在各类 provider 下无感 | 低 | 参考插件已实测（Issue #21 教训）；内置引擎沿用其策略 |
| 6 | auto 模式对 dsh-rewind 引擎契约（插件对插件、非官方 API）的耦合 | 低 | 检测与调用结构化解耦；异常/缺失/API 变化即时回落内置引擎，功能不阻断 |
| 7 | 编辑后下一请求的缓存/系列语义 | 低 | 官方为 surface replacement 设计（request/header 'series'）；M2 实测 |
| 8 | 文件检查点（内置模式）的存储开销与边界 | 中 | 版本复用 + 100 检查点上限 + 自动清理配置；路径沙箱化 |
| 9 | 冷加载时遮蔽区间首帧可见（闪烁） | 低 | 参考插件已解决（隐藏节点/包装器在首帧前生效）；对齐其挂载时机 |

---

## 10. 明确不做（v1）
- 删除中间一条、保留其后内容（用户确认不做）；
- 物理删除/截断持久化日志（平台不允许）；
- fork/归档式回退（用户指定参考 dsh-rewind 的同会话遮蔽方案）；
- 对 subagent/side 会话的回退与编辑；
- file 类附件的回填（只回填文本与图片）；
- `/rewind`、`/undo` 斜杠命令与 steering 插话撤回（v2，参考插件已有能力，避免重复）。

---

*研究依据（源码位置摘要）：`dsh-session/src/{types,surface,validation}.ts`、`dsh-compaction-basic/src/region.ts`、`dsh-api-session-controller/src/{commands,list,types}.ts`、`dsh-client-ui-conversation/src/client/conversation/{assembler,event-registry,assembly}.ts`、`dsh-client-ui-conversation/src/client/contract/{conversation,input}.ts`、`dsh-client-ui-chat/src/client/{chat/MessageItem.tsx,chat/TurnTailNodeView.tsx,chat/MessageIconActions.tsx,conversation-nodes/{message,assistant,turn-process,compaction,chat-snapshot-builder}.ts}`、`dsh-action-cards/src/index.ts`、`dsh-workspace-changes/src/{git,types}.ts`；参考插件 `dsh-rewind-plugin@0.29.0`：`README.zh.md`、`cordis.patch.yml`、`package.json`、`lib/types/{engine,rewind,marker}.d.ts`、`lib/types/client/{rewind-flow,claim,hidden,visibility,marker-node,button-face,action,popover,mount,host-api,styles}.d.ts`。*
