import { z } from "zod";
import {
  localDate,
  newTask,
  taskSchema,
  taskPatchSchema,
  recurrenceRuleSchema,
  taskDescendantIds,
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
  checkChildTaskDates,
  checkRecurringTaskPatch,
} from "../domain/operations";
import {
  effectiveRecurrences,
  findOccurrence,
  synchronizeRecurrence,
} from "../domain/recurrence";

const taskIdSchema = z
  .string()
  .describe(
    "已保存任务的真实id，或同批createTask声明的ref。任务标题不是id，待接受拆分中的子任务尚无真实id。",
  );
const directMode = { mode: z.literal("direct") };
const occurrenceTarget = {
  taskId: taskIdSchema,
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
    "仅填写要修改的名称、状态、预计开始startDate、预计完成expectedDate、说明description、所属任务parentId。预计日期仅用于顶层一次性任务，日期为YYYY-MM-DD或空字符串，未知可省略。说明为完整新文本，保留仍有效的目标、事实、硬截止和停点。系统维护id/version/updatedAt。",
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

const adjustmentFields = z.strictObject({
  type: z.literal("adjustTask"),
  taskId: taskIdSchema,
  patch: agentTaskPatchSchema.optional(),
  arrangements: z.array(arrangementTargetSchema).min(1).max(20).optional(),
});
type TaskAdjustment = z.infer<typeof adjustmentFields>;
function hasAdjustment({ patch, arrangements }: TaskAdjustment) {
  return Boolean((patch && Object.keys(patch).length) || arrangements);
}
const missingAdjustment = "请至少填写一项要调整的任务字段或安排。";
const reason = z.string().trim().min(1).describe("用一句简短理由解释整张卡。");
const adjustTaskSchema = adjustmentFields
  .extend({
    mode: z
      .enum(["direct", "proposal"])
      .describe("明确授权用 direct，待确认用 proposal。"),
    reason: reason.optional(),
  })
  .refine(
    ({ mode, reason }) =>
      mode === "proposal" ? Boolean(reason) : reason === undefined,
    { path: ["reason"], message: "待确认时填写理由，已明确授权时省略理由。" },
  )
  .refine(hasAdjustment, missingAdjustment)
  .describe("同一任务和授权方式用一项提交字段与所有日程修改。");

const taskOperations = [
  z.strictObject({
    type: z
      .literal("updateArrangement")
      .describe("将已有安排原子改派给另一任务。"),
    taskId: taskIdSchema,
    date: z.iso.date(),
    scope: z.string().min(1).describe("承接任务的完整执行内容。"),
    targetTaskId: taskIdSchema,
  }),
  z.strictObject({
    type: z.literal("split"),
    taskId: taskIdSchema,
    children: z.array(childTaskSchema.strict()).min(1).max(20),
  }),
  z.strictObject({
    type: z.literal("updateRecurrence"),
    taskId: taskIdSchema,
    recurrence,
  }),
  z.strictObject({
    type: z.literal("deleteRecurringTask"),
    taskId: taskIdSchema,
    includeChildren: z
      .boolean()
      .optional()
      .describe("明确覆盖全部子任务时填写 true。"),
  }),
  z.strictObject({
    type: z.literal(["stopRecurrence", "resumeRecurrence"]),
    taskId: taskIdSchema,
  }),
  z.strictObject({
    type: z.literal("setOccurrenceDone"),
    ...occurrenceTarget,
    done: z
      .boolean()
      .describe("true 同时完成当天适用的后代，false 只撤销所选轮次。"),
  }),
  z.strictObject({ type: z.literal("skipOccurrence"), ...occurrenceTarget }),
  z.strictObject({ type: z.literal("restoreOccurrence"), ...occurrenceTarget }),
] as const;
type TaskOperation = z.infer<(typeof taskOperations)[number]>;
const proposalSchema = z
  .strictObject({
    type: z.literal("proposal"),
    reason,
    actions: z
      .array(
        z.union([
          adjustmentFields.refine(hasAdjustment, missingAdjustment),
          ...taskOperations,
        ]),
      )
      .min(1)
      .max(20)
      .describe("拆分、改派、重复操作及其同卡字段或日程调整。"),
  })
  .refine(({ actions }) => actions.some(({ type }) => type !== "adjustTask"), {
    path: ["actions"],
    message: "单独修改任务字段或日程时，直接提交 adjustTask。",
  });
type ProposedOperations = z.infer<typeof proposalSchema>;

// 工具和整轮业务提交共用同一套动作协议。
const agentActionSchema = z.union([
  adjustTaskSchema,
  proposalSchema,
  z.strictObject({
    type: z.literal("createTask"),
    ref: z.string().optional().describe("同轮后续动作可引用的新任务临时标识。"),
    title: taskSchema.shape.title.describe("根据对话概括的简洁任务标题。"),
    patch: agentTaskPatchSchema,
    recurrence: recurrence.optional(),
    ...directMode,
  }),
  z.strictObject({
    type: z.literal("resolve"),
    proposalId: z.string(),
    cardIds: z.array(z.string()).min(1).describe("待处理的整张调整卡 ID。"),
    accept: z.boolean(),
    ...directMode,
  }),
  ...taskOperations.map((operation) => operation.extend(directMode)),
]);
export const agentTurnSchema = z.object({
  text: z.string().min(1),
  actions: z.array(agentActionSchema).max(20),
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

function buildAdjustmentChanges(
  state: State,
  task: Task,
  action: TaskAdjustment,
  patch: NonNullable<TaskAdjustment["patch"]>,
  today: string,
): Change[] {
  if (patch.parentId === undefined ? task.parentId : patch.parentId)
    checkChildTaskDates(patch);
  if (effectiveRecurrences(state.tasks).get(task.id)) {
    if (action.arrangements)
      throw new Error("请通过规则或当前轮次调整重复任务。");
    checkRecurringTaskPatch(patch);
  }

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
      ...(changedPatch.status &&
      (changedPatch.status === "done" || task.status === "done")
        ? { descendantIds: taskDescendantIds(state.tasks, task.id) }
        : {}),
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
  return changes;
}

function adjustmentCard(
  task: Task,
  reason: string,
  [first, ...rest]: Change[],
): Proposal["cards"][number] | undefined {
  if (!first) return;
  return {
    id: crypto.randomUUID(),
    taskId: task.id,
    title: task.title,
    reason,
    status: "pending",
    previousExpectedDate: task.expectedDate,
    changes: [first, ...rest],
  };
}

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
  const findTask = (id: string) => {
    const task = state.tasks.find(
      (item) => item.id === (references.get(id) ?? id),
    );
    if (!task)
      throw new Error(
        `任务 ${id} 不存在。请使用已保存的任务 ID 或同轮已创建的任务引用。`,
      );
    return task;
  };
  const adjustmentChanges = (task: Task, action: TaskAdjustment) =>
    buildAdjustmentChanges(
      state,
      task,
      action,
      taskPatch(action.patch ?? {}),
      date,
    );

  const operationChange = (action: TaskOperation, source: Task): Change => {
    const recurrences = effectiveRecurrences(state.tasks);
    let task = source;
    let transfer: Partial<Change> = {};
    if (action.type === "updateArrangement") {
      const original = state.arrangements.find(
        (item) => item.taskId === source.id && item.date === action.date,
      );
      if (!original) throw new Error("原安排已不存在，请核对任务与日期。");
      task = findTask(action.targetTaskId);
      if (task.id === source.id)
        throw new Error(
          "改派须指定另一任务。修改原任务的安排请用 adjustTask。",
        );
      if (recurrences.get(source.id) || recurrences.get(task.id))
        throw new Error("请通过规则或当前轮次调整重复任务。");
      transfer = {
        fromTaskId: source.id,
        fromTaskVersion: source.version,
        fromTaskTitle: source.title,
        fromDate: action.date,
        originalScope: original.scope,
        targetTaskTitle: task.title,
      };
    }
    if (
      source.parentId &&
      (action.type === "updateRecurrence" ||
        action.type === "stopRecurrence" ||
        action.type === "resumeRecurrence")
    )
      throw new Error("子任务沿用父任务的重复规则，请核对要调整的顶层任务。");
    const occurrence =
      action.type === "setOccurrenceDone" ||
      action.type === "skipOccurrence" ||
      action.type === "restoreOccurrence"
        ? findOccurrence(
            state,
            source.id,
            action.date,
            action.type === "restoreOccurrence",
          )
        : undefined;
    let descendantIds: string[] | undefined;
    if (
      action.type === "deleteRecurringTask" ||
      action.type === "setOccurrenceDone"
    ) {
      descendantIds = taskDescendantIds(state.tasks, source.id);
      if (
        action.type === "deleteRecurringTask" &&
        descendantIds.length &&
        !action.includeChildren
      )
        throw new Error("删除也会删除其子任务，请核实删除范围。");
    }
    const label =
      recurringChangeLabels[action.type] ??
      (action.type === "split" ? "拆分" : "调整");
    return {
      id: crypto.randomUUID(),
      taskId: task.id,
      taskVersion: task.version,
      label: `${label}「${task.title}」`,
      type: action.type === "updateArrangement" ? "schedule" : action.type,
      date:
        "date" in action
          ? action.date
          : action.type !== "split" ||
              action.children.some((child) => child.todayScope)
            ? date
            : "",
      scope: "scope" in action ? action.scope : "",
      children: action.type === "split" ? action.children : [],
      ...(action.type === "setOccurrenceDone"
        ? { done: action.done, asOfDate: date }
        : {}),
      ...(action.type === "updateRecurrence"
        ? { recurrence: action.recurrence }
        : {}),
      ...(occurrence ? { occurrence } : {}),
      ...(descendantIds ? { descendantIds } : {}),
      ...transfer,
    };
  };

  const pending: (
    ProposedOperations | (TaskAdjustment & { reason: string })
  )[] = [];
  for (const action of turn.actions) {
    if (action.type === "createTask") {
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
    if (action.type === "proposal") {
      for (const item of action.actions) findTask(item.taskId);
      pending.push(action);
      continue;
    }
    const task = findTask(action.taskId);
    if (action.type === "adjustTask") {
      if (action.mode === "proposal") {
        pending.push({ ...action, reason: action.reason! });
      } else {
        if (directAdjustments.has(task.id))
          throw new Error(
            `「${task.title}」的直接修改须放在同一条 adjustTask 中。`,
          );
        directAdjustments.add(task.id);
        const card = adjustmentCard(
          task,
          "按用户要求",
          adjustmentChanges(task, action),
        );
        if (card) applyImmediately(card);
        else onUnchangedTask?.(task.title);
      }
      continue;
    }
    // 明确要求落地相同拆分时，更新原卡的处理结果。
    if (action.type === "split") {
      const matching = state.proposals
        .filter((item) => item.sessionId === sessionId)
        .flatMap((item) =>
          item.cards
            .filter(({ taskId, status, changes }) => {
              const [change] = changes;
              return (
                changes.length === 1 &&
                status === "pending" &&
                taskId === task.id &&
                change.type === "split" &&
                (!change.date || change.date === date) &&
                change.taskVersion === task.version &&
                JSON.stringify(change.children) ===
                  JSON.stringify(action.children)
              );
            })
            .map((card) => ({ proposalId: item.id, cardIds: [card.id] })),
        )
        .at(-1);
      if (matching) {
        apply({ type: "resolve", ...matching, accept: true });
        continue;
      }
    }
    const change = operationChange(action, task);
    const owner = change.taskId === task.id ? task : findTask(change.taskId);
    const card = adjustmentCard(owner, "按用户要求", [change]);
    if (card) applyImmediately(card);
  }

  // 已授权动作都已试应用。每份提案据此独立生成一张卡。
  const proposedTasks = new Set<string>();
  for (const entry of pending) {
    const items = entry.type === "proposal" ? entry.actions : [entry];
    const owningAction =
      items.find((item) => item.type !== "updateArrangement") ?? items[0];
    const owner = findTask(
      owningAction.type === "updateArrangement"
        ? owningAction.targetTaskId
        : owningAction.taskId,
    );
    if (proposedTasks.has(owner.id))
      throw new Error(`「${owner.title}」已有待确认调整，请合成一份提案。`);
    proposedTasks.add(owner.id);
    let hasTaskAdjustment = false;
    const changes: Change[] = [];
    for (const item of items) {
      const task = findTask(item.taskId);
      if (item.type === "adjustTask") {
        if (task.id !== owner.id || hasTaskAdjustment)
          throw new Error("每份提案只能为归属任务提交一次 adjustTask。");
        hasTaskAdjustment = true;
        changes.push(...adjustmentChanges(task, item));
      } else {
        const change = operationChange(item, task);
        if (change.taskId !== owner.id && change.fromTaskId !== owner.id)
          throw new Error("每份提案的操作应归属同一个任务。");
        changes.push(change);
      }
    }
    const card = adjustmentCard(owner, entry.reason, changes);
    if (card) proposal.cards.push(card);
    else onUnchangedTask?.(owner.title);
  }
  if (
    proposal.cards.some(({ changes }) =>
      changes.some(
        ({ fromTaskId, taskId }) =>
          fromTaskId &&
          proposedTasks.has(fromTaskId) &&
          proposedTasks.has(taskId),
      ),
    )
  )
    throw new Error("改派与两端任务的待定调整有重叠，请先协商其中一端。");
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
