import { z } from "zod";
import {
  localDate,
  newTask,
  taskSchema,
  taskPatchSchema,
  recurrenceRuleSchema,
  taskSubtreeIds,
  childTaskSchema,
  agentMemorySchema,
  type State,
  type Proposal,
  type Change,
  type Command,
  type Task,
} from "../domain/model";
import {
  applyCommand,
  checkRecurringTaskPatch,
  pendingOccurrenceDescendants,
} from "../domain/operations";
import {
  effectiveRecurrences,
  findOccurrence,
  synchronizeRecurrence,
} from "../domain/recurrence";

const authorization = {
  mode: z
    .enum(["direct", "proposal"])
    .describe(
      "用户已授权这一项具体变更才用direct，待用户决定的建议用proposal。可用时间等背景条件不代表接受新日程。按用户反馈更新说明可用direct。",
    ),
  proposalGroup: z.number().int().optional(),
};
const existingTask = {
  taskId: z
    .string()
    .describe(
      "已保存任务的真实id，或同批createTask声明的ref。任务标题不是id，待接受拆分中的子任务尚无真实id。",
    ),
  ...authorization,
  reason: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "待接受建议的具体理由。同任务首个proposal动作填写整张卡的理由，其余动作省略。",
    ),
};
const occurrenceTarget = {
  ...existingTask,
  date: z.iso
    .date()
    .describe(
      "要处理的轮次的应做日期，不能晚于 context.date。跳过、撤销跳过和子任务完成只支持 context.date。",
    ),
};
const recurrence = recurrenceRuleSchema.describe(
  "仅顶层任务可设置。daily 为每天，weekly 的 weekdays 使用 0=周日、1=周一至 6=周六，range 的 start/end 是含首尾的 YYYY-MM-DD。",
);
// 未知字段由工具显式报错，供模型在本轮修正。
const agentTaskPatchSchema = taskPatchSchema
  .strict()
  .describe(
    "仅填写要修改的名称、状态、预计开始startDate、预计完成expectedDate、说明description、所属任务parentId。日期为YYYY-MM-DD或空字符串，未知可省略。说明为完整新文本，保留仍有效的目标、事实、硬截止和停点。系统维护id/version/updatedAt。",
  );

const arrangementTargetSchema = z
  .strictObject({
    fromDate: z.iso
      .date()
      .optional()
      .describe("仅修改或取消已有安排时填写原日期。"),
    target: z
      .strictObject({
        date: z.iso.date().optional(),
        scope: z.string().trim().min(1).optional(),
      })
      .nullable()
      .describe(
        "新增时必填日期，省略范围则使用任务名称。修改时省略的字段沿用原值，取消用 null。",
      ),
  })
  .refine(
    ({ fromDate, target }) =>
      fromDate
        ? target === null || Boolean(target.date || target.scope)
        : Boolean(target?.date),
    "取消或修改需要原日期及目标值，新增需要目标日期。",
  );

export const adjustTaskSchema = z
  .strictObject({
    type: z.literal("adjustTask"),
    taskId: existingTask.taskId,
    mode: authorization.mode,
    patch: agentTaskPatchSchema.optional(),
    arrangements: z.array(arrangementTargetSchema).min(1).max(20).optional(),
    reason: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("仅待确认时必填，写一句简短理由。"),
  })
  .refine(
    ({ mode, reason }) =>
      mode === "proposal" ? Boolean(reason) : reason === undefined,
    { path: ["reason"], message: "待确认时填写理由，已明确授权时省略理由。" },
  )
  .refine(
    ({ patch, arrangements }) =>
      Boolean((patch && Object.keys(patch).length) || arrangements),
    "请至少填写一项要调整的任务字段或安排。",
  )
  .describe(
    "普通任务的目标状态，同一任务和授权方式用一项提交字段与所有日程修改。",
  );

type TaskAdjustment = z.infer<typeof adjustTaskSchema>;

