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
  Search,
  Check,
  Square,
  SquareCheck,
  Repeat2,
} from "lucide-vue-next";
import { DropdownMenuItem } from "reka-ui";
import { useWorkspace } from "./stores/workspace";
import Button from "./components/ui/button/Button.vue";
import Modal from "./components/Modal.vue";
import ManageBar from "./components/ManageBar.vue";
import ManageToggle from "./components/ManageToggle.vue";
import TaskEditor from "./components/TaskEditor.vue";
import TaskCard from "./components/TaskCard.vue";
import TaskProgress from "./components/TaskProgress.vue";
import TaskBranch from "./components/TaskBranch.vue";
import TaskDates from "./components/TaskDates.vue";
import TaskImportanceBadge from "./components/TaskImportanceBadge.vue";
import TaskMenu from "./components/TaskMenu.vue";
import UnplannedTaskCard from "./components/UnplannedTaskCard.vue";
import { taskProgressReader } from "../domain/progress";
import ChatPanel from "./components/ChatPanel.vue";
import AgentLauncher from "./components/AgentLauncher.vue";
import ModelSettings from "./components/ModelSettings.vue";
import WindowTitleBar from "./components/WindowTitleBar.vue";
import { taskGroups, taskGroupRows } from "./lib/taskGroups";
import { deletionOrder, useTaskSelection } from "./composables/taskSelection";
import { useTaskDrag } from "./composables/taskDrag";
import { affectedRecurringTasks, recurrenceLabel } from "./lib/recurrence";
import {
  repeatCompletionsByTask,
  repeatTaskStatuses,
  taskAncestorIds,
} from "../domain/recurrence";
import {
  isArrangementDone,
  deferredTaskIds,
  schedulableTodayTasks,
  unplannedTasksOnDate,
} from "../domain/operations";
import {
  localDate,
  newTask,
  energyLabels,
  isTaskDone,
  importanceLabels,
  type Arrangement,
  type Task,
  type ProgressStage,
} from "../domain/model";
const store = useWorkspace();
const view = ref<"today" | "all" | "settings">("today");
const tabs = [
  { id: "today", label: "今日任务", icon: CalendarDays },
  { id: "all", label: "所有任务", icon: ListTodo },
  { id: "settings", label: "设置", icon: Settings },
] as const;
const editor = ref<Task | null>(null);
const detailPage = ref<HTMLElement>();
let editorTrigger: HTMLElement | undefined;
const historyId = ref<string | null>(null);
const historyOpen = ref(false);
const settingsError = ref("");
const settingsSaved = ref(false);
const savingSettings = ref(false);
const modelSettingsOpen = ref(false);
let settingsInitialized = false;
const preferences = ref("");
const theme = ref<"light" | "dark" | "system">("system");
const focusId = ref<string | null>(null);
const contextTaskId = ref<string | null>(null);
const chatOpen = ref(false);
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
const menuDeletion = ref<{ id: string; parentId: string | null }>();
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
    : isTaskDone(root);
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
const taskListGroups = computed(() =>
  taskGroups(visibleTasks.value, (task) => task.id, tasksById.value).map(
    (group) => ({
      id: group.item.id,
      rows: taskGroupRows([group]).map((row) => {
        const task = row.item;
        const progress = readProgress.value(task);
        const repeat = repeatStatuses.value.get(task.id);
        const recurrence = store.recurrences.get(task.id);
        const checkbox =
          recurrence && !progress.canChange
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
          recurrence,
          doneToday: Boolean(
            recurrence && progress.done && progress.roundDate === date.value,
          ),
          doneThisRound: Boolean(recurrence && progress.done),
          checkbox,
        };
      }),
    }),
  ),
);
const arrangements = computed(() =>
  store.state.arrangements
    .filter((item) => item.date === date.value)
    .flatMap((item) => {
      const task = tasksById.value.get(item.taskId);
      if (!task) return [];
      const done = isArrangementDone(item, task);
      return [{ ...item, task, done }];
    }),
);
const pending = computed(() => arrangements.value.filter((item) => !item.done));
const pendingIds = computed(
  () => new Set(pending.value.map((item) => item.taskId)),
);
const arrangedTodayIds = computed(
  () => new Set(arrangements.value.map((item) => item.taskId)),
);
const deferredIds = computed(() => deferredTaskIds(store.state, date.value));
const unplannedToday = computed(() => {
  const ids = new Set(
    unplannedTasksOnDate(store.state, date.value).map((task) => task.id),
  );
  return store.state.tasks.filter(
    (task) => ids.has(task.id) || deferredIds.value.has(task.id),
  );
});
const recentTasks = computed(() =>
  unplannedToday.value.filter((task) => !isTaskDone(task)),
);
const completedRecentTasks = computed(() =>
  unplannedToday.value.filter((task) => isTaskDone(task)),
);
const unplannedTodayIds = computed(
  () => new Set(unplannedToday.value.map(({ id }) => id)),
);
const unplannedCardChildren = computed(() => {
  const excluded = new Set([
    ...unplannedTodayIds.value,
    ...arrangedTodayIds.value,
  ]);
  for (const { arrangement } of store.state.skippedOccurrences)
    if (arrangement.date === date.value) excluded.add(arrangement.taskId);
  const children = new Map<string, Task[]>();
  for (const task of store.state.tasks) {
    if (
      !task.parentId ||
      !unplannedTodayIds.value.has(task.parentId) ||
      excluded.has(task.id)
    )
      continue;
    const siblings = children.get(task.parentId) ?? [];
    siblings.push(task);
    children.set(task.parentId, siblings);
  }
  return children;
});
const recentTaskIds = computed(
  () => new Set(recentTasks.value.map((task) => task.id)),
);
const schedulableTodayIds = computed(
  () =>
    new Set(schedulableTodayTasks(store.state, date.value).map(({ id }) => id)),
);
const transferring = ref(false);
const transferNotice = ref("");
const {
  dragging,
  begin: beginTaskDrag,
  cancel: cancelTaskDrag,
} = useTaskDrag((id, target) => void transferTask(id, target));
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
async function transferTask(taskId: string, target: "pending" | "recent") {
  const source = view.value;
  if (transferring.value || selecting.value) return;
  transferring.value = true;
  try {
    if (date.value !== localDate()) await refreshDate();
    if (date.value !== localDate() || view.value !== source || selecting.value)
      return;
    if (
      target === "recent"
        ? !pendingIds.value.has(taskId)
        : source === "today"
          ? !recentTaskIds.value.has(taskId)
          : !schedulableTodayIds.value.has(taskId) &&
            !deferredIds.value.has(taskId)
    )
      return;
    await store.dispatch({
      type: target === "pending" ? "scheduleToday" : "deferToday",
      taskId,
      date: date.value,
    });
    transferNotice.value =
      target === "pending" ? "已加入待推进" : "已移到近期任务";
    if (source === "today") await focusStageControl(taskId);
  } catch {
    // The workspace displays the failure and reloads the latest data.
  } finally {
    transferring.value = false;
  }
}
async function setProgress(taskId: string, stage: ProgressStage, due?: string) {
  const source = view.value;
  try {
    await store.dispatch({
      type: "setTaskProgress",
      taskId,
      progress: { stage, date: due },
    });
    await nextTick();
    if (view.value !== source || document.activeElement !== document.body)
      return;
    if (source === "today") await focusStageControl(taskId);
    else completionFilterControl.value?.focus();
  } catch {
    // The workspace displays the failure and reloads the latest data.
  }
}
async function focusStageControl(taskId: string) {
  await nextTick();
  if (view.value !== "today" || document.activeElement !== document.body)
    return;
  const selector = `[data-stage-task-id="${CSS.escape(taskId)}"]`;
  const exact = document.querySelector<HTMLElement>(
    `.today-plan ${selector}, .recent-tasks ${selector}, details.today-completed[open] ${selector}`,
  );
  const completedSummary = document.querySelector<HTMLElement>(
    "details.today-completed > summary",
  );
  const target =
    (exact?.getClientRects().length ? exact : null) ??
    (completedRecentTasks.value.some(({ id }) => id === taskId)
      ? completedSummary
      : null) ??
    document.querySelector<HTMLElement>(
      ".today-plan .focused .check, .recent-tasks .check",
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
    completedRecentTasks.value.length,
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
  cancelTaskDrag();
  stopSelection();
  clearRemovalNotice();
});
watch(date, () => {
  clearRemovalNotice();
  cancelTaskDrag();
});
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
          (task) => task.id === item.taskId && !isTaskDone(task),
        ),
    ).length,
);
async function openEditor(task: Task, trigger = document.activeElement) {
  if (!editor.value && trigger instanceof HTMLElement) editorTrigger = trigger;
  editor.value = JSON.parse(JSON.stringify(task));
  await nextTick();
  detailPage.value?.scrollTo(0, 0);
  const focusTarget = tasksById.value.has(task.id)
    ? "h1"
    : ".title-property input";
  detailPage.value
    ?.querySelector<HTMLElement>(focusTarget)
    ?.focus({ preventScroll: true });
}
function edit(task: Task) {
  if (tasksById.value.has(task.id)) contextTaskId.value = task.id;
  void openEditor(task);
}
function taskMenuTrigger(id: string) {
  return document.querySelector<HTMLElement>(
    `[data-task-menu-id="${CSS.escape(id)}"]`,
  );
}
function showHistory(id: string) {
  historyId.value = id;
  historyOpen.value = true;
}
function restoreHistoryFocus(event: Event) {
  const id = historyId.value;
  historyId.value = null;
  if (!id) return;
  event.preventDefault();
  taskMenuTrigger(id)?.focus();
}
function editFromMenu(task: Task) {
  contextTaskId.value = task.id;
  void openEditor(task, taskMenuTrigger(task.id));
}
function addTask() {
  void openEditor(newTask());
}
async function closeEditor() {
  editor.value = null;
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
  showDeleteDialog(selected.filter((task) => ids.includes(task.id)));
}
function requestTaskDelete(id: string) {
  const task = tasksById.value.get(id);
  if (!task) return;
  menuDeletion.value = { id, parentId: task.parentId };
  showDeleteDialog([task]);
}
function showDeleteDialog(targets: Task[]) {
  if (!targets.length) return;
  deleteTargets.value = targets;
  deleteError.value = "";
  deleteOpen.value = true;
}
function restoreDeleteFocus(event: Event) {
  const task = menuDeletion.value;
  if (!task) return;
  event.preventDefault();
  menuDeletion.value = undefined;
  const trigger = taskMenuTrigger(task.id);
  if (trigger?.getClientRects().length) {
    trigger.focus();
  } else if (view.value === "all") {
    const parent = task.parentId
      ? document.querySelector<HTMLElement>(
          `.task-list-row[data-task-id="${CSS.escape(task.parentId)}"]`,
        )
      : null;
    (parent ?? completionFilterControl.value)?.focus();
  } else {
    void focusStageControl(task.parentId ?? task.id);
  }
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
function selectView(tab: (typeof tabs)[number]["id"]) {
  if (tab === view.value) return;
  if (tab === "settings" && !settingsInitialized) {
    preferences.value = store.state.preferences;
    theme.value = store.state.theme;
    settingsInitialized = true;
  }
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
  <div v-else class="portrait-shell">
    <main
      v-show="!editor"
      class="workspace"
      :class="`view-${view}`"
      @pointerdown="
        view === 'today' && !selecting && !transferring && beginTaskDrag($event)
      "
    >
      <div v-if="store.error" role="alert" class="error-banner">
        {{ store.error }}<button @click="store.error = ''">关闭提示</button>
      </div>
      <div class="main-scroll">
        <template v-if="view === 'today'">
          <header class="page-heading today-heading">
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
          <section
            data-task-drop="pending"
            class="task-drop-section"
            :class="{ 'drop-active': dragging?.target === 'pending' }"
            aria-labelledby="pending-heading"
          >
            <div class="today-section-heading">
              <h2 id="pending-heading">待推进</h2>
              <div class="page-actions">
                <ManageToggle
                  v-if="pending.length || selecting"
                  :active="selecting"
                  @toggle="toggleManaging"
                />
                <Button
                  v-if="
                    !selecting &&
                    (arrangements.length ||
                      recentTasks.length ||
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
                !arrangements.length &&
                !recentTasks.length &&
                !todayCompletedCount
              "
              class="empty-state"
            >
              <Sun :size="28" />
              <h2>给今天一个开始</h2>
              <p>新建任务后，可以通过任务菜单加入待推进。</p>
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
                :read-progress="readProgress"
                :subtasks="focused.subtasks"
                :focused-task-id="focusedTaskId"
                :unplanned-today-ids="unplannedTodayIds"
                :move-task-id="focused.anchor.taskId"
                :moving-group="movingGroups"
                :previous-task-id="
                  moveNeighbors.get(focused.anchor.taskId)?.previous
                "
                :next-task-id="moveNeighbors.get(focused.anchor.taskId)?.next"
                focus
                @edit="edit"
                @edit-menu="editFromMenu"
                @delete-task="requestTaskDelete"
                @history="showHistory"
                @defer="transferTask($event, 'recent')"
                @skip="skipArrangement"
                @move-group="moveGroups"
                @focus-task="selectFocus"
                @focus-stage="focusStageControl"
                @change-progress="setProgress"
                @moved="moved"
              />
              <p v-else class="today-finished" role="status">
                <CircleCheck :size="18" />
                待推进的任务已完成
              </p>
              <section v-if="remaining.length" aria-label="其余待推进">
                <TaskCard
                  v-for="{ item, subtasks, anchor } in remaining"
                  :key="item.taskId"
                  :task="item.task"
                  :arrangement="item"
                  :read-progress="readProgress"
                  :subtasks="subtasks"
                  :unplanned-today-ids="unplannedTodayIds"
                  :move-task-id="anchor.taskId"
                  :moving-group="movingGroups"
                  :previous-task-id="moveNeighbors.get(anchor.taskId)?.previous"
                  :next-task-id="moveNeighbors.get(anchor.taskId)?.next"
                  @edit="edit"
                  @edit-menu="editFromMenu"
                  @delete-task="requestTaskDelete"
                  @history="showHistory"
                  @defer="transferTask($event, 'recent')"
                  @skip="skipArrangement"
                  @move-group="moveGroups"
                  @focus-task="selectFocus"
                  @focus-stage="focusStageControl"
                  @change-progress="setProgress"
                  @moved="moved"
                />
              </section>
            </div>
            <p v-else class="muted task-section-empty">
              还没有排入今天的任务。
            </p>
          </section>
          <section
            v-if="(recentTasks.length || pending.length) && !selecting"
            class="recent-tasks task-drop-section"
            data-task-drop="recent"
            :class="{ 'drop-active': dragging?.target === 'recent' }"
            aria-labelledby="recent-tasks-heading"
          >
            <div class="today-section-heading">
              <h2 id="recent-tasks-heading">近期任务</h2>
            </div>
            <p v-if="!recentTasks.length" class="muted task-section-empty">
              暂无近期任务
            </p>
            <ul v-else class="today-card-list">
              <UnplannedTaskCard
                v-for="task in recentTasks"
                :key="task.id"
                :task="task"
                :read-progress="readProgress"
                :children="unplannedCardChildren.get(task.id)"
                :date="date"
                @change-progress="setProgress"
                :recurring="Boolean(store.recurrences.get(task.id))"
                @complete="setTaskDone(task.id, true, $event)"
                @focus-stage="focusStageControl"
                @edit="edit"
                @edit-menu="editFromMenu"
                @delete="requestTaskDelete"
                @history="showHistory"
                @advance="transferTask($event, 'pending')"
              />
            </ul>
          </section>
          <details v-if="!selecting" class="today-completed">
            <summary class="today-section-heading">
              <span class="section-title">今日已完成</span>
              <span class="completed-count">{{ todayCompletedCount }} 项</span>
              <ChevronDown :size="20" aria-hidden="true" />
            </summary>
            <p v-if="!todayCompletedCount" class="muted completed-empty">
              今天还没有完成的任务。
            </p>
            <TaskCard
              v-for="{ item, subtasks } in completedGroups"
              :key="item.taskId"
              :task="item.task"
              :arrangement="item"
              :read-progress="readProgress"
              :subtasks="subtasks"
              :unplanned-today-ids="unplannedTodayIds"
              @edit="edit"
              @edit-menu="editFromMenu"
              @delete-task="requestTaskDelete"
              @history="showHistory"
              @focus-stage="focusStageControl"
              @change-progress="setProgress"
            />
            <ul
              v-if="completedRecentTasks.length"
              class="today-card-list today-completed-tasks"
            >
              <UnplannedTaskCard
                v-for="task in completedRecentTasks"
                :key="task.id"
                :task="task"
                :read-progress="readProgress"
                :children="unplannedCardChildren.get(task.id)"
                :date="date"
                @change-progress="setProgress"
                done
                @complete="setTaskDone(task.id, false, $event)"
                @focus-stage="focusStageControl"
                @edit="edit"
                @edit-menu="editFromMenu"
                @delete="requestTaskDelete"
              />
            </ul>
          </details>
          <p class="sr-only" role="status">{{ transferNotice }}</p>
          <p v-if="historicalUnfinished" class="notice today-notice">
            有
            {{ historicalUnfinished }}
            项历史安排尚未完成，已纳入分析上下文。可以重新判断推进日期与价值。
          </p>
        </template>
        <template v-else-if="view === 'all'"
          ><header class="page-heading">
            <div class="page-heading-copy">
              <h1 tabindex="-1">所有任务</h1>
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
              <option value="all">全部任务</option>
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
            v-for="group in taskListGroups"
            :key="group.id"
            class="task-card task-list-group"
          >
            <div
              v-for="{
                item: task,
                depth,
                branch,
                hasChildren,
                repeat,
                recurrence,
                checkbox,
                progress,
                doneToday,
                doneThisRound,
              } in group.rows"
              :key="task.id"
              class="task-list-item"
              :class="{
                'is-nested': depth > 0,
                'task-tree-root': hasChildren && depth < 3,
              }"
              :style="{ '--branch-depth': Math.min(depth, 3) }"
            >
              <TaskBranch :branch="branch" />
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
                    : setTaskDone(
                        task.id,
                        !checkbox.checked,
                        $event.detail === 0,
                      )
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
                    ? `父任务 · ${tasksById.get(task.parentId)?.title}`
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
                      (isTaskDone(task) && !store.recurrences.get(task.id))
                    "
                    :size="17"
                  />
                  <span
                    v-else-if="store.recurrences.has(task.id)"
                    class="list-dot"
                    aria-hidden="true"
                  ></span>
                </template>
                <span
                  class="list-task-name"
                  :class="{ 'list-subtask-name': task.parentId }"
                >
                  <span class="task-title-line">
                    <span class="list-task-title" :title="task.title">{{
                      task.title
                    }}</span>
                    <span v-if="recurrence" class="recurrence-tag">
                      <Repeat2 :size="12" aria-hidden="true" />重复
                    </span>
                    <TaskImportanceBadge
                      v-if="
                        !task.startDate &&
                        !task.expectedDate &&
                        (!repeat?.target || store.isRecurrenceStopped(task.id))
                      "
                      :importance="task.importance"
                    />
                  </span>
                  <span class="list-task-details">
                    <TaskDates
                      v-if="!recurrence"
                      :start="task.startDate"
                      :end="task.expectedDate"
                      :importance="task.importance"
                      :overdue="
                        Boolean(
                          task.expectedDate &&
                          task.expectedDate < date &&
                          !isTaskDone(task) &&
                          !arrangedTodayIds.has(task.id),
                        )
                      "
                    />
                    <small v-if="recurrence && !depth">{{
                      recurrenceLabel(recurrence.rule)
                    }}</small>
                    <template v-if="recurrence">
                      <small v-if="doneToday">今日已完成</small>
                      <small v-else-if="doneThisRound">
                        本轮已完成
                        <time
                          v-if="progress.visible && progress.roundDate"
                          :datetime="progress.roundDate"
                          >{{ progress.roundDate }}</time
                        >
                      </small>
                      <small v-if="store.isRecurrenceStopped(task.id)"
                        >已停止</small
                      >
                      <span v-else-if="repeat?.target" class="task-date-line">
                        <small :class="{ 'repeat-overdue': repeat.overdue }">
                          {{
                            repeat.overdue
                              ? "逾期"
                              : repeat.target === date
                                ? "今日"
                                : "下次"
                          }}
                          <time :datetime="repeat.target">{{
                            repeat.target
                          }}</time>
                        </small>
                        <TaskImportanceBadge :importance="task.importance" />
                      </span>
                      <small v-else-if="repeat">重复已结束</small>
                      <small
                        v-else-if="
                          !doneToday &&
                          !doneThisRound &&
                          progress.visible &&
                          progress.roundDate &&
                          progress.roundDate < date
                        "
                      >
                        <time :datetime="progress.roundDate">{{
                          progress.roundDate
                        }}</time>
                      </small>
                    </template>
                    <small
                      v-else-if="
                        !isTaskDone(task) && arrangedTodayIds.has(task.id)
                      "
                      >今日</small
                    >
                    <small
                      v-if="
                        task.parentId && !depth && tasksById.has(task.parentId)
                      "
                      :title="tasksById.get(task.parentId)?.title"
                    >
                      父任务 · {{ tasksById.get(task.parentId)?.title }}
                    </small>
                  </span>
                </span>
              </button>
              <div v-if="!selecting" class="task-list-actions">
                <TaskMenu
                  :task="task"
                  @edit="editFromMenu"
                  @delete="requestTaskDelete"
                  @history="showHistory"
                >
                  <DropdownMenuItem
                    v-if="
                      schedulableTodayIds.has(task.id) ||
                      (deferredIds.has(task.id) && !isTaskDone(task))
                    "
                    :disabled="transferring"
                    @select="transferTask(task.id, 'pending')"
                    >加入待推进</DropdownMenuItem
                  >
                  <DropdownMenuItem
                    v-if="pendingIds.has(task.id)"
                    :disabled="transferring"
                    @select="transferTask(task.id, 'recent')"
                    >移到近期任务</DropdownMenuItem
                  >
                </TaskMenu>
              </div>
              <TaskProgress
                v-if="!selecting && !task.parentId && progress.visible"
                :task="task"
                :progress="progress"
                @choose="
                  setProgress(task.id, $event, progress.roundDate ?? undefined)
                "
              />
            </div>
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
    <nav v-show="!editor" class="bottom-nav" aria-label="主导航">
      <button
        v-for="tab in tabs"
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
      v-show="!editor && view !== 'settings'"
      @open="chatOpen = true"
    />
    <ChatPanel
      v-model:open="chatOpen"
      :focused-id="contextTaskId ?? focusedTaskId"
    />
    <Modal
      v-model:open="deleteOpen"
      :title="
        menuDeletion?.parentId
          ? '删除子任务'
          : deleteTargets.length === 1 &&
              store.recurrences.get(deleteTargets[0].id)
            ? '删除重复任务'
            : '删除任务'
      "
      description="任务、全部子任务、相关安排及完成记录将被删除，且无法恢复。"
      @close-auto-focus="restoreDeleteFocus"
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
        <div
          v-if="!menuDeletion?.parentId && affectedTemplates.length"
          class="notice"
        >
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
      :description="`${historyTask.title} · 完成 ${historyRecords.length} 次`"
      @close-auto-focus="restoreHistoryFocus"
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
    <Teleport to="body">
      <div
        v-if="dragging"
        class="task-drag-preview"
        :style="{ left: `${dragging.x}px`, top: `${dragging.y}px` }"
        aria-hidden="true"
      >
        {{ dragging.title }}
      </div>
    </Teleport>
    <main v-if="editor" ref="detailPage" class="detail-page">
      <header class="detail-header">
        <button
          type="button"
          class="icon-button"
          aria-label="返回任务列表"
          @click="closeEditor"
        >
          <ArrowLeft :size="22" aria-hidden="true" />
        </button>
        <h1 tabindex="-1">
          {{ tasksById.has(editor.id) ? "任务详情" : "记下一件事" }}
        </h1>
      </header>
      <TaskEditor
        :key="editor.id"
        :task="editor"
        :date="date"
        @edit="edit"
        @close="closeEditor"
      />
    </main>
    <ModelSettings v-model:open="modelSettingsOpen" />
  </div>
</template>
