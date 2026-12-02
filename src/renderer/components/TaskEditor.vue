<script setup lang="ts">
import { ref, computed, nextTick } from "vue";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Flag,
  Milestone,
  PencilLine,
  Plus,
  Repeat2,
  Scale,
  AlignLeft,
  X,
} from "lucide-vue-next";
import Button from "./ui/button/Button.vue";
import TaskProgress from "./TaskProgress.vue";
import TaskBranch from "./TaskBranch.vue";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";
import { useWorkspace } from "@/stores/workspace";
import {
  affectedRecurringTasks,
  recurrenceLabel,
  taskStatusLabel,
  weekdays,
} from "../lib/recurrence";
import { nextRecurrenceDate } from "../../domain/recurrence";
import {
  equalChildWeightPercent,
  taskProgressReader,
} from "../../domain/progress";
import {
  isTaskDone,
  importanceLabels,
  recurrenceRuleSchema,
  type ProgressStage,
  type RecurrenceRule,
  type Task,
} from "../../domain/model";
const props = defineProps<{ task: Task; date: string }>();
const emit = defineEmits<{
  close: [];
  edit: [task: Task];
}>();
const store = useWorkspace();
const draft = ref<Task>(JSON.parse(JSON.stringify(props.task)));
const weightInput = ref(props.task.progressWeight?.toString() ?? "");
const weightPlaceholder = computed(() => {
  if (!draft.value.parentId) return "";
  const siblings = store.state.tasks.filter(
    (task) =>
      task.parentId === draft.value.parentId && task.id !== draft.value.id,
  );
  try {
    const percent = equalChildWeightPercent([
      ...siblings,
      { progressWeight: null },
    ]);
    return `平均分配 ${(percent / 100).toFixed(2)}`;
  } catch {
    return "平均分配";
  }
});
const rule = props.task.recurrence;
const savedRecurrence = computed(() => store.recurrences.get(props.task.id));
const stopped = computed(
  () => Boolean(rule) && store.isRecurrenceStopped(props.task.id),
);
const parentRecurrence = computed(() =>
  store.recurrences.get(draft.value.parentId ?? ""),
);
const repeatType = ref<RecurrenceRule["type"] | "none">(rule?.type ?? "none");
const repeatDays = ref(rule?.type === "weekly" ? [...rule.weekdays] : []);
const repeatStart = ref(rule?.type === "range" ? rule.start : props.date);
const repeatEnd = ref(rule?.type === "range" ? rule.end : "");
const recurrence = computed(() => {
  if (draft.value.parentId || repeatType.value === "none") return;
  if (repeatType.value === "daily") return { type: "daily" } as const;
  if (repeatType.value === "weekly")
    return { type: "weekly", weekdays: [...repeatDays.value].sort() } as const;
  return {
    type: "range",
    start: repeatStart.value,
    end: repeatEnd.value,
  } as const;
});
const effectiveRule = computed(
  () => recurrence.value ?? parentRecurrence.value?.rule,
);
const ruleChanged = computed(() => {
  const next = recurrence.value;
  if (!rule || !next || rule.type !== next.type) return rule !== next;
  if (rule.type === "weekly" && next.type === "weekly")
    return (
      rule.weekdays.length !== next.weekdays.length ||
      rule.weekdays.some((day) => !next.weekdays.includes(day))
    );
  if (rule.type === "range" && next.type === "range")
    return rule.start !== next.start || rule.end !== next.end;
  return false;
});
const ruleError = computed(() => {
  const next = recurrence.value;
  if (!next) return "";
  if (savedTask.value && isTaskDone(savedTask.value))
    return "请先撤销完成，再设置重复。";
  if (next.type === "weekly" && !next.weekdays.length)
    return "请选择至少一个星期。";
  if (next.type === "range") {
    if (!next.start || !next.end) return "请选择重复的起止日期。";
    if (next.start > next.end) return "结束日期不能早于开始日期。";
    const keepsStart = rule?.type === "range" && rule.start === next.start;
    if (!keepsStart && next.start < props.date) return "开始日期不能早于今天。";
    if (ruleChanged.value && next.end < props.date)
      return "结束日期不能早于今天。";
  }
  return "";
});
const repeatPreview = computed(() => {
  if (draft.value.parentId)
    return parentRecurrence.value
      ? `随父任务重复 · ${recurrenceLabel(parentRecurrence.value.rule)}`
      : "";
  if (ruleError.value) return ruleError.value;
  if (stopped.value) return "已停止重复";
  const result = recurrenceRuleSchema.safeParse(recurrence.value);
  if (!result.success) return "";
  const date = nextRecurrenceDate(result.data, props.date);
  if (!date) return "重复已结束。";
  if (date === props.date) {
    if (
      store.state.repeatSchedules.some(
        ({ taskId, skippedDate }) =>
          taskId === props.task.id && skippedDate === date,
      )
    )
      return "今天已跳过。";
    const alreadyScheduled = store.state.arrangements.some(
      (item) => item.taskId === props.task.id && item.date === date,
    );
    return alreadyScheduled ? "保留今天已有的安排。" : "保存后加入今日安排。";
  }
  if (!savedRecurrence.value) return `首次安排 ${date}`;
  if (
    ruleChanged.value &&
    store.state.arrangements.some(
      (item) => item.taskId === props.task.id && item.date === props.date,
    )
  )
    return `保存后移除今天的安排，下一次 ${date}`;
  return ruleChanged.value
    ? `保存后按新规则安排，下一次 ${date}`
    : `下次安排 ${date}`;
});
const error = ref("");
const deleting = ref(false);
const busy = ref(false);
const selectedProgress = ref<{ stage: ProgressStage; date?: string }>();