// 有限动作协议取代任意 Command 注入。模型不能设置版本、执行状态、能量或主题。
export const agentActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("createTask"),
    ref: z
      .string()
      .optional()
      .describe("本轮新任务的临时引用，后续action.taskId可使用此值"),
    title: taskSchema.shape.title.describe("根据对话自主概括的简洁任务标题"),
    patch: agentTaskPatchSchema,
    recurrence: recurrence.optional(),
    ...authorization,
  }),
  z.object({
    type: z
      .literal("updateTask")
      .describe(
        "用于编辑重复任务内容，或作为拆分、改派和规则变更的配套动作。普通任务字段使用 adjustTask。",
      ),
    ...existingTask,
    patch: agentTaskPatchSchema,
  }),
  z.object({
    type: z
      .literal("schedule")
      .describe(
        "用于含拆分、改派等联动动作的方案。普通任务日程使用 adjustTask。",
      ),
    ...existingTask,
    date: z.iso.date(),
    scope: z.string().min(1).describe("所安排任务或子任务的完整执行内容。"),
    fromDate: z.iso
      .date()
      .optional()
      .describe(
        "仅移动已有安排时填写原日期，须与目标日期不同。新增整项任务安排并保留原安排时省略。",
      ),
  }),

  z.object({
    type: z
      .literal("unschedule")
      .describe(
        "用于含拆分、改派等联动动作的方案。普通任务日程使用 adjustTask。",
      ),
    ...existingTask,
    date: z.iso.date(),
  }),
  z.object({
    type: z
      .literal("updateArrangement")
      .describe(
        "修改已存在的整项任务安排，taskId/date必须指向原安排。可选targetTaskId可将同一安排转给已有子任务或另一任务，源安排原子移除。",
      ),
    ...existingTask,
    date: z.iso.date(),
    scope: z.string().min(1).describe("目标任务或子任务的完整执行内容。"),
    targetTaskId: z.string().optional(),
  }),
  z.object({
    type: z.literal("split"),
    ...existingTask,
    children: z.array(childTaskSchema.strict()).min(1).max(20),
  }),
  z
    .object({
      type: z.literal("updateRecurrence"),
      ...existingTask,
      recurrence,
    })
    .strict(),
  z
    .object({
      type: z.literal("deleteRecurringTask"),
      ...existingTask,
      includeChildren: z
        .boolean()
        .optional()
        .describe("删除也会级联删除子任务，明确覆盖全部子任务时填写 true"),
    })
    .strict(),
  z
    .object({
      type: z.literal(["stopRecurrence", "resumeRecurrence"]),
      ...existingTask,
    })
    .strict(),
  z
    .object({
      type: z.literal("setOccurrenceDone"),
      ...occurrenceTarget,
      done: z
        .boolean()
        .describe(
          "true 同时完成当天已安排且继承同一规则的后代。false 只撤销所选轮次。",
        ),
    })
    .strict(),
  z
    .object({
      type: z.literal("skipOccurrence"),
      ...occurrenceTarget,
    })
    .strict(),
  z
    .object({
      type: z.literal("restoreOccurrence"),
      ...occurrenceTarget,
    })
    .strict(),
  z.object({
    type: z.literal("resolve"),
    proposalId: z.string(),
    cardIds: z.array(z.string()).min(1).describe("待处理的整张调整卡 ID"),
    accept: z.boolean(),
    ...authorization,
  }),
]);
export const agentTurnSchema = z.object({
  text: z.string().min(1),
  actions: z.array(z.union([adjustTaskSchema, agentActionSchema])).max(20),
  memory: agentMemorySchema.optional(),
});
export type AgentTurn = z.infer<typeof agentTurnSchema>;

const recurringChangeLabels: Partial<
  Record<AgentTurn["actions"][number]["type"], string>
> = {
  updateRecurrence: "设置重复规则",
  deleteRecurringTask: "删除重复任务",
  stopRecurrence: "停止重复",
  resumeRecurrence: "恢复重复",
  setOccurrenceDone: "记录轮次完成状态",
  skipOccurrence: "跳过今天",
  restoreOccurrence: "撤销今日移除",
};

function consolidateCardChanges(changes: Change[]) {
  const result: Change[] = [];
  for (const change of changes) {
    const previous = result.at(-1);
    if (previous?.type === "update" && change.type === "update") {
      previous.patch = { ...previous.patch, ...change.patch };
    } else if (
      previous?.type === "schedule" &&
      change.type === "schedule" &&
      previous.fromDate &&
      !previous.fromTaskId &&
      !change.fromTaskId &&
      previous.date === change.fromDate &&
      previous.fromDate !== change.date &&
      change.originalScope === undefined &&
      !result.some(
        (earlier) =>
          earlier !== previous &&
          earlier.type === "schedule" &&
          earlier.taskId === change.taskId &&
          earlier.date === change.fromDate,
      )
    ) {
      // 中间日期原来没有安排，直接呈现并应用最终移期。
      previous.date = change.date;
      previous.scope = change.scope;
    } else {
      result.push(change);
    }
  }
  return result;
}

