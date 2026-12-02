# Agent 运行服务

| 文件                       | 内容                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [runtime.ts](runtime.ts)   | `generateAgentTurn` 用 AI SDK Core 的 `streamText` 执行工具循环。`AgentRuntime` 管理请求、运行事件、重试、取消和整轮提交。 |
| [prompt.ts](prompt.ts)     | 息序的角色、任务、行为指令与示例。                                                                                         |
| [config.ts](config.ts)     | `AgentConfig` 管理模型地址、模型名和凭据，公开视图只传出 Key 是否可用。                                                    |
| [turn.ts](turn.ts)         | 定义模型动作及整轮结果的 schema，通过 `applyAgentTurn` 把动作应用成业务状态。                                              |
| [context.ts](context.ts)   | 组装本轮上下文、查询近期候选、按游标读取同会话历史。界面预览共用 `buildContext`。                                          |
| [capacity.ts](capacity.ts) | 根据分钟估时计算总量、缺口、单项容量和条件性分配，预留 15 分钟缓冲。                                                       |

本模块复用[领域模型与命令](../domain/README.md)。运行层接收工作区读写接口，由[桌面宿主](../desktop/README.md)接入 SQLite 和 IPC。配置从宿主接收凭据加密能力。

`prompt.ts` 按身份、任务、指导思想、每轮执行、要求和示例组织，将《反倦怠能量站》的能量感思路用于规划、启动、受阻与收尾。示例覆盖闲聊转建任务、整卡确认与明确缩小授权范围、子任务收尾、容量冲突，以及不同阻力下的能量分析。结构依据见 [Agent 提示词调研](../../docs/Agent提示词调研.md)。

## 调用与数据流

界面通过有限 IPC 调用 `sendAgent({runId, sessionId, text, focusedId})`，订阅 `onAgentEvent` 的文本增量和状态，使用 `cancelAgent(runId)` 中止。模型设置通过 `agentConfig` 获取地址、模型和 Key 是否可用，通过 `configureAgent` 保存。`agentConfig` 同时提供桌面调试入口是否启用。

用户消息先独立保存。服务读取最新任务、能量、背景、当前会话记忆与待接受方案，用真实 user/assistant 轮次传递近期对话。模型通过 `readTask` 查询任务、`readConversation` 向前翻阅同会话历史、`calculateCapacity` 核算时间。

「一键优化」通过 `sendAgent` 的 `source: "optimizeToday"` 标记请求。上下文同时包含当天安排 `today` 与预计今天完成的未安排任务 `dueToday`。本轮默认的未完成任务详情与安排回执聚焦今天，近期候选按需查询。用户消息保留已有草稿，`prepareTurn` 拒绝直接执行业务动作，并通过工具回执交给模型修正。部分推进通过 `split.children[].todayScope` 提议新子任务的当天安排，接受后可独立完成。开发版可在模型服务的传输入口捕获实际 JSON 请求体，包含系统指令、工作区上下文、消息、工具定义及后续步骤的回执。

每轮构建上下文时读取操作系统本地时间，将 `YYYY-MM-DD HH:mm` 写入 `context.time` 和系统指令。Agent 直接使用本轮时间回答当前日期和钟点，安排使用工作区日期及 `calendar` 锚点。离线 SDK 测试核对决策和终答都收到同一时间，B10 校验真实模型的回复。

上下文的 `today` 与 `skippedToday` 列出现存任务当天的安排与跳过记录。`repeatProgress` 提供应做日期、操作资格、逾期、完成次数与停止状态。`readTask` 可查应做日期与勾选日期。任务查询和执行回执按现存任务过滤，历史对话仍可查阅。

每轮由模型调用 `prepareTurn({intent,actions,memory?})` 明确语义决定。纯交流选择 conversation 与空 actions，实际操作或正式方案选择 changes 与具体动作，每项 mode 单独表达是否已授权。程序在内存预演并返回回执，SDK 下一步关闭工具并生成自然语言终答。每次生成共用一套最多六步的工具循环。运行层对可重试的服务或网络故障最多退避重试三次，共享两分钟总时限；取消立即终止等待，业务校验和鉴权失败不会自动重试。

