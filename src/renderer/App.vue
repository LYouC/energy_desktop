<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
} from "vue";
import {
  Sun,
  CalendarDays,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  MonitorCog,
  ListTodo,
  CircleCheck,
  CirclePause,
  Plus,
  Leaf,
  Settings,
  Coffee,
  Search,
  Check,
  Square,
  SquareCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Repeat2,
} from "lucide-vue-next";
import { useWorkspace } from "./stores/workspace";
import Button from "./components/ui/button/Button.vue";
import Modal from "./components/Modal.vue";
import ManageBar from "./components/ManageBar.vue";
import ManageToggle from "./components/ManageToggle.vue";
import TaskEditor from "./components/TaskEditor.vue";
import TaskCard from "./components/TaskCard.vue";
import TaskProgressBar from "./components/TaskProgressBar.vue";
import { taskProgressReader } from "../domain/progress";
import ChatPanel from "./components/ChatPanel.vue";
import AgentLauncher from "./components/AgentLauncher.vue";
import ModelSettings from "./components/ModelSettings.vue";
import WindowTitleBar from "./components/WindowTitleBar.vue";
import { taskGroups, taskGroupRows } from "./lib/taskGroups";
import { deletionOrder, useTaskSelection } from "./composables/taskSelection";
import { affectedRecurringTasks, recurrenceLabel } from "./lib/recurrence";
import {
  repeatCompletionsByTask,
  repeatTaskStatuses,
  taskAncestorIds,
} from "../domain/recurrence";
import {
  completedUnscheduledTasksDue,
  isArrangementDone,
  isArrangementPending,
  schedulableTodayTasks,
  unplannedTasksOnDate,
  unscheduledTasksDue,
} from "../domain/operations";
import {
  localDate,
  newTask,
  energyLabels,
  statusLabels,
  importanceLabels,
  type Arrangement,
  type Task,
} from "../domain/model";
const props = defineProps<{ portrait: boolean }>();
const store = useWorkspace();
const view = ref<"today" | "all" | "settings">("today");
const labels = { today: "今日安排", all: "所有任务", settings: "设置" };
const portraitTabs = [
  { id: "today", label: "今日任务", icon: CalendarDays },
  { id: "all", label: "所有任务", icon: ListTodo },
  { id: "settings", label: "设置", icon: Settings },
] as const;
const editor = ref<Task | null>(null);
const detailPage = ref<HTMLElement>();
let editorTrigger: HTMLElement | undefined;
const historyId = ref<string | null>(null);
const historyOpen = computed({
  get: () => historyId.value !== null,
  set: (open) => {
    if (!open) historyId.value = null;
  },
});
const settingsOpen = ref(false);
const settingsError = ref("");
const settingsSaved = ref(false);
const savingSettings = ref(false);
const modelSettingsOpen = ref(false);
const preferences = ref("");
const theme = ref<"light" | "dark" | "system">("system");
const focusId = ref<string | null>(null);
const contextTaskId = ref<string | null>(null);
const sidebarCollapsed = ref(
  localStorage.getItem("xixu-sidebar-collapsed") === "1",
);
const chatCollapsed = ref(
  props.portrait || localStorage.getItem("xixu-chat-collapsed") === "1",
);
const chatWidth = ref<number | null>(
  Number(localStorage.getItem("xixu-chat-width")) || null,
);
watch(sidebarCollapsed, (value) =>
  localStorage.setItem("xixu-sidebar-collapsed", value ? "1" : "0"),
);
watch(chatCollapsed, (value) => {
  if (!props.portrait)
    localStorage.setItem("xixu-chat-collapsed", value ? "1" : "0");
});
watch(chatWidth, (value) => {
  if (value) localStorage.setItem("xixu-chat-width", String(value));
  else localStorage.removeItem("xixu-chat-width");
});
const shellStyle = computed(() => {
  const style: Record<string, string> = {};
  if (sidebarCollapsed.value) style["--sidebar-w"] = "var(--sidebar-collapsed)";
  if (chatWidth.value) style["--chat-w"] = `${chatWidth.value}px`;
  if (chatCollapsed.value) style["--chat-col"] = "48px";
  return style;
});
const search = ref("");
const importanceFilter = ref<Task["importance"] | "all">("all");
const typeFilter = ref<"all" | "single" | "repeated">("all");
const completionFilter = ref<"all" | "done" | "incomplete">("all");
const completionFilterControl = ref<HTMLSelectElement | null>(null);
const {
  managing: selecting,
  count: selectedCount,
  start: startSelection,
  stop: stopSelection,
  toggle: toggleSelection,
  isSelected,
  selectAll: selectAllTasks,
  retain: retainSelection,
  clear: clearSelection,
} = useTaskSelection();
const deleteOpen = ref(false);
const deleting = ref(false);
const deleteError = ref("");
const deleteTargets = ref<Task[]>([]);
const affectedTemplates = computed(() =>
  affectedRecurringTasks(
    store.state.tasks,
    deleteTargets.value.map((task) => task.id),
  ),
);
const changingOccurrences = ref(false);
const date = ref(localDate());
const lastRemoval = ref<{ date: string; taskIds: Set<string> }>();
let removalNoticeTimer: number | undefined;
function clearRemovalNotice() {
  window.clearTimeout(removalNoticeTimer);
  removalNoticeTimer = undefined;
  lastRemoval.value = undefined;
}
let dateRefresh: Promise<void> | undefined;
function refreshDate() {
  const next = localDate();
  if (next === date.value) return;
  dateRefresh ??= store
    .load()
    .then((loaded) => {
      if (!loaded) return;
      date.value = next;
    })
    .finally(() => {
      dateRefresh = undefined;
    });
  return dateRefresh;
}
const dateTimer = setInterval(refreshDate, 30000);
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  document.documentElement.classList.toggle(
    "dark",
    store.state.theme === "dark" ||
      (store.state.theme === "system" && systemTheme.matches),
  );
}
systemTheme.addEventListener("change", applyTheme);
watch(
  () => store.state.theme,
  (value) => {
    localStorage.setItem("xixu-theme", value);
    applyTheme();
  },
);
onBeforeUnmount(() => {
  clearInterval(dateTimer);
  clearRemovalNotice();
  systemTheme.removeEventListener("change", applyTheme);
  window.removeEventListener("focus", refreshDate);
  document.removeEventListener("visibilitychange", refreshDate);
});
onMounted(async () => {
  window.addEventListener("focus", refreshDate);
  document.addEventListener("visibilitychange", refreshDate);
  await store.load();
  applyTheme();
});
const tasksById = computed(
  () => new Map(store.state.tasks.map((task) => [task.id, task])),
);
function matchesCompletionFilter(task: Task) {
  if (completionFilter.value === "all") return true;
  const tasks = tasksById.value;
  const rootId = taskAncestorIds(tasks, task.id).at(-1) ?? task.id;
  const root = tasks.get(rootId) ?? task;
  const done = store.recurrences.get(root.id)
    ? Boolean(repeatStatuses.value.get(root.id)?.undo) ||
      completedTodayIds.value.has(root.id)
    : root.status === "done";
  return done === (completionFilter.value === "done");
}
const visibleTasks = computed(() =>
  store.state.tasks.filter(
    (task) =>
      task.title.includes(search.value) &&
      (importanceFilter.value === "all" ||
        task.importance === importanceFilter.value) &&
      (typeFilter.value === "all" ||
        (typeFilter.value === "repeated") ===
          Boolean(store.recurrences.get(task.id))) &&
      matchesCompletionFilter(task),
  ),
);
const readProgress = computed(() =>
  taskProgressReader(store.state, date.value),
);
const taskRows = computed(() =>
  taskGroupRows(
    taskGroups(visibleTasks.value, (task) => task.id, tasksById.value),
  ).map((row) => {
    const task = row.item;
    const progress = readProgress.value(task);
    const repeat = repeatStatuses.value.get(task.id);
    const recurring = Boolean(store.recurrences.get(task.id));
    const checkbox =
      recurring && !progress.canChange
        ? null
        : {
            date: progress.roundDate,
            checked: progress.done,
            disabled: !progress.canChange,
          };
    return {
      ...row,
      progress,
      repeat,
      doneToday:
        recurring && progress.done && progress.roundDate === date.value,
      doneThisRound: recurring && progress.done,
      checkbox,
      overdue: Boolean(task.expectedDate && task.expectedDate < date.value),
    };
  }),
);
const arrangements = computed(() =>
  store.state.arrangements
    .filter((item) => item.date === date.value)
    .flatMap((item) => {
      const task = tasksById.value.get(item.taskId);
      if (!task) return [];
      const done = isArrangementDone(item, task);
      return done || isArrangementPending(item, task)
        ? [{ ...item, task, done }]
        : [];
    }),
);
const pending = computed(() => arrangements.value.filter((item) => !item.done));
const unplannedToday = computed(() =>
  unplannedTasksOnDate(store.state, date.value),
);
const dueToday = computed(() =>
  props.portrait
    ? unplannedToday.value.filter((task) => task.status !== "done")
    : unscheduledTasksDue(store.state, date.value),
);
const completedDueToday = computed(() =>
  props.portrait
    ? unplannedToday.value.filter((task) => task.status === "done")
    : completedUnscheduledTasksDue(store.state, date.value),
);
const dueTaskIds = computed(
  () => new Set(dueToday.value.map((task) => task.id)),
);
const schedulableTodayIds = computed(
  () =>
    new Set(schedulableTodayTasks(store.state, date.value).map(({ id }) => id)),
);
const schedulingToday = ref(false);
async function setTaskDone(taskId: string, done: boolean, keyboard: boolean) {
  const source = view.value;
  try {
    await store.dispatch({ type: "setTaskDone", taskId, done });
    if (!keyboard) return;
    if (source === "today") {
      await focusStageControl(taskId);
    } else {
      await nextTick();
      if (view.value === source && document.activeElement === document.body)
        completionFilterControl.value?.focus();
    }
  } catch {
    // The workspace displays the failure and reloads the latest data.
  }
}
async function scheduleToday(taskId: string, event: MouseEvent) {
  const source = view.value;
  if (schedulingToday.value || selecting.value) return;
  const trigger = event.currentTarget;
  const fromToday = source === "today";
  schedulingToday.value = true;
  try {
    if (date.value !== localDate()) await refreshDate();
    if (date.value !== localDate() || view.value !== source || selecting.value)
      return;
    const eligible = fromToday ? dueTaskIds.value : schedulableTodayIds.value;
    if (!eligible.has(taskId)) return;
    await store.dispatch({
      type: fromToday && !props.portrait ? "scheduleDueToday" : "scheduleToday",
      taskId,
      date: date.value,
    });
  } catch {
    // The workspace displays the failure and reloads the latest data.
  } finally {
    schedulingToday.value = false;
    if (event.detail === 0) {
      await nextTick();
      if (view.value === source && document.activeElement === document.body) {
        if (trigger instanceof HTMLElement && trigger.isConnected)
          trigger.focus();
        else if (fromToday) await focusStageControl(taskId);
        else
          document
            .querySelector<HTMLElement>(
              `.task-list-row[data-task-id="${CSS.escape(taskId)}"]`,
            )
            ?.focus();
      }
    }
  }
}
async function focusStageControl(taskId: string) {
  await nextTick();
  if (view.value !== "today" || document.activeElement !== document.body)
    return;
  const selector = `[data-stage-task-id="${CSS.escape(taskId)}"]`;
  const exact = document.querySelector<HTMLElement>(
    `.today-plan ${selector}, .today-due ${selector}, details.today-completed[open] ${selector}`,
  );
  const completedSummary = document.querySelector<HTMLElement>(
    "details.today-completed > summary",
  );
  const target =
    (exact?.getClientRects().length ? exact : null) ??
    (completedDueToday.value.some(({ id }) => id === taskId)
      ? completedSummary
      : null) ??
    document.querySelector<HTMLElement>(
      ".today-plan .focused .check, .today-due .check",
    ) ??
    completedSummary ??
    document.querySelector<HTMLElement>(".today-heading h1");
  target?.focus();
}
const todayGroups = computed(() =>
  taskGroups(
    arrangements.value,
    (item) => item.taskId,
    tasksById.value,
    (item) => {
      const ancestors = taskAncestorIds(tasksById.value, item.taskId);
      const source = store.recurrences.get(item.taskId)?.sourceId;
      if (!source) return ancestors;
      if (source === item.taskId) return [];
      return ancestors.slice(0, ancestors.indexOf(source) + 1);
    },
  ).map(({ item, children }) => {
    const subtasks = taskGroupRows(children, 1);
    const ids = new Set([
      item.taskId,
      ...subtasks.map(({ item }) => item.taskId),
    ]);
    return { item, subtasks, ids };
  }),
);
const pendingGroups = computed(() => {
  const groupsByTaskId = new Map(
    todayGroups.value.flatMap((group) =>
      [...group.ids].map((id) => [id, group] as const),
    ),
  );
  const seen = new Set<string>();
  return pending.value.flatMap((anchor) => {
    const group = groupsByTaskId.get(anchor.taskId)!;
    if (seen.has(group.item.taskId)) return [];
    seen.add(group.item.taskId);
    return [{ ...group, anchor }];
  });
});
const completedGroups = computed(() => {
  const open = new Set(pendingGroups.value.map(({ item }) => item.taskId));
  return todayGroups.value.filter(({ item }) => !open.has(item.taskId));
});
const todayCompletedCount = computed(() =>
  completedGroups.value.reduce(
    (count, group) =>
      count + 1 + group.subtasks.filter(({ item }) => item.done).length,
    completedDueToday.value.length,
  ),
);
const repeatStatuses = computed(() =>
  repeatTaskStatuses(store.state, date.value),
);
const completionRecords = computed(() => repeatCompletionsByTask(store.state));
const historyTask = computed(() => tasksById.value.get(historyId.value ?? ""));
const historyRecords = computed(() =>
  [...(completionRecords.value.get(historyId.value ?? "") ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date),
  ),
);
const changingRepeatId = ref<string | null>(null);
async function setRepeatDone(taskId: string, due: string, done: boolean) {
  if (changingRepeatId.value) return;
  changingRepeatId.value = taskId;
  try {
    await store.dispatch({
      type: "setOccurrenceDone",
      taskId,
      date: due,
      done,
    });
  } catch {
    // The workspace reports the error and refreshes the list.
  } finally {
    changingRepeatId.value = null;
  }
}
const completedTodayIds = computed(
  () =>
    new Set(
      arrangements.value
        .filter((item) => item.done && item.recurrence)
        .map((item) => item.taskId),
    ),
);
const focused = computed(
  () =>
    pendingGroups.value.find(
      ({ ids }) => focusId.value && ids.has(focusId.value),
    ) ?? pendingGroups.value[0],
);
const focusedTaskId = computed(() =>
  pending.value.some((item) => item.taskId === focusId.value)
    ? focusId.value
    : (focused.value?.anchor.taskId ?? null),
);
const selectableToday = computed(() => [
  ...pending.value.filter((item) => item.taskId === focusedTaskId.value),
  ...pending.value.filter((item) => item.taskId !== focusedTaskId.value),
]);
const remaining = computed(() =>
  pendingGroups.value.filter((group) => group !== focused.value),
);
const moveNeighbors = computed(() => {
  const groups = pending.value.some((item) => item.recurrence)
    ? pendingGroups.value
    : remaining.value;
  const queue = groups.map(({ anchor }) => anchor);
  return new Map(
    queue.map((item, index) => [
      item.taskId,
      { previous: queue[index - 1]?.taskId, next: queue[index + 1]?.taskId },
    ]),
  );
});
const movingGroups = ref(false);
const manageableItems = computed(() =>
  view.value === "today"
    ? pending.value.map((item) => ({ id: item.taskId }))
    : visibleTasks.value,
);
const pickedToday = computed(() =>
  pending.value.filter((item) => isSelected(item.taskId)),
);
const pickedRepeat = computed(() =>
  pickedToday.value.filter((item) => {
    if (!item.recurrence) return false;
    const source = store.recurrences.get(item.taskId)?.sourceId;
    return !source || source === item.taskId || !isSelected(source);
  }),
);
const pickedOrdinary = computed(() =>
  pickedToday.value.flatMap((item) =>
    item.task && !item.recurrence && !store.recurrences.get(item.taskId)
      ? [item.task]
      : [],
  ),
);
const undoableRemovals = computed(() => {
  const batch = lastRemoval.value;
  if (!batch || batch.date !== date.value) return [];
  return store.state.skippedOccurrences.filter(
    ({ arrangement }) =>
      arrangement.date === batch.date && batch.taskIds.has(arrangement.taskId),
  );
});
const allSelected = computed(
  () =>
    manageableItems.value.length > 0 &&
    manageableItems.value.every((item) => isSelected(item.id)),
);
watch(view, () => {
  stopSelection();
  clearRemovalNotice();
});
watch(date, clearRemovalNotice);
watch(manageableItems, (items) => {
  if (selecting.value) retainSelection(items);
});
watch(pending, (items) => {
  if (!items.some((item) => item.taskId === focusId.value))
    focusId.value = null;
});
const historicalUnfinished = computed(
  () =>
    store.state.arrangements.filter(
      (item) =>
        item.date < date.value &&
        !item.done &&
        !item.recurrence &&
        store.state.tasks.some(
          (task) =>
            task.id === item.taskId &&
            !["done", "abandoned"].includes(task.status),
        ),
    ).length,
);
async function openEditor(task: Task) {
  if (
    props.portrait &&
    !editor.value &&
    document.activeElement instanceof HTMLElement
  )
    editorTrigger = document.activeElement;
  editor.value = JSON.parse(JSON.stringify(task));
  if (props.portrait) {
    await nextTick();
    detailPage.value?.scrollTo(0, 0);
    detailPage.value?.querySelector("h1")?.focus({ preventScroll: true });
  }
}
function edit(task: Task) {
  if (tasksById.value.has(task.id)) contextTaskId.value = task.id;
  void openEditor(task);
}
function addTask() {
  void openEditor(newTask());
}
async function closeEditor() {
  editor.value = null;
  if (!props.portrait) return;
  await nextTick();
  const target = editorTrigger?.getClientRects().length
    ? editorTrigger
    : document.querySelector<HTMLElement>(".portrait-shell .workspace h1");
  target?.focus({ preventScroll: true });
  editorTrigger = undefined;
}
function selectFocus(taskId: string) {
  focusId.value = taskId;
  contextTaskId.value = null;
  void focusStageControl(taskId);
}
function moved(taskId: string, targetTaskId: string) {
  if (focusId.value === taskId || focusId.value === targetTaskId)
    focusId.value = null;
}
async function moveGroups(taskId: string, targetTaskId: string) {
  if (movingGroups.value) return;
  const source = pendingGroups.value.find(
    ({ anchor }) => anchor.taskId === taskId,
  );
  const target = pendingGroups.value.find(
    ({ anchor }) => anchor.taskId === targetTaskId,
  );
  if (!source || !target) return;
  const pendingIds = (ids: Set<string>) =>
    pending.value
      .filter((item) => ids.has(item.taskId))
      .map((item) => item.taskId);
  movingGroups.value = true;
  try {
    await store.dispatch({
      type: "moveTodayGroups",
      date: date.value,
      taskIds: pendingIds(source.ids),
      targetTaskIds: pendingIds(target.ids),
    });
    moved(taskId, targetTaskId);
  } catch {
    // The workspace displays the failure and reloads the latest data.
  } finally {
    movingGroups.value = false;
  }
}
async function skipArrangement(item: Arrangement, focusTaskId?: string) {
  await removeTodayItems([item]);
  if (focusTaskId) await focusStageControl(focusTaskId);
}
function toggleManaging() {
  if (selecting.value) stopSelection();
  else startSelection();
}
function toggleAll() {
  if (allSelected.value) clearSelection();
  else selectAllTasks(manageableItems.value);
}
function openDelete() {
  const selected =
    view.value === "today"
      ? pickedOrdinary.value
      : visibleTasks.value.filter((task) => isSelected(task.id));
  const ids = deletionOrder(
    selected.map((task) => task.id),
    store.state.tasks,
  );
  deleteTargets.value = selected.filter((task) => ids.includes(task.id));
  if (!deleteTargets.value.length) return;
  deleteError.value = "";
  deleteOpen.value = true;
}
async function removeTodayItems(items: Arrangement[]) {
  if (changingOccurrences.value) return;
  changingOccurrences.value = true;
  const actionDate = date.value;
  const taskIds = new Set<string>();
  try {
    for (const item of items) {
      await store.dispatch({
        type: item.recurrence ? "skipOccurrence" : "unschedule",
        taskId: item.taskId,
        date: item.date,
      });
      if (item.recurrence) taskIds.add(item.taskId);
    }
  } catch {
    // The workspace displays errors and reloads the latest data.
  } finally {
    if (taskIds.size && view.value === "today" && date.value === actionDate) {
      clearRemovalNotice();
      lastRemoval.value = { date: actionDate, taskIds };
      removalNoticeTimer = window.setTimeout(clearRemovalNotice, 10_000);
    }
    changingOccurrences.value = false;
  }
}
async function restoreOccurrences() {
  if (changingOccurrences.value) return;
  changingOccurrences.value = true;
  try {
    for (const { arrangement } of [...undoableRemovals.value].reverse()) {
      await store.dispatch({
        type: "restoreOccurrence",
        taskId: arrangement.taskId,
        date: arrangement.date,
      });
      lastRemoval.value?.taskIds.delete(arrangement.taskId);
    }
  } catch {
    // The remaining skipped items remain available for retry.
  } finally {
    if (!undoableRemovals.value.length) clearRemovalNotice();
    changingOccurrences.value = false;
  }
}
async function confirmDelete() {
  if (!deleteTargets.value.length) return;
  deleting.value = true;
  deleteError.value = "";
  let removed = 0;
  try {
    for (const task of [...deleteTargets.value]) {
      await store.dispatch({ type: "deleteTask", id: task.id });
      removed += 1;
    }
    deleteOpen.value = false;
    stopSelection();
  } catch (cause) {
    deleteTargets.value = deleteTargets.value.slice(removed);

    deleteError.value = `已删除 ${removed} 项，其余任务未处理：${String(cause)}`;
  } finally {
    deleting.value = false;
  }
}
function openSettings() {
  preferences.value = store.state.preferences;
  theme.value = store.state.theme;
  settingsError.value = "";
  settingsSaved.value = false;
  settingsOpen.value = true;
}
function selectView(tab: (typeof portraitTabs)[number]["id"]) {
  if (tab === view.value) return;
  if (tab === "settings" && !settingsOpen.value) openSettings();
  view.value = tab;
}
async function saveSettings() {
  savingSettings.value = true;
  settingsError.value = "";
  settingsSaved.value = false;
  try {
    await store.dispatch({
      type: "settings",
      preferences: preferences.value,
      theme: theme.value,
    });
    if (!props.portrait) settingsOpen.value = false;
    settingsSaved.value = true;
  } catch (cause) {
    settingsError.value = `保存设置失败：${String(cause)}`;
  } finally {
    savingSettings.value = false;
  }
}
async function energy(event: Event) {
  try {
    await store.dispatch({
      type: "energy",
      value:
        ((event.target as HTMLSelectElement)
          .value as (typeof energyLabels)[number]) || null,
    });
  } catch {}
}
</script>
<template>
  <WindowTitleBar />
  <div v-if="!store.ready" class="loading">
    <Leaf :size="30" />
    <h1>息序</h1>
    <p v-if="store.error" role="alert">{{ store.error }}</p>
    <p v-else>正在打开本地工作台…</p>
    <Button v-if="store.error" @click="store.load">重试打开</Button>
  </div>
  <div
    v-else
    :class="portrait ? 'portrait-shell' : 'app-shell'"
    :style="portrait ? undefined : shellStyle"
  >
    <aside
      v-if="!portrait"
      class="sidebar"
      :class="{ collapsed: sidebarCollapsed }"
    >
      <div class="brand">
        <Sun :size="34" :stroke-width="1.3" />
        <div v-if="!sidebarCollapsed">
          <strong>息序</strong><small>小步前行 · 从容生长</small>
        </div>
      </div>
      <Button
        variant="outline"
        class="new-task"
        :aria-label="sidebarCollapsed ? '记下一件事' : undefined"
        :title="sidebarCollapsed ? '记下一件事' : undefined"
        @click="addTask"
        ><Plus :size="16" /><span v-if="!sidebarCollapsed"
          >记下一件事</span
        ></Button
      >
      <nav aria-label="主导航">
        <button
          :class="{ active: view === 'today' }"
          :aria-current="view === 'today' ? 'page' : undefined"
          :aria-label="sidebarCollapsed ? '今日安排' : undefined"
          :title="sidebarCollapsed ? '今日安排' : undefined"
          @click="view = 'today'"
        >
          <Sun :size="18" /><span v-if="!sidebarCollapsed"
            >今日安排<span>{{ arrangements.length }}</span></span
          ></button
        ><button
          :class="{ active: view === 'all' }"
          :aria-current="view === 'all' ? 'page' : undefined"
          :aria-label="sidebarCollapsed ? '所有任务' : undefined"
          :title="sidebarCollapsed ? '所有任务' : undefined"
          @click="view = 'all'"
        >
          <ListTodo :size="18" /><span v-if="!sidebarCollapsed"
            >所有任务<span>{{ store.state.tasks.length }}</span></span
          >
        </button>
      </nav>
      <div class="sidebar-bottom">
        <p v-if="!sidebarCollapsed" class="quiet-note">
          <Leaf :size="24" />不必把所有事情，<br />都放进今天。
        </p>
        <button
          class="profile"
          :aria-label="sidebarCollapsed ? '我的空间 本地保存' : undefined"
          :title="sidebarCollapsed ? '我的空间' : undefined"
          @click="openSettings"
        >
          <span class="avatar">息</span
          ><span v-if="!sidebarCollapsed">我的空间<small>本地保存</small></span
          ><Settings v-if="!sidebarCollapsed" :size="18" />
        </button>
        <button
          class="collapse-toggle"
          :aria-label="sidebarCollapsed ? '展开导航' : '收起导航'"
          :aria-expanded="!sidebarCollapsed"
          @click="sidebarCollapsed = !sidebarCollapsed"
        >
          <PanelLeftOpen v-if="sidebarCollapsed" :size="17" />
          <PanelLeftClose v-else :size="17" />
        </button>
      </div>
    </aside>
    <main
      v-show="!portrait || !editor"
      class="workspace"
      :class="`view-${view}`"
    >
      <header v-if="!portrait" class="topbar">
        <span>我的空间 <span class="separator">›</span> {{ labels[view] }}</span
        ><span class="prototype-label">交互原型</span>
      </header>
      <div v-if="store.error" role="alert" class="error-banner">
        {{ store.error }}<button @click="store.error = ''">关闭提示</button>
      </div>
      <div class="main-scroll">
        <template v-if="view === 'today'">
          <header v-if="portrait" class="page-heading today-heading">
            <h1 tabindex="-1">今日任务</h1>
            <label
              class="energy-pill"
              :data-energy="store.state.energy.value || 'unset'"
            >
              <span aria-hidden="true" class="energy-dot"></span>
              <select
                id="energy"
                aria-label="此刻的能量"
                :value="store.state.energy.value || ''"
                @change="energy"
              >
                <option value="">尚未说明</option>
                <option v-for="value in energyLabels" :key="value">
                  {{ value }}
                </option>
              </select>
              <ChevronDown :size="13" aria-hidden="true" />
            </label>
          </header>
          <header v-else class="page-heading today-heading">
            <div>
              <p class="date">
                {{
                  new Date(date + "T12:00:00").toLocaleDateString("zh-CN", {
                    month: "long",
                    day: "numeric",
                    weekday: "long",
                  })
                }}
              </p>
              <h1 tabindex="-1">今天，留一点余地。</h1>
              <p class="subtitle">把重要的事往前推，也给自己一点空间。</p>
            </div>
            <div class="page-actions">
              <ManageToggle
                v-if="pending.length || selecting"
                :active="selecting"
                @toggle="toggleManaging"
              />
              <div class="day-stamp">
                {{ date.slice(-2)
                }}<small>{{
                  new Date(date + "T12:00:00")
                    .toLocaleDateString("en", { month: "long" })
                    .toUpperCase()
                }}</small>
              </div>
            </div>
          </header>
          <section v-if="!portrait" class="energy">
            <Sun :size="26" :stroke-width="1.5" />
            <div>
              <label for="energy" class="eyebrow">此刻的能量</label
              ><select
                id="energy"
                :value="store.state.energy.value || ''"
                @change="energy"
              >
                <option value="">尚未说明</option>
                <option v-for="value in energyLabels" :key="value">
                  {{ value }}
                </option>
              </select>
            </div>
            <span class="energy-caption">按自己的节奏，稳稳向前。</span>
          </section>
          <div
            class="section-heading"
            :class="{ 'portrait-section-heading': portrait }"
          >
            <h2>{{ portrait ? "待推进" : "今日安排" }}</h2>
            <div v-if="portrait" class="page-actions">
              <ManageToggle
                v-if="pending.length || selecting"
                :active="selecting"
                @toggle="toggleManaging"
              />
              <Button
                v-if="
                  !selecting &&
                  (arrangements.length ||
                    dueToday.length ||
                    todayCompletedCount)
                "
                variant="ghost"
                class="today-add"
                aria-label="添加任务"
                title="添加任务"
                @click="addTask"
                ><Plus :size="20"
              /></Button>
            </div>
            <span v-else-if="pending.length && !selecting" class="muted"
              >{{ pending.length }} 项待推进</span
            >
          </div>
          <ManageBar
            v-if="selecting"
            :count="selectedCount"
            :total="pending.length"
            :all-selected="allSelected"
            @toggle-all="toggleAll"
          >
            <template #actions>
              <Button
                v-if="pickedRepeat.length"
                variant="outline"
                :disabled="changingOccurrences"
                @click="removeTodayItems(pickedRepeat)"
                >跳过 {{ pickedRepeat.length }} 项重复安排</Button
              >
              <Button
                v-if="pickedOrdinary.length"
                variant="destructive"
                :disabled="changingOccurrences"
                @click="openDelete"
                >删除 {{ pickedOrdinary.length }} 项普通任务</Button
              >
            </template>
          </ManageBar>
          <div v-if="undoableRemovals.length" class="notice recurrence-undo">
            <span role="status"
              >已从今天移除 {{ undoableRemovals.length }} 项重复安排</span
            >
            <Button
              variant="ghost"
              :disabled="changingOccurrences"
              @click="restoreOccurrences"
              >撤销</Button
            >
          </div>
          <div
            v-if="
              !arrangements.length && !dueToday.length && !todayCompletedCount
            "
            class="empty-state"
          >
            <Sun :size="28" />
            <h2>给今天一个开始</h2>
            <p>
              {{
                portrait
                  ? "新建任务后，可以在所有任务里安排到今天。"
                  : "记下一件事，再把它安排到今天。也可以在右侧试着生成安排。"
              }}
            </p>
            <Button variant="outline" @click="addTask"
              ><Plus :size="16" />记下一件事</Button
            >
          </div>
          <div v-else-if="selecting" class="today-plan selecting">
            <TaskCard
              v-for="item in selectableToday"
              :key="item.taskId"
              :task="item.task"
              :arrangement="item"
              :portrait="portrait"
              :read-progress="readProgress"
              selectable
              :selected="isSelected(item.taskId)"
              @select="toggleSelection"
            />
          </div>
          <div v-else-if="arrangements.length" class="today-plan">
            <TaskCard
              v-if="focused"
              :key="focused.item.taskId"
              :task="focused.item.task"
              :arrangement="focused.item"
              :portrait="portrait"
              :read-progress="readProgress"
              :subtasks="focused.subtasks"
              :focused-task-id="focusedTaskId"
              :due-task-ids="dueTaskIds"
              :move-task-id="focused.anchor.taskId"
              :moving-group="movingGroups"
              :previous-task-id="
                moveNeighbors.get(focused.anchor.taskId)?.previous
              "
              :next-task-id="moveNeighbors.get(focused.anchor.taskId)?.next"
              focus
              @edit="edit"
              @skip="skipArrangement"
              @move-group="moveGroups"
              @focus-task="selectFocus"
              @focus-stage="focusStageControl"
              @moved="moved"
            />
            <p v-else class="today-finished" role="status">
              <CircleCheck :size="18" />
              {{
                portrait
                  ? "待推进的任务已完成"
                  : dueToday.length
                    ? `已安排的事项均已完成，另有 ${dueToday.length} 项预计今天完成`
                    : "今日安排已全部完成"
              }}
            </p>
            <section
              v-if="remaining.length"
              :aria-labelledby="portrait ? undefined : 'remaining-heading'"
              :aria-label="portrait ? '其余待推进' : undefined"
            >
              <div v-if="!portrait" class="remaining-heading">
                <h3 id="remaining-heading">其余待推进</h3>
                <span class="muted rest-hint"
                  ><Coffee :size="14" />需要时歇一会儿</span
                >
              </div>
              <TaskCard
                v-for="{ item, subtasks, anchor } in remaining"
                :key="item.taskId"
                :task="item.task"
                :arrangement="item"
                :portrait="portrait"
                :read-progress="readProgress"
                :subtasks="subtasks"
                :due-task-ids="dueTaskIds"
                :move-task-id="anchor.taskId"
                :moving-group="movingGroups"
                :previous-task-id="moveNeighbors.get(anchor.taskId)?.previous"
                :next-task-id="moveNeighbors.get(anchor.taskId)?.next"
                @edit="edit"
                @skip="skipArrangement"
                @move-group="moveGroups"
                @focus-task="selectFocus"
                @focus-stage="focusStageControl"
                @moved="moved"
              />
            </section>
          </div>
          <p v-else-if="portrait" class="muted">还没有排入今天的任务。</p>
          <section
            v-if="dueToday.length && !selecting"
            class="today-due"
            aria-labelledby="due-today-heading"
          >
            <div
              class="remaining-heading"
              :class="{ 'portrait-section-heading': portrait }"
            >
              <h2 v-if="portrait" id="due-today-heading">近期任务</h2>
              <h3 v-else id="due-today-heading">预计今天完成</h3>
            </div>
            <ul>
              <li v-for="task in dueToday" :key="task.id">
                <button
                  class="check"
                  type="button"
                  :aria-label="`完成任务：${task.title}`"
                  :aria-pressed="false"
                  :data-stage-task-id="task.id"
                  @click="setTaskDone(task.id, true, $event.detail === 0)"
                >
                  <Square :size="17" />
                </button>
                <div>
                  <button class="task-name" type="button" @click="edit(task)">
                    {{ task.title }}
                  </button>
                  <small v-if="portrait" class="muted recent-task-dates">
                    {{
                      task.expectedDate === date
                        ? "预计今天完成"
                        : task.startDate === date
                          ? "预计今天开始"
                          : `${task.startDate} → ${task.expectedDate}`
                    }}
                  </small>
                  <TaskProgressBar
                    v-if="task.progressEnabled"
                    :progress="readProgress(task)"
                  />
                </div>
                <Button
                  variant="ghost"
                  :disabled="schedulingToday"
                  :aria-label="`安排到今天：${task.title}`"
                  @click="scheduleToday(task.id, $event)"
                  >安排到今天</Button
                >
              </li>
            </ul>
          </section>
          <details
            v-if="(portrait || todayCompletedCount) && !selecting"
            class="today-completed"
          >
            <summary>
              今日已完成 <span>{{ todayCompletedCount }} 项</span>
              <ChevronDown v-if="portrait" :size="20" aria-hidden="true" />
            </summary>
            <p
              v-if="portrait && !todayCompletedCount"
              class="muted completed-empty"
            >
              今天还没有完成的任务。
            </p>
            <TaskCard
              v-for="{ item, subtasks } in completedGroups"
              :key="item.taskId"
              :task="item.task"
              :arrangement="item"
              :portrait="portrait"
              :read-progress="readProgress"
              :subtasks="subtasks"
              :due-task-ids="dueTaskIds"
              @edit="edit"
              @focus-stage="focusStageControl"
            />
            <ul v-if="completedDueToday.length" class="today-completed-tasks">
              <li v-for="task in completedDueToday" :key="task.id">
                <button
                  class="check"
                  type="button"
                  :disabled="!readProgress(task).canChange"
                  :aria-label="`恢复任务：${task.title}`"
                  :aria-pressed="true"
                  :data-stage-task-id="task.id"
                  @click="setTaskDone(task.id, false, $event.detail === 0)"
                >
                  <Check :size="17" />
                </button>
                <div>
                  <button class="task-name" type="button" @click="edit(task)">
                    {{ task.title }}
                  </button>
                  <TaskProgressBar
                    v-if="task.progressEnabled"
                    :progress="readProgress(task)"
                  />
                </div>
              </li>
            </ul>
          </details>
          <p v-if="historicalUnfinished" class="notice today-notice">
            有
            {{ historicalUnfinished }}
            项历史安排尚未完成，已纳入分析上下文。可以重新判断推进日期与价值。
          </p>
        </template>
        <template v-else-if="view === 'all'"
          ><header class="page-heading">
            <div class="page-heading-copy">
              <p v-if="!portrait" class="date">我的任务总览</p>
              <h1 tabindex="-1">所有任务</h1>
              <p v-if="!portrait" class="subtitle">
                想做的事先记下来，留给合适的时候。
              </p>
            </div>
            <div class="page-actions">
              <Button v-if="!selecting" variant="outline" @click="addTask"
                ><Plus :size="15" />添加任务</Button
              >
              <ManageToggle
                v-if="selecting || visibleTasks.length"
                :active="selecting"
                @toggle="toggleManaging"
              />
            </div>
          </header>
          <div class="task-list-filters">
            <select
              v-model="typeFilter"
              class="task-list-filter"
              aria-label="按任务类型筛选"
            >
              <option value="all">全部类型</option>
              <option value="single">一次性</option>
              <option value="repeated">重复</option>
            </select>
            <select
              v-model="importanceFilter"
              class="importance-filter task-list-filter"
              aria-label="按重要性筛选"
            >
              <option value="all">重要性不限</option>
              <option
                v-for="(label, value) in importanceLabels"
                :key="value"
                :value="value"
              >
                重要性 · {{ label }}
              </option>
              <option :value="null">未设置重要性</option>
            </select>
            <select
              v-model="completionFilter"
              class="task-list-filter"
              ref="completionFilterControl"
              aria-label="按完成状态筛选"
            >
              <option value="all">全部状态</option>
              <option value="done">已完成</option>
              <option value="incomplete">未完成</option>
            </select>
            <label class="search"
              ><Search :size="15" /><input
                v-model="search"
                placeholder="搜索任务"
                aria-label="搜索任务"
            /></label>
          </div>
          <ManageBar
            v-if="selecting"
            :count="selectedCount"
            :total="visibleTasks.length"
            :all-selected="allSelected"
            @toggle-all="toggleAll"
            @remove="openDelete"
          />
          <div v-else class="list-heading">
            <span>任务</span><span>{{ visibleTasks.length }} 项</span>
          </div>
          <div
            v-for="{
              item: task,
              depth,
              repeat,
              checkbox,
              progress,
              doneToday,
              doneThisRound,
              overdue,
            } in taskRows"
            :key="task.id"
            class="task-list-item"
            :class="{ 'is-nested': depth > 0 }"
            :style="{ '--task-indent': `${Math.min(depth, 4) * 16}px` }"
          >
            <button
              v-if="!selecting && checkbox"
              type="button"
              class="check task-list-check"
              role="checkbox"
              :aria-checked="checkbox.checked"
              :disabled="checkbox.disabled"
              :aria-disabled="
                checkbox.date ? Boolean(changingRepeatId) : undefined
              "
              :aria-label="`${task.title}的${checkbox.date ? '本轮' : '整体'}完成状态`"
              :title="
                checkbox.date
                  ? `${checkbox.checked ? '撤销完成' : repeat?.overdue ? '补完成' : '完成'} · ${checkbox.date}`
                  : undefined
              "
              @click="
                checkbox.date
                  ? setRepeatDone(task.id, checkbox.date, !checkbox.checked)
                  : setTaskDone(task.id, !checkbox.checked, $event.detail === 0)
              "
            >
              <SquareCheck
                v-if="checkbox.checked"
                :size="17"
                aria-hidden="true"
              />
              <Square v-else :size="17" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="task-list-row"
              :class="{ selected: selecting && isSelected(task.id) }"
              :data-task-id="task.id"
              :aria-pressed="selecting ? isSelected(task.id) : undefined"
              :aria-description="
                depth && task.parentId
                  ? `所属任务 · ${tasksById.get(task.parentId)?.title}`
                  : undefined
              "
              @click="selecting ? toggleSelection(task.id) : edit(task)"
            >
              <span
                v-if="selecting"
                class="select-box"
                :class="{ checked: isSelected(task.id) }"
                ><Check v-if="isSelected(task.id)" :size="12"
              /></span>
              <template v-else-if="!checkbox">
                <CirclePause
                  v-if="store.isRecurrenceStopped(task.id)"
                  class="recurrence-stopped-icon"
                  :size="17"
                  aria-hidden="true"
                />
                <CircleCheck
                  v-else-if="
                    doneToday ||
                    doneThisRound ||
                    (task.status === 'done' && !store.recurrences.get(task.id))
                  "
                  :size="17"
                />
                <span
                  v-else-if="store.recurrences.has(task.id)"
                  class="list-dot"
                  aria-hidden="true"
                ></span>
              </template>
              <span class="list-task-name">
                <span class="task-title-line">
                  <span>{{ task.title }}</span>
                  <span
                    v-if="store.recurrences.get(task.id)"
                    class="recurrence-tag"
                  >
                    <Repeat2 :size="12" aria-hidden="true" />重复
                  </span>
                </span>
                <small
                  v-if="task.parentId && !depth && tasksById.has(task.parentId)"
                >
                  所属任务 · {{ tasksById.get(task.parentId)?.title }}
                </small>
                <small
                  v-if="store.recurrences.get(task.id)"
                  class="list-repeat-rule"
                  >{{
                    recurrenceLabel(store.recurrences.get(task.id)!.rule)
                  }}</small
                >
                <TaskProgressBar
                  v-if="task.progressEnabled"
                  :progress="progress"
                />
              </span>
              <span class="list-task-details">
                <span
                  v-if="task.importance"
                  class="task-importance"
                  :class="{
                    'task-importance-high': task.importance === 'high',
                  }"
                >
                  重要性 · {{ importanceLabels[task.importance] }}
                </span>
                <small
                  v-if="
                    task.status === 'done' && !store.recurrences.get(task.id)
                  "
                  >{{ statusLabels.done }}</small
                >
                <template v-else-if="store.recurrences.get(task.id)">
                  <small v-if="doneToday">今日已完成</small>
                  <small v-else-if="doneThisRound">
                    本轮已完成
                    <time
                      v-if="task.progressEnabled && progress.roundDate"
                      :datetime="progress.roundDate"
                      >{{ progress.roundDate }}</time
                    >
                  </small>
                  <small v-if="store.isRecurrenceStopped(task.id)"
                    >已停止</small
                  >
                  <small
                    v-else-if="repeat?.target"
                    :class="{ 'repeat-overdue': repeat.overdue }"
                  >
                    {{
                      repeat.overdue
                        ? "逾期"
                        : repeat.target === date
                          ? "今日"
                          : "下次"
                    }}
                    <time :datetime="repeat.target">{{ repeat.target }}</time>
                  </small>
                  <small v-else-if="repeat">重复已结束</small>
                  <small v-else-if="!doneToday && !doneThisRound">
                    随所属任务
                    <time
                      v-if="
                        task.progressEnabled &&
                        progress.roundDate &&
                        progress.roundDate < date
                      "
                      :datetime="progress.roundDate"
                      >{{ progress.roundDate }}</time
                    >
                  </small>
                </template>
                <small v-else-if="task.status === 'abandoned'">主动放弃</small>
                <small
                  v-else-if="
                    store.state.arrangements.some(
                      (a) => a.taskId === task.id && a.date === date,
                    )
                  "
                  >今日</small
                >
                <small v-else-if="task.expectedDate">
                  <template v-if="!task.startDate">预计完成 </template>
                  <span
                    :class="{ 'overdue-date': overdue }"
                    :title="overdue ? '逾期' : undefined"
                  >
                    <span v-if="overdue" class="sr-only">逾期 · </span>
                    <template v-if="task.startDate"
                      >{{ task.startDate }} →
                    </template>
                    <time :datetime="task.expectedDate">{{
                      task.expectedDate
                    }}</time>
                  </span>
                </small>
                <small v-else>{{
                  task.startDate
                    ? `预计开始 ${task.startDate}`
                    : statusLabels[task.status]
                }}</small>
              </span>
            </button>
            <Button
              v-if="!selecting && repeat"
              class="repeat-history-action"
              type="button"
              variant="ghost"
              :aria-label="`查看${task.title}的完成记录`"
              @click="historyId = task.id"
              >完成 {{ repeat.completionCount }} 次</Button
            >
            <Button
              v-if="!selecting && schedulableTodayIds.has(task.id)"
              class="schedule-today-action"
              variant="outline"
              type="button"
              :disabled="schedulingToday"
              :aria-label="`安排到今天：${task.title}`"
              @click="scheduleToday(task.id, $event)"
              >安排到今天</Button
            >
          </div>
          <p v-if="!visibleTasks.length" class="empty-state">
            {{
              search ||
              importanceFilter !== "all" ||
              typeFilter !== "all" ||
              completionFilter !== "all"
                ? "没有匹配的任务。"
                : "这里还没有任务记录。"
            }}
          </p>
        </template>
        <template v-else>
          <header class="page-heading"><h1>设置</h1></header>
          <div class="settings-sections">
            <section aria-labelledby="appearance-heading">
              <h2 id="appearance-heading">工作台</h2>
              <form
                class="task-form settings-form"
                @submit.prevent="saveSettings"
                @input="settingsSaved = false"
              >
                <label
                  >主题<select v-model="theme">
                    <option value="system">跟随系统</option>
                    <option value="light">浅色</option>
                    <option value="dark">深色</option>
                  </select></label
                >
                <label
                  >明确偏好<textarea
                    v-model="preferences"
                    rows="4"
                    placeholder="例如，上午适合专注，晚上留出休息时间。"
                  />
                </label>
                <p v-if="settingsError" role="alert" class="error">
                  {{ settingsError }}
                </p>
                <div class="settings-save">
                  <Button type="submit" :disabled="savingSettings">{{
                    savingSettings ? "正在保存…" : "保存设置"
                  }}</Button>
                  <p v-if="settingsSaved" class="muted" role="status">
                    已保存到本机
                  </p>
                </div>
              </form>
            </section>
            <section aria-labelledby="model-heading">
              <h2 id="model-heading">模型服务</h2>
              <button
                type="button"
                class="model-settings-row"
                @click="modelSettingsOpen = true"
              >
                <MonitorCog :size="21" aria-hidden="true" />
                <span>模型设置<small>服务地址、模型与 API Key</small></span>
                <ChevronRight :size="18" aria-hidden="true" />
              </button>
            </section>
          </div>
        </template>
      </div>
    </main>
    <nav
      v-if="portrait"
      v-show="!editor"
      class="bottom-nav"
      aria-label="主导航"
    >
      <button
        v-for="tab in portraitTabs"
        :key="tab.id"
        type="button"
        :aria-current="view === tab.id ? 'page' : undefined"
        @click="selectView(tab.id)"
      >
        <span class="bottom-nav-item"
          ><component :is="tab.icon" :size="23" aria-hidden="true" />{{
            tab.label
          }}</span
        >
      </button>
    </nav>
    <AgentLauncher
      v-if="portrait"
      v-show="!editor && view !== 'settings'"
      @open="chatCollapsed = false"
    />
    <ChatPanel
      v-model:collapsed="chatCollapsed"
      :portrait="portrait"
      :focused-id="contextTaskId ?? focusedTaskId"
      @resize="chatWidth = $event"
    />
    <Modal
      v-model:open="deleteOpen"
      :title="
        deleteTargets.length === 1 && store.recurrences.get(deleteTargets[0].id)
          ? '删除重复任务'
          : '删除任务'
      "
      description="任务、全部子任务、相关安排及完成记录将被删除，且无法恢复。"
      ><div class="delete-summary">
        <p class="manage-count">
          将删除以下 <strong>{{ deleteTargets.length }}</strong> 项任务
        </p>
        <ul class="delete-list">
          <li v-for="task in deleteTargets.slice(0, 5)" :key="task.id">
            {{ task.title }}
          </li>
        </ul>
        <p v-if="deleteTargets.length > 5" class="muted">
          以及另外 {{ deleteTargets.length - 5 }} 项
        </p>
        <div v-if="affectedTemplates.length" class="notice">
          <p>以下重复任务及其全部完成记录将被删除。</p>
          <ul class="delete-list">
            <li v-for="task in affectedTemplates" :key="task.id">
              {{ task.title }}
            </li>
          </ul>
        </div>
      </div>
      <p v-if="deleteError" role="alert" class="error">{{ deleteError }}</p>
      <div class="form-actions confirm-actions">
        <Button variant="ghost" @click="deleteOpen = false">取消</Button>
        <Button
          variant="destructive"
          :disabled="deleting || !deleteTargets.length"
          @click="confirmDelete"
          >{{
            deleting ? "正在删除…" : `删除 ${deleteTargets.length} 项`
          }}</Button
        >
      </div>
    </Modal>
    <Modal
      v-if="historyTask"
      v-model:open="historyOpen"
      title="完成记录"
      :description="historyTask.title"
    >
      <p v-if="!historyRecords.length" class="muted">还没有完成记录。</p>
      <ul v-else class="repeat-completion-dates">
        <li v-for="record in historyRecords" :key="record.date">
          <time :datetime="record.date">{{ record.date }}</time>
          <template v-if="record.date !== record.completedOn">
            安排 ·
            <time :datetime="record.completedOn">{{ record.completedOn }}</time>
            勾选完成
          </template>
        </li>
      </ul>
    </Modal>
    <component
      v-if="editor"
      :is="portrait ? 'main' : 'div'"
      ref="detailPage"
      :class="portrait ? 'detail-page' : 'editor-host'"
    >
      <header v-if="portrait" class="detail-header">
        <button
          type="button"
          class="icon-button"
          aria-label="返回任务列表"
          @click="closeEditor"
        >
          <ArrowLeft :size="22" aria-hidden="true" />
        </button>
        <h1 tabindex="-1">
          {{
            tasksById.has(editor.id)
              ? "任务详情"
              : editor.parentId
                ? "添加子任务"
                : "记下一件事"
          }}
        </h1>
      </header>
      <TaskEditor
        :key="editor.id"
        :task="editor"
        :date="date"
        :portrait="portrait"
        @edit="edit"
        @close="closeEditor"
      />
    </component>
    <ModelSettings v-if="portrait" v-model:open="modelSettingsOpen" />
    <Modal
      v-else
      v-model:open="settingsOpen"
      title="工作台设置"
      description="主题和明确偏好会保存在本机。"
      ><form class="task-form" @submit.prevent="saveSettings">
        <label
          >主题<select v-model="theme">
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select></label
        ><label
          >明确偏好<textarea
            v-model="preferences"
            rows="5"
            placeholder="例如，上午适合专注，晚上留出休息时间。"
          />
        </label>
        <p v-if="settingsError" role="alert" class="notice error">
          {{ settingsError }}
        </p>
        <p class="notice">模型凭据仅保存在本机，任务与对话不会离开本机。</p>
        <Button type="submit">保存设置</Button>
      </form></Modal
    >
  </div>
</template>