function buildAdjustmentCard(
  state: State,
  task: Task,
  action: TaskAdjustment,
  patch: NonNullable<TaskAdjustment["patch"]>,
  today: string,
): Proposal["cards"][number] | undefined {
  if (effectiveRecurrences(state.tasks).get(task.id))
    throw new Error("请通过重复任务的字段、规则或轮次操作修改该任务。");

  const base = {
    taskId: task.id,
    taskVersion: task.version,
    label: `调整「${task.title}」`,
    children: [],
  };
  const changes: Change[] = [];
  // 一次校验合并后的任务字段，安排使用更新后的任务状态和标题。
  const changedPatch = Object.fromEntries(
    Object.entries(patch).filter(
      ([key, value]) => task[key as keyof typeof patch] !== value,
    ),
  );
  if (Object.keys(changedPatch).length)
    changes.push({
      ...base,
      id: crypto.randomUUID(),
      type: "update",
      date: "",
      scope: "",
      patch: changedPatch,
    });

  const arrangements = new Map(
    state.arrangements
      .filter(({ taskId }) => taskId === task.id)
      .map((item) => [item.date, item]),
  );
  const sources = new Set<string>();
  const destinations = new Set<string>();
  for (const { fromDate, target } of action.arrangements ?? []) {
    const original = fromDate ? arrangements.get(fromDate) : undefined;
    if (fromDate) {
      if (sources.has(fromDate))
        throw new Error(`原安排 ${fromDate} 被重复调整。`);
      if (!original)
        throw new Error(`原安排 ${fromDate} 已不存在，请重新核对。`);
      sources.add(fromDate);
    }
    if (target === null && original) {
      changes.push({
        ...base,
        id: crypto.randomUUID(),
        type: "unschedule",
        date: original.date,
        scope: "",
        originalScope: original.scope,
      });
      continue;
    }
    const date = target?.date ?? fromDate;
    if (!target || !date) throw new Error("请填写安排的目标日期。");
    const scope = target.scope ?? original?.scope ?? patch.title ?? task.title;
    if (destinations.has(date) || (date !== fromDate && arrangements.has(date)))
      throw new Error(`目标日期 ${date} 已有安排或被重复指定，请重新核对。`);
    destinations.add(date);
    if (original?.date === date && original.scope === scope) continue;
    changes.push({
      ...base,
      id: crypto.randomUUID(),
      type: "schedule",
      date,
      scope,
      ...(original
        ? { fromDate: original.date, originalScope: original.scope }
        : {}),
      ...(!original && date === today
        ? { newArrangementOnly: true as const }
        : {}),
    });
  }
  const [first, ...rest] = changes;
  if (!first) return;
  return {
    id: crypto.randomUUID(),
    taskId: task.id,
    title: task.title,
    reason: action.reason ?? "按用户要求",
    status: "pending",
    previousExpectedDate: task.expectedDate,
    changes: [first, ...rest],
  };
}

type PendingAdjustment =
  | { kind: "target"; action: TaskAdjustment }
  | { kind: "legacy"; card: Proposal["cards"][number]; group?: number };