SiliconFlow 使用已验证的 `enable_thinking:false` 工具调用配置。服务默认推理模式的兼容性见 [Agent 验证记录](../../docs/Agent验证记录.md)。参数说明见 [SiliconFlow 官方文档](https://docs.siliconflow.cn/docs/api/chat-completions-post)。

提交前比较任务、安排、跳过记录、重复排期状态、完成历史、方案、能量、偏好和会话工作记忆的快照，并核对预演所用的本地日期。`WorkspaceDatabase.commitAgentTurn` 在一次事务中保存动作、方案、记忆和助手回复。成功回复使用运行标识生成持久化 ID，使重启后的同一请求能识别为已提交。

成功预演后的回复步骤支持流式预览，决策前和混合工具步骤中的文字留在模型循环中。提交前遇到取消、超时或生成失败时，保留已保存的用户消息。

## 工具与业务边界

| 模型工具            | 职责                                                   |
| ------------------- | ------------------------------------------------------ |
| `readTask`          | 按 ID 查看任务、子任务、普通安排和重复完成记录         |
| `readUpcomingTasks` | 按需读取从明天起一至七天内的提前推进候选               |
| `readConversation`  | 按游标读取当前会话更早的原话                           |
| `calculateCapacity` | 计算可用时间、任务估时和缓冲的容量关系                 |
| `prepareTurn`       | 提交 intent、actions 及可选 memory，预演后返回业务回执 |

`prepareTurn.actions` 用 `adjustTask` 一次提交普通任务的字段与日程目标，包含 `taskId`、`mode`、`patch` 和 `arrangements`。只写要改的值。`arrangements` 用 `{ fromDate, target: { date, scope } }` 修改已有安排，可省略未变的日期或范围。取消填 `target: null`。新增时省略 `fromDate`，`target.date` 必填，未提供范围时使用任务名称。移期目标有安排时退回冲突。

`createTask` 建立独立任务，`split` 为指定任务追加可独立完成的子任务。一次性任务用 `setTaskDone` 完成或撤销，回执用 `progressStage` 表示档位。

`updateArrangement` 将已有安排改派给另一任务，`resolve` 接受或拒绝整张调整卡。需要将新子任务安排到当天时填 `split.children[].todayScope`。

`readUpcomingTasks({days})` 从本轮工作区日期的次日开始，默认查七天，返回 `from/through/tasks`。查询复用今日入队资格，并排除预计今天完成的任务。按预计起止日期或窗口内未完成的普通安排命中，返回任务属性和窗口内待推进安排的日期与范围。对当天安排和预计今天完成的未安排任务之外的已有任务提出新增今日安排时，整项安排和拆分后将子任务安排到今天都须选用本轮查询的候选。接受普通安排时使用卡片记录的目标日期，新增整项安排会校验该日期的入队资格。新增安排默认保留原安排与预计日期。移期要求原日期存在有效安排，且原日期与目标日期不同。

重复任务的字段与可用动作见 [重复任务动作](#重复任务动作)。

`turn.ts` 定义这些动作。模型根据对话判断授权范围，应用校验结构、对象、版本和业务一致性。一条 `adjustTask` 计算一份差异，已授权时整份应用，待确认时带一句理由生成一张卡，差异以本轮已授权动作执行后的状态为基准。目标值已满足时，回执列出无需修改的任务。会话上下文在 `pendingProposals` 中提供已有卡，模型用 `resolve` 的 `proposalId` 与 `cardIds` 引用。

创建和修改的 patch 及会话 taskDraft 使用 `title/status/startDate/expectedDate/description/parentId`，预计日期由顶层一次性任务维护。工具回执与草稿展示同步返回预计日期和说明。`split.children` 支持名称、说明和状态，父任务由 split.taskId 确定。`createTask.ref` 可供同批动作的 taskId 和 patch.parentId 引用。模型工具拒绝未知字段，供同一循环修正。上下文和 `readTask` 提供用户标注的 `importance`，供规划时参考。标注由任务编辑器写入。

信息收集由通用提示词指导。优先提炼已有对话，自主概括标题和说明，按明确反馈判断状态。关键未知信息有价值时简短询问，用户跳过或信息足够时及时创建。预计起止日期独立于每日安排，明确安排通过 adjustTask 执行。硬截止、具体钟点、背景与停点按需写入说明，`adjustTask.patch.description` 应合并仍有效的内容后提交完整文本。任务优先级可在分析时判断。

模型偶尔在关闭工具后把补充动作写为 DSML 正文。运行层识别该协议损坏并让整轮失败，事务不会保存该轮业务动作。该检查只校验回复格式，完整性与事实质量继续通过真实场景评审。预演回执以任务名称表达新建归属，避免将预演 ID 记成最终提交后的真实 ID。

拆分、改派、重复轮次和规则变更可用 `type: "proposal"` 组成一张卡，组内 `actions` 共用一句非空理由。与它们联动的字段和日程目标也用 `adjustTask`，组内省略 `mode` 和 `reason`。工具一次接收整组，每组独立预演成一张卡。归属同一任务的多组建议会被退回。单独改派归承接任务，配套修改与其余操作须归属同一个任务。移期直接引用原安排与目标日期。最终事务复用预演的业务应用逻辑。

改派已有安排使用 `updateArrangement`，明确引用原安排与承接任务 `targetTaskId`。工具一次完成源安排移除与目标安排保存，版本或来源失效时整轮回滚，避免把修改范围误成另一条新增安排。

模型整理记忆后，`session.agentMemory` 保存 summary 和待创建 taskDraft。草拟内容处于协商中，模型决定创建后，应用在同名草拟实际落地时清除待创建状态，事务失败会整体回滚。模型已生成的草稿标题缺失于正文时会补充展示，草拟也可以通过已持久化的聊天正文承接。`readConversation` 用消息 ID 游标分页，每页最多四十条，同会话原话可用于核实摘要。记忆的事实质量和语义判断仍通过真实场景评审。

### 重复任务动作

`buildContext` 让 `today` 只包含当天安排。`repeatProgress` 提供总表的轮次状态，一键优化仍以当天待做为范围。`readTask` 可查应做日和勾选日。模型根据 `canComplete` 和 `undo` 判断可执行的轮次，`target` 有值时也可能只是显示下次日期。

| 需要处理的事       | 工具动作                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 创建或修改重复规则 | 顶层任务通过 `createTask` 设置规则，通过 `updateRecurrence` 修改规则并重新判断当天。`adjustTask` 编辑任务内容，轮次和规则通过重复任务动作处理。 |
| 完成及撤销         | `setOccurrenceDone` 的 `date` 填应做日期，补勾也指向原轮次。只要求提前完成未来轮次时用纯对话回复，给出可勾选日期。                              |
| 跳过及撤销跳过     | `skipOccurrence` 与 `restoreOccurrence` 使用当天日期。                                                                                          |
| 停止、恢复或删除   | `stopRecurrence` 与 `resumeRecurrence` 保留完成记录。`deleteRecurringTask` 清除历史，存在子任务时明确传入 `includeChildren`。                   |

手动命令和 Agent 动作共用领域校验。确认时检查预演日期、任务版本、当天安排快照和轮次完成或撤销覆盖的后代范围。撤销父任务完成会重置各层的整体或当轮进度。停止后 `repeatProgress.undo` 为空，领域命令仍可撤销当天保留的完成安排，这个入口差异待统一。 [待确认需求](../../docs/待确认需求.md#停止重复后的完成更正)

对话新增的子任务沿用父任务的重复规则，父任务已完成的当轮直接显示该子任务已完成。Agent 操作仅能对顶层任务创建、更新、停止或恢复重复规则。 [重复任务使用说明](../../docs/重复任务.md#通过对话操作)

## 配置与验证

开发时本地 `.env.agent.local` 可提供 `XIXU_API_KEY`、`XIXU_BASE_URL`、`XIXU_MODEL`。文件由 Git 忽略，正式目录包通过模型设置配置。Key 使用 Electron `safeStorage` 加密后写入 userData 的 `model-config.json`。服务地址更换要求对应 Key，地址使用 HTTPS。SDK 默认错误打印已关闭，界面接收脱敏错误。

`npm test` 验证运行边界与 SDK 工具编排，`npm run test:desktop` 验证对话界面和 IPC。真实模型验证命令见 [测试说明](../../tests/README.md#真实模型验证)。

对话流程见 [交互说明](../../docs/agent-flow.html)，模型表现与覆盖边界见 [Agent 验证记录](../../docs/Agent验证记录.md)。