const savedTask = computed(() =>
  store.state.tasks.find((task) => task.id === props.task.id),
);
const existing = computed(() => Boolean(savedTask.value));
const readProgress = computed(() =>
  taskProgressReader(store.state, props.date),
);
const progress = computed(() =>
  readProgress.value(savedTask.value ?? draft.value),
);
const childDrafts = ref<{ id: string; title: string }[]>([]);
const childInputs = new Map<string, HTMLInputElement>();
const childrenToSave = computed(() =>
  childDrafts.value.flatMap(({ title }) =>
    title.trim() ? [{ title: title.trim(), description: "" }] : [],
  ),
);
const canToggleProgress = computed(
  () =>
    !draft.value.parentId &&
    !progress.value.automatic &&
    !childrenToSave.value.length,
);
const showProgress = computed(
  () =>
    !ruleChanged.value &&
    (progress.value.automatic ||
      (!childrenToSave.value.length &&
        (Boolean(draft.value.parentId) || draft.value.progressEnabled))),
);
const displayedProgress = computed(() => ({
  ...progress.value,
  visible: showProgress.value,
  canChange:
    progress.value.canChange && (!effectiveRule.value || existing.value),
  stage: selectedProgress.value?.stage ?? progress.value.stage,
  percent: selectedProgress.value
    ? selectedProgress.value.stage * 25
    : progress.value.percent,
}));
function chooseStage(stage: ProgressStage) {
  selectedProgress.value = {
    stage,
    date: progress.value.roundDate ?? undefined,
  };
}
function addChild() {
  if (busy.value) return;
  const empty = childDrafts.value.find(({ title }) => !title.trim());
  if (empty) {
    childInputs.get(empty.id)?.focus();
    return;
  }
  const id = crypto.randomUUID();
  childDrafts.value.push({ id, title: "" });
  void nextTick(() => childInputs.get(id)?.focus());
}
function handleChildEnter(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  addChild();
}
function setChildInput(id: string, element: unknown) {
  if (element instanceof HTMLInputElement) childInputs.set(id, element);
  else childInputs.delete(id);
}
function removeChild(id: string) {
  const index = childDrafts.value.findIndex((child) => child.id === id);
  childDrafts.value.splice(index, 1);
  const next = childDrafts.value[index];
  void nextTick(() => {
    if (next) childInputs.get(next.id)?.focus();
    else addChildButton.value?.focus();
  });
}
const addChildButton = ref<HTMLButtonElement>();
const children = computed(() =>
  store.state.tasks
    .filter((task) => task.parentId === props.task.id)
    .map((task) => ({
      task,
      label: taskStatusLabel(
        Boolean(store.recurrences.get(task.id)),
        readProgress.value(task).done,
        store.state.arrangements.some(
          (item) => item.taskId === task.id && item.date === props.date,
        ),
      ),
    })),
);
const repeatDescendants = computed(() =>
  affectedRecurringTasks(store.state.tasks, [props.task.id]).filter(
    (task) => task.id !== props.task.id,
  ),
);
function showError(cause: unknown) {
  error.value =
    cause instanceof Error
      ? cause.message.replace(
          /^Error invoking remote method '[^']+': Error: /,
          "",
        )
      : String(cause);
}
async function save() {
  if (busy.value) return;
  if (
    !effectiveRule.value &&
    draft.value.startDate &&
    draft.value.expectedDate &&
    draft.value.startDate > draft.value.expectedDate
  ) {
    error.value = "结束日期不能早于开始日期。";
    return;
  }
  if (ruleError.value) {
    error.value = ruleError.value;
    return;
  }
  const weight = draft.value.parentId ? weightInput.value.trim() : "";
  if (weight && (!/^0?\.\d{1,2}$/.test(weight) || Number(weight) === 0)) {
    error.value = "请输入 0.01 到 0.99 之间、最多两位小数的权重。";
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    await store.dispatch({
      type: "saveTask",
      task: {
        ...draft.value,
        progressWeight: weight ? Number(weight) : null,
        recurrence: recurrence.value,
      },
      children: childrenToSave.value,
      ...(selectedProgress.value &&
      showProgress.value &&
      !progress.value.automatic
        ? { progress: selectedProgress.value }
        : {}),
    });
    emit("close");
  } catch (cause) {
    showError(cause);
  } finally {
    busy.value = false;
  }
}
async function toggleDone() {
  const { roundDate, done, canChange } = progress.value;
  if (busy.value || !canChange || (effectiveRule.value && !roundDate)) return;
  if (savedTask.value?.version !== draft.value.version) {
    error.value = "任务已更新，请重新打开详情。";
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    await store.dispatch(
      roundDate
        ? {
            type: "setOccurrenceDone",
            taskId: draft.value.id,
            date: roundDate,
            done: !done,
          }
        : { type: "setTaskDone", taskId: draft.value.id, done: !done },
    );
    draft.value.version = savedTask.value!.version;
    selectedProgress.value = undefined;
  } catch (cause) {
    showError(cause);
  } finally {
    busy.value = false;
  }
}
async function remove() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await store.dispatch({ type: "deleteTask", id: props.task.id });
    emit("close");
  } catch (cause) {
    showError(cause);
  } finally {
    busy.value = false;
  }
}
async function toggleRecurrence() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await store.dispatch({
      type: stopped.value ? "resumeRecurrence" : "stopRecurrence",
      taskId: props.task.id,
    });
    emit("close");
  } catch (cause) {
    showError(cause);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="detail-form">
    <form class="task-form" @submit.prevent="save">
      <div class="task-properties">
        <label class="task-property title-property" title="任务名称">
          <PencilLine :size="17" aria-hidden="true" />
          <input
            v-model="draft.title"
            aria-label="任务名称"
            required
            maxlength="200"
            placeholder="想推进什么？"
          />
        </label>
        <section class="editor-children" aria-label="子任务">
          <button
            v-for="child in children"
            :key="child.task.id"
            type="button"
            class="editor-child child-row"
            @click="emit('edit', child.task)"
          >
            <TaskBranch :branch="[false]" />
            <span class="child-row-title" :title="child.task.title">{{
              child.task.title
            }}</span>
            <TaskImportanceBadge :importance="child.task.importance" />
            <small v-if="child.label">{{ child.label }}</small>
            <ChevronRight :size="15" aria-hidden="true" />
          </button>
          <div
            v-for="(child, index) in childDrafts"
            :key="child.id"
            class="editor-child task-property child-draft"
          >
            <TaskBranch :branch="[false]" />
            <input
              :ref="(element) => setChildInput(child.id, element)"
              v-model="child.title"
              :aria-label="`子任务 ${index + 1} 名称`"
              maxlength="200"
              placeholder="子任务名称"
              @keydown.enter="handleChildEnter"
            />
            <button
              type="button"
              class="icon-button"
              :aria-label="`移除第 ${index + 1} 条子任务草稿`"
              @click="removeChild(child.id)"
            >
              <X :size="16" aria-hidden="true" />
            </button>
          </div>
          <button
            ref="addChildButton"
            type="button"
            class="editor-child add-child"
            :disabled="busy"
            @click="addChild"
          >
            <TaskBranch :branch="[true]" />
            <Plus :size="17" aria-hidden="true" />添加子任务
          </button>
        </section>
        <label class="task-property" title="重要性">
          <Flag :size="17" aria-hidden="true" />
          <select v-model="draft.importance" aria-label="重要性">
            <option :value="null">重要性未设置</option>
            <option
              v-for="(label, value) in importanceLabels"
              :key="value"
              :value="value"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <div v-if="!draft.parentId && !effectiveRule" class="task-property">
          <CalendarDays :size="17" aria-hidden="true" />
          <div class="task-date-inputs">
            <label
              class="task-date-input"
              :class="{ 'date-empty': !draft.startDate }"
              title="开始日期"
            >
              <input
                v-model="draft.startDate"
                type="date"
                aria-label="开始日期"
                @input="error = ''"
              />
              <span v-if="!draft.startDate" aria-hidden="true">开始</span>
            </label>
            <ArrowRight :size="13" aria-hidden="true" />
            <label
              class="task-date-input"
              :class="{ 'date-empty': !draft.expectedDate }"
              title="结束日期"
            >
              <input
                v-model="draft.expectedDate"
                type="date"
                aria-label="结束日期"
                @input="error = ''"
              />
              <span v-if="!draft.expectedDate" aria-hidden="true">结束</span>
            </label>
          </div>
        </div>
        <label v-if="!draft.parentId" class="task-property" title="重复">
          <Repeat2 :size="17" aria-hidden="true" />
          <select
            v-model="repeatType"
            aria-label="重复"
            @change="selectedProgress = undefined"
          >
            <option v-if="!rule" value="none">不重复</option>
            <option value="daily">每天</option>
            <option value="weekly">每周自选星期</option>
            <option value="range">指定起止日期</option>
          </select>
        </label>
        <div v-else-if="repeatPreview" class="task-property">
          <Repeat2 :size="17" aria-hidden="true" />
          <span class="muted">{{ repeatPreview }}</span>
        </div>
        <fieldset v-if="recurrence?.type === 'weekly'" class="repeat-days">
          <legend class="sr-only">每周哪几天</legend>
          <label v-for="[day, name] in weekdays" :key="day">
            <input
              v-model="repeatDays"
              type="checkbox"
              :value="day"
              @change="selectedProgress = undefined"
            />
            <span aria-hidden="true">{{ name.slice(1) }}</span>
            <span class="sr-only">{{ name }}</span>
          </label>
        </fieldset>
        <div v-else-if="recurrence?.type === 'range'" class="task-property">
          <CalendarDays :size="17" aria-hidden="true" />
          <div class="task-date-inputs">
            <label class="task-date-input" title="重复开始日期">
              <input
                v-model="repeatStart"
                type="date"
                aria-label="重复开始日期"
                :min="!rule ? date : undefined"
                @change="selectedProgress = undefined"
              />
            </label>
            <ArrowRight :size="13" aria-hidden="true" />
            <label
              class="task-date-input"
              :class="{ 'date-empty': !repeatEnd }"
              title="重复结束日期"
            >
              <input
                v-model="repeatEnd"
                type="date"
                aria-label="重复结束日期"
                :min="repeatStart"
                @change="selectedProgress = undefined"
              />
              <span v-if="!repeatEnd" aria-hidden="true">重复结束</span>
            </label>
          </div>
        </div>
        <p
          v-if="!draft.parentId && repeatPreview"
          aria-live="polite"
          class="property-note"
        >
          {{ repeatPreview }}
        </p>
        <label class="task-property description-property" title="说明">
          <AlignLeft :size="17" aria-hidden="true" />
          <textarea
            v-model="draft.description"
            rows="1"
            aria-label="说明"
            placeholder="补充说明…"
          />
        </label>
        <label v-if="draft.parentId" class="task-property" title="进度权重">
          <Scale :size="17" aria-hidden="true" />
          <input
            v-model="weightInput"
            inputmode="decimal"
            aria-label="进度权重"
            :placeholder="weightPlaceholder"
            @input="error = ''"
          />
        </label>
        <label
          v-else-if="canToggleProgress"
          class="task-property progress-preference"
          title="显示进度"
        >
          <Milestone :size="17" aria-hidden="true" />
          <span class="progress-preference-content">
            <span>显示进度</span>
            <input
              v-model="draft.progressEnabled"
              role="switch"
              type="checkbox"
              aria-label="显示进度"
              @change="selectedProgress = undefined"
            />
          </span>
        </label>
        <TaskProgress
          v-if="showProgress"
          :task="draft"
          :progress="displayedProgress"
          @choose="chooseStage"
        />
        <p
          v-if="savedRecurrence && progress.roundDate && !ruleChanged"
          class="property-note"
        >
          应做日期
          <time :datetime="progress.roundDate">{{ progress.roundDate }}</time>
        </p>
        <button
          v-if="
            existing &&
            !ruleChanged &&
            progress.canChange &&
            (!showProgress || progress.automatic)
          "
          class="task-completion-action"
          type="button"
          :disabled="busy"
          @click="toggleDone"
        >
          {{
            progress.done
              ? effectiveRule
                ? "撤销本轮完成"
                : "撤销完成"
              : effectiveRule
                ? "完成本轮"
                : "完成任务"
          }}
        </button>
      </div>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="form-actions repeat-form-actions">
        <Button
          v-if="existing"
          type="button"
          variant="ghost"
          :disabled="busy"
          @click="deleting = !deleting"
        >
          {{ savedRecurrence ? "删除重复任务" : "删除任务" }}
        </Button>
        <Button
          v-if="existing && rule"
          type="button"
          variant="ghost"
          :disabled="busy"
          @click="toggleRecurrence"
        >
          {{ stopped ? "恢复重复" : "停止重复" }}
        </Button>
        <Button type="submit" :disabled="busy">保存任务</Button>
      </div>
      <div v-if="deleting" class="notice">
        <p v-if="savedRecurrence">
          删除「{{ task.title }}」将同时删除它的子任务、安排和全部完成记录。
        </p>
        <p v-else>删除「{{ task.title }}」及其全部子任务和相关普通安排？</p>
        <p v-if="repeatDescendants.length">以下重复子任务也会删除。</p>
        <ul v-if="repeatDescendants.length" class="delete-list">
          <li v-for="descendant in repeatDescendants" :key="descendant.id">
            {{ descendant.title }}
          </li>
        </ul>
        <Button
          type="button"
          variant="destructive"
          :disabled="busy"
          @click="remove"
          >{{ savedRecurrence ? "确认删除重复任务" : "确认删除" }}</Button
        >
      </div>
    </form>
  </section>
</template>