/** 整轮结果在内存中计算，任何一步失败都会丢弃整份新状态。 */
export function applyAgentTurn(
  previous: State,
  sessionId: string,
  _userText: string,
  input: unknown,
  replyId: string = crypto.randomUUID(),
  date = localDate(),
  onUnchangedTask?: (title: string) => void,
): State {
  const turn = agentTurnSchema.parse(input);
  if (!previous.sessions.some((s) => s.id === sessionId))
    throw new Error("对话不存在。");
  let state = structuredClone(previous);
  synchronizeRecurrence(state, date);
  const apply = (command: Command) => {
    state = applyCommand(state, command, date);
  };
  const references = new Map<string, string>();
  const taskPatch = (patch: z.infer<typeof taskPatchSchema>) => ({
    ...patch,
    ...(patch.parentId
      ? { parentId: references.get(patch.parentId) ?? patch.parentId }
      : {}),
  });
  const createdTitles = new Set<string>();
  const proposal: Proposal = {
    id: crypto.randomUUID(),
    sessionId,
    createdAt: new Date().toISOString(),
    cards: [],
  };
  const pendingByTask = new Map<string, PendingAdjustment>();
  const directAdjustments = new Set<string>();
  const applyImmediately = (card: Proposal["cards"][number]) => {
    const immediate: Proposal = {
      ...proposal,
      id: crypto.randomUUID(),
      cards: [card],
    };
    apply({ type: "proposal", proposal: immediate });
    apply({
      type: "resolve",
      proposalId: immediate.id,
      cardIds: [card.id],
      accept: true,
    });
  };
  const tasksWithProposals = new Set(
    turn.actions.flatMap((action) =>
      action.mode === "proposal" &&
      "taskId" in action &&
      !(
        action.type === "updateArrangement" &&
        action.targetTaskId &&
        action.targetTaskId !== action.taskId
      )
        ? [action.taskId]
        : [],
    ),
  );
  for (const action of turn.actions) {
    // 应用已持有本轮真实消息，直接记录来源，避免要求模型重抄原话而误拦操作。
    // 意图、否定、指代和接受范围均由模型判断，执行层检查结构与业务一致性。
    if (action.type === "createTask") {
      if (action.mode !== "direct")
        throw new Error("创建任务需要用户明确要求记录。");
      if (action.recurrence) {
        if (action.patch.parentId)
          throw new Error("子任务沿用父任务的重复规则。");
        checkRecurringTaskPatch(action.patch);
      }
      const duplicate = state.tasks.find(
        (t) => t.title.trim() === action.title.trim(),
      );
      if (duplicate) throw new Error("同名任务已存在，请关联已有任务再更新。");
      const task = {
        ...newTask(),
        ...taskPatch(action.patch),
        title: action.title,
        ...(action.recurrence ? { recurrence: action.recurrence } : {}),
      };
      if (action.ref) {
        if (
          references.has(action.ref) ||
          state.tasks.some((t) => t.id === action.ref)
        )
          throw new Error("新任务引用重复。");
        references.set(action.ref, task.id);
      }
      apply({ type: "saveTask", task });
      createdTitles.add(task.title);
      continue;
    }
    if (action.type === "resolve") {
      if (action.mode !== "direct") throw new Error("接受方案需要明确授权。");
      const target = state.proposals.find(
        (p) => p.id === action.proposalId && p.sessionId === sessionId,
      );
      if (!target) throw new Error("只能接受当前对话中明确的方案。");
      apply({
        type: "resolve",
        proposalId: target.id,
        cardIds: action.cardIds,
        accept: action.accept,
      });
      continue;
    }
    const sourceId = references.get(action.taskId) ?? action.taskId;
    const sourceTask = state.tasks.find((t) => t.id === sourceId);
    if (action.type === "schedule" && action.fromDate === action.date)
      throw new Error("移期的原日期和目标日期必须不同。");
    const occurrence =
      action.type === "setOccurrenceDone" ||
      action.type === "skipOccurrence" ||
      action.type === "restoreOccurrence"
        ? findOccurrence(
            state,
            sourceId,
            action.date,
            action.type === "restoreOccurrence",
          )
        : undefined;
    if (!sourceTask)
      throw new Error(
        `操作${action.type}引用的任务${action.taskId}不存在。请使用已保存任务id或本批createTask.ref，本批已声明的ref为${JSON.stringify([...references.keys()])}。待接受拆分尚未建立真实子任务，用split.children中的todayScope为新子任务建议今天的范围。修正引用后保留完整操作重新提交。`,
      );
    if (action.type === "adjustTask") {
      if (action.mode === "proposal") {
        if (pendingByTask.has(sourceId))
          throw new Error(
            `「${sourceTask.title}」已有待确认调整，请合成一份提案。`,
          );
        pendingByTask.set(sourceId, { kind: "target", action });
      } else {
        if (directAdjustments.has(sourceId))
          throw new Error(
            `「${sourceTask.title}」的直接修改须放在同一条 adjustTask 中。`,
          );
        directAdjustments.add(sourceId);
        const card = buildAdjustmentCard(
          state,
          sourceTask,
          action,
          taskPatch(action.patch ?? {}),
          date,
        );
        if (card) applyImmediately(card);
        else onUnchangedTask?.(sourceTask.title);
      }
      continue;
    }
    let task = sourceTask;
    if (action.type === "updateArrangement") {
      if (
        !state.arrangements.some(
          (item) => item.taskId === sourceId && item.date === action.date,
        )
      )
        throw new Error(
          "修改安排需要引用已存在的原taskId/date，请核对context.today或readTask。",
        );
      const targetId = action.targetTaskId
        ? (references.get(action.targetTaskId) ?? action.targetTaskId)
        : sourceId;
      const target = state.tasks.find((item) => item.id === targetId);
      if (!target) throw new Error("替换安排的目标任务不存在。");
      if (
        action.mode === "proposal" &&
        target.id !== sourceId &&
        action.targetTaskId &&
        tasksWithProposals.has(action.taskId) &&
        tasksWithProposals.has(action.targetTaskId)
      )
        throw new Error(
          "改派与两端任务的待定调整有重叠。请先提出改派及其中一端的配套变更，另一端留待后续协商。",
        );
      task = target;
    }
    const recurrences = effectiveRecurrences(state.tasks);
    if (
      task.parentId &&
      (action.type === "updateRecurrence" ||
        action.type === "stopRecurrence" ||
        action.type === "resumeRecurrence")
    )
      throw new Error("子任务沿用父任务的重复规则，请核对要调整的顶层任务。");
    if (
      (recurrences.get(sourceId) || recurrences.get(task.id)) &&
      (action.type === "schedule" ||
        action.type === "unschedule" ||
        action.type === "updateArrangement")
    )
      throw new Error("请通过规则或当前轮次调整重复任务。");
    if (recurrences.get(sourceId) && action.type === "updateTask")
      checkRecurringTaskPatch(action.patch);
    // 模型选择直接落地的拆分若与现有待接受条目完全相同，复用该条目执行，
    // 让真实子任务与接受记录同步，避免另建一份已接受记录而遗留原卡片。
    if (action.type === "split" && action.mode === "direct") {
      const { id, version } = task;
      const matching = state.proposals
        .filter((item) => item.sessionId === sessionId)
        .flatMap((item) =>
          item.cards
            .filter(({ taskId, status, changes }) => {
              const [change] = changes;
              return (
                changes.length === 1 &&
                status === "pending" &&
                taskId === id &&
                change.type === "split" &&
                (!change.date || change.date === date) &&
                change.taskVersion === version &&
                JSON.stringify(change.children) ===
                  JSON.stringify(action.children)
              );
            })
            .map((card) => ({ proposalId: item.id, cardId: card.id })),
        )
        .at(-1);
      if (matching) {
        apply({
          type: "resolve",
          proposalId: matching.proposalId,
          cardIds: [matching.cardId],
          accept: true,
        });
        continue;
      }
    }
    const title = task.title;
    let descendantIds: string[] | undefined;
    if (action.type === "deleteRecurringTask") {
      const descendants = taskSubtreeIds(state.tasks, [sourceId]);
      descendants.delete(sourceId);
      descendantIds = [...descendants];
      if (descendantIds.length && !action.includeChildren)
        throw new Error("删除重复任务也会删除其子任务，请核实删除范围。");
    }
    if (
      action.type === "setOccurrenceDone" &&
      action.done &&
      action.date === date
    )
      descendantIds = pendingOccurrenceDescendants(state, sourceId, date).map(
        (item) => item.taskId,
      );
    const label =
      recurringChangeLabels[action.type] ??
      (action.type === "split" ? "拆分" : "调整");
    const change: Change = {
      id: crypto.randomUUID(),
      taskId: task.id,
      taskVersion: task.version,
      label: `${label}「${title}」`,
      type:
        action.type === "updateTask"
          ? "update"
          : action.type === "updateArrangement"
            ? "schedule"
            : action.type,
      date:
        "date" in action
          ? action.date
          : action.type === "updateRecurrence" ||
              action.type === "deleteRecurringTask" ||
              action.type === "stopRecurrence" ||
              action.type === "resumeRecurrence" ||
              (action.type === "split" &&
                action.children.some((child) => child.todayScope))
            ? date
            : "",
      scope: "scope" in action ? action.scope : "",
      children: action.type === "split" ? action.children : [],
      ...(action.type === "updateTask"
        ? { patch: taskPatch(action.patch) }
        : {}),
      ...(action.type === "schedule" && action.fromDate
        ? { fromDate: action.fromDate }
        : {}),
      ...(action.type === "schedule" && !action.fromDate && action.date === date
        ? { newArrangementOnly: true as const }
        : {}),
      ...("done" in action ? { done: action.done } : {}),
      ...(action.type === "setOccurrenceDone" ? { asOfDate: date } : {}),
      ...(action.type === "updateRecurrence"
        ? { recurrence: action.recurrence }
        : {}),
      ...(occurrence ? { occurrence } : {}),
      ...(descendantIds ? { descendantIds } : {}),
      ...(action.type === "updateArrangement"
        ? {
            fromTaskId: sourceTask.id,
            fromTaskVersion: sourceTask.version,
            fromDate: action.date,
          }
        : {}),
    };
    // 改派和仅涉及源任务的其他建议一起确认。单独改派归承接任务。
    const cardTask =
      action.mode === "proposal" &&
      action.type === "updateArrangement" &&
      action.targetTaskId &&
      tasksWithProposals.has(action.taskId) &&
      !tasksWithProposals.has(action.targetTaskId)
        ? sourceTask
        : task;
    const card: Proposal["cards"][number] = {
      id: crypto.randomUUID(),
      taskId: cardTask.id,
      title: cardTask.title,
      reason: action.mode === "proposal" ? (action.reason ?? "") : "按用户要求",
      status: "pending",
      changes: [change],
    };
    if (action.mode === "proposal") {
      const existing = pendingByTask.get(card.taskId);
      if (existing) {
        if (
          existing.kind === "target" ||
          existing.group !== action.proposalGroup
        )
          throw new Error(`「${card.title}」已有待确认调整，请合成一份提案。`);
        existing.card.changes.push(change);
        if (card.reason && card.reason !== existing.card.reason)
          existing.card.reason = [existing.card.reason, card.reason]
            .filter(Boolean)
            .join("\n");
      } else {
        pendingByTask.set(card.taskId, {
          kind: "legacy",
          card,
          group: action.proposalGroup,
        });
      }
    } else {
      // 直接操作也复用方案应用器，确保日期、关系、版本与完成规则一致。
      applyImmediately(card);
    }
  }
  // 先完成本轮事实和已授权操作，再给尚未接受的建议绑定最新任务版本。
  const recurrences = effectiveRecurrences(state.tasks);
  for (const [taskId, pending] of pendingByTask) {
    const cardTask = state.tasks.find((item) => item.id === taskId);
    if (!cardTask)
      throw new Error("建议所引用的任务已在本轮删除，请重新核对。");
    if (pending.kind === "target") {
      const card = buildAdjustmentCard(
        state,
        cardTask,
        pending.action,
        taskPatch(pending.action.patch ?? {}),
        date,
      );
      if (card) proposal.cards.push(card);
      else onUnchangedTask?.(cardTask.title);
      continue;
    }
    const { card } = pending;
    card.title = cardTask.title;
    card.previousExpectedDate = cardTask.expectedDate;
    for (const change of card.changes) {
      const task = state.tasks.find((item) => item.id === change.taskId);
      if (!task) throw new Error("建议所引用的任务已在本轮删除，请重新核对。");
      if (recurrences.get(change.taskId) && change.patch)
        checkRecurringTaskPatch(change.patch);
      change.taskVersion = task.version;
      if (change.fromTaskId) {
        const source = state.tasks.find(
          (item) => item.id === change.fromTaskId,
        );
        if (!source)
          throw new Error("原安排所属任务已在本轮删除，请重新核对。");
        change.fromTaskVersion = source.version;
        if (source.id !== change.taskId) {
          change.fromTaskTitle = source.title;
          change.targetTaskTitle = task.title;
        }
      }
      const originalDate =
        change.fromDate ??
        (change.type === "unschedule" ? change.date : undefined);
      if (originalDate) {
        const originalTaskId = change.fromTaskId ?? change.taskId;
        change.originalScope = state.arrangements.find(
          (item) =>
            item.taskId === originalTaskId && item.date === originalDate,
        )?.scope;
      }
    }
    card.changes = consolidateCardChanges(card.changes);
    proposal.cards.push(card);
  }
  const session = state.sessions.find((item) => item.id === sessionId)!;
  if (turn.memory) session.agentMemory = turn.memory;
  const draft = session.agentMemory?.taskDraft;
  // 创建动作由模型决定；同名草拟已实际落地后，由应用结束其待创建状态。
  if (draft && createdTitles.has(draft.title.trim())) {
    session.agentMemory = { ...session.agentMemory!, taskDraft: null };
  }
  apply({
    type: "reply",
    proposal: proposal.cards.length ? proposal : null,
    message: {
      id: replyId,
      sessionId,
      role: "assistant",
      text: turn.text,
      createdAt: new Date().toISOString(),
      ...(proposal.cards.length ? { proposalId: proposal.id } : {}),
    },
  });
  return state;
}
