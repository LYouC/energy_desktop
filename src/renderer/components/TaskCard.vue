<script setup lang="ts">
import { computed } from "vue";
import {
  Check,
  Square,
  SquareCheck,
  CirclePause,
  Repeat2,
} from "lucide-vue-next";
import { DropdownMenuItem } from "reka-ui";
import TaskProgressBar from "./TaskProgressBar.vue";
import TaskDates from "./TaskDates.vue";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";
import TaskMenu from "./TaskMenu.vue";
import { useWorkspace } from "@/stores/workspace";
import { taskStatusLabel } from "../lib/recurrence";
import { taskGroups, taskGroupRows } from "../lib/taskGroups";
import { taskAncestorIds } from "../../domain/recurrence";
import { statusLabels, type Task, type Arrangement } from "../../domain/model";
import type { taskProgressReader } from "../../domain/progress";
const props = defineProps<{
  task?: Task;
  arrangement: Arrangement;
  readProgress: ReturnType<typeof taskProgressReader>;
  focus?: boolean;
  focusedTaskId?: string | null;
  moveTaskId?: string;
  movingGroup?: boolean;
  recentTaskIds?: Set<string>;
  previousTaskId?: string;
  nextTaskId?: string;
  selectable?: boolean;
  selected?: boolean;
  subtasks?: { item: Arrangement & { task?: Task }; depth: number }[];
}>();
const emit = defineEmits<{
  edit: [task: Task];
  editMenu: [task: Task];
  deleteTask: [id: string];
  history: [id: string];
  defer: [id: string];
  focusTask: [id: string];
  moved: [taskId: string, targetTaskId: string];
  moveGroup: [taskId: string, targetTaskId: string];
  focusStage: [taskId: string];
  select: [id: string];
  skip: [item: Arrangement, focusTaskId?: string];
}>();
const store = useWorkspace();
const children = computed(() =>
  (props.subtasks ?? []).map(({ item }) => ({
    item,
    title: item.task?.title ?? "",
  })),
);
const hasPendingChildren = computed(() =>
  children.value.some(({ item }) => !item.done),
);
const collapseChildren = computed(
  () =>
    props.arrangement.done &&
    children.value.length > 0 &&
    !hasPendingChildren.value,
);
const childRows = computed(() => {
  if (!props.focus && !children.value.length) return [];
  const date = props.arrangement.date;
  const rootId = props.arrangement.taskId;
  const tasks = new Map(store.state.tasks.map((task) => [task.id, task]));
  const scheduledIds = new Set([
    rootId,
    ...store.state.arrangements
      .filter((item) => item.date === date)
      .map((item) => item.taskId),
  ]);
  const skippedIds = new Set<string>();
  for (const { arrangement } of store.state.skippedOccurrences)
    if (arrangement.date === date) skippedIds.add(arrangement.taskId);
  type Child = { taskId: string; title: string } & (
    | { item: Arrangement & { task?: Task }; task?: never }
    | { task: Task; item?: never }
  );
  const entries = new Map<string, Child>();
  function addPreview(task: Task) {
    if (
      !scheduledIds.has(task.id) &&
      !skippedIds.has(task.id) &&
      !props.recentTaskIds?.has(task.id)
    )
      entries.set(task.id, { taskId: task.id, title: task.title, task });
  }
  for (const { item, title } of children.value) {
    const bridge: Task[] = [];
    for (const parentId of taskAncestorIds(tasks, item.taskId)) {
      if (scheduledIds.has(parentId)) break;
      const parent = tasks.get(parentId);
      if (parent) bridge.push(parent);
    }
    for (const ancestor of bridge.reverse()) addPreview(ancestor);
    entries.set(item.taskId, { taskId: item.taskId, title, item });
  }
  if (props.focus)
    for (const task of tasks.values())
      if (task.parentId === rootId) addPreview(task);
  return taskGroupRows(
    taskGroups([...entries.values()], (child) => child.taskId, tasks),
    1,
  );
});
const childMoves = computed(() => {
  const siblings = new Map<string | null | undefined, string[]>();
  for (const { item } of children.value) {
    if (item.done) continue;
    const parent = item.task?.parentId;
    const ids = siblings.get(parent) ?? [];
    ids.push(item.taskId);
    siblings.set(parent, ids);
  }
  return new Map(
    [...siblings.values()].flatMap((ids) =>
      ids.map(
        (id, index) =>
          [id, { previous: ids[index - 1], next: ids[index + 1] }] as const,
      ),
    ),
  );
});
const title = computed(() => props.task?.title ?? "");
function arrangementKind(item: Arrangement) {
  return item.recurrence ? "重复" : "";
}
function completionLocked(item: Arrangement, task?: Task) {
  return (
    !task ||
    !props.readProgress(task, item.recurrence ? item.date : undefined).canChange
  );
}
const kindLabel = computed(() => arrangementKind(props.arrangement));
const showScope = computed(
  () =>
    !props.arrangement.recurrence && props.arrangement.scope !== title.value,
);
const canFocus = computed(
  () => !props.focus && (!props.arrangement.done || hasPendingChildren.value),
);
const canRemove = computed(
  () => !props.arrangement.done || !props.arrangement.recurrence,
);
function openDetails(task?: Task) {
  if (task) emit("edit", task);
}
async function toggleCompletion(item: Arrangement, keyboard: boolean) {
  try {
    await store.dispatch(
      arrangementKind(item)
        ? {
            type: "setOccurrenceDone",
            taskId: item.taskId,
            date: item.date,
            done: !item.done,
          }
        : { type: "setTaskDone", taskId: item.taskId, done: !item.done },
    );
    if (keyboard) emit("focusStage", item.taskId);
  } catch {}
}
async function move(taskId: string, targetTaskId: string | undefined) {
  if (!targetTaskId) return;
  const { date } = props.arrangement;
  try {
    await store.dispatch({
      type: "move",
      taskId,
      date,
      targetTaskId,
    });
    emit("moved", taskId, targetTaskId);
  } catch {}
}
async function unschedule(item: Arrangement, focusTaskId?: string) {
  if (item.recurrence) {
    emit("skip", item, focusTaskId);
    return;
  }
  try {
    await store.dispatch({
      type: "unschedule",
      taskId: item.taskId,
      date: item.date,
    });
    if (focusTaskId) emit("focusStage", focusTaskId);
  } catch {}
}
</script>
<template>
  <button
    v-if="selectable"
    type="button"
    :class="['task-card', 'select-card', { selected }]"
    :aria-label="`选择今日安排：${title}`"
    :aria-pressed="selected"
    @click="emit('select', arrangement.taskId)"
  >
    <span class="select-box" :class="{ checked: selected }">
      <Check v-if="selected" :size="12" />
    </span>
    <span class="select-copy">
      <span class="task-title-line">
        <span class="select-title" :title="title">{{ title }}</span>
        <span v-if="kindLabel" class="recurrence-tag">{{ kindLabel }}</span>
        <TaskImportanceBadge
          v-if="task && !task.startDate && !task.expectedDate"
          :importance="task.importance"
        />
        <small
          v-if="task?.parentId && showScope"
          class="task-inline-scope"
          :title="arrangement.scope"
          >{{ arrangement.scope }}</small
        >
      </span>
      <TaskDates
        v-if="task"
        :start="task.startDate"
        :end="task.expectedDate"
        :importance="task.importance"
      />
      <small
        v-if="!task?.parentId && showScope"
        class="task-inline-scope"
        :title="arrangement.scope"
        >{{ arrangement.scope }}</small
      >
      <TaskProgressBar
        v-if="task && !task.parentId"
        :progress="
          readProgress(
            task,
            arrangement.recurrence ? arrangement.date : undefined,
          )
        "
      />
    </span>
  </button>
  <article
    v-else
    :class="['task-card', { focused: focus, 'stage-done': arrangement.done }]"
  >
    <div class="task-head">
      <CirclePause
        v-if="store.isRecurrenceStopped(arrangement.taskId)"
        class="recurrence-stopped-icon"
        :size="17"
        role="img"
        aria-label="已停止重复"
      />
      <button
        v-else
        class="check"
        :disabled="completionLocked(arrangement, task)"
        :aria-label="`${arrangement.done ? '恢复' : '完成'}${kindLabel ? '本次安排' : '任务'}`"
        :aria-pressed="arrangement.done"
        :title="
          arrangement.done
            ? undefined
            : !kindLabel
              ? '同时完成各层未完成的一次性子任务'
              : '同时完成本轮各层子任务'
        "
        :data-stage-task-id="arrangement.taskId"
        @click="toggleCompletion(arrangement, $event.detail === 0)"
      >
        <SquareCheck v-if="arrangement.done" :size="17" /><Square
          v-else
          :size="17"
        />
      </button>
      <div class="task-info">
        <div class="task-title-line">
          <button
            class="task-name"
            :data-transfer-task="
              arrangement.done ? undefined : arrangement.taskId
            "
            data-transfer-from="pending"
            :title="
              task?.parentId && showScope
                ? `${title} · ${arrangement.scope}`
                : title
            "
            @click="openDetails(task)"
          >
            {{ title }}
          </button>
          <span v-if="kindLabel" class="recurrence-tag">
            <Repeat2
              v-if="arrangement.recurrence"
              :size="12"
              aria-hidden="true"
            />{{ kindLabel }}
          </span>
          <TaskImportanceBadge
            v-if="task && !task.startDate && !task.expectedDate"
            :importance="task.importance"
          />
          <small
            v-if="task?.parentId && showScope"
            class="task-inline-scope"
            :title="arrangement.scope"
            >{{ arrangement.scope }}</small
          >
        </div>
        <div
          v-if="
            task &&
            !task.parentId &&
            !arrangement.recurrence &&
            (task.startDate || task.expectedDate || task.status !== 'todo')
          "
          class="task-meta"
        >
          <TaskDates
            :start="task.startDate"
            :end="task.expectedDate"
            :importance="task.importance"
          />
          <span v-if="task.status !== 'todo'"
            >{{ arrangement.done && task.status !== "done" ? "整体任务：" : ""
            }}{{ statusLabels[task.status] }}</span
          >
        </div>
        <TaskProgressBar
          v-if="task && !task.parentId"
          :progress="
            readProgress(
              task,
              arrangement.recurrence ? arrangement.date : undefined,
            )
          "
        />
      </div>
      <TaskMenu
        v-if="task"
        :task="task"
        arrangement
        @edit="emit('editMenu', $event)"
        @delete="emit('deleteTask', $event)"
        @history="emit('history', $event)"
      >
        <DropdownMenuItem
          v-if="canFocus"
          @select="emit('focusTask', moveTaskId ?? arrangement.taskId)"
          >聚焦这件事</DropdownMenuItem
        >
        <DropdownMenuItem
          v-if="previousTaskId"
          :disabled="movingGroup"
          @select="
            emit('moveGroup', moveTaskId ?? arrangement.taskId, previousTaskId)
          "
          >上移安排</DropdownMenuItem
        >
        <DropdownMenuItem
          v-if="nextTaskId"
          :disabled="movingGroup"
          @select="
            emit('moveGroup', moveTaskId ?? arrangement.taskId, nextTaskId)
          "
          >下移安排</DropdownMenuItem
        >
        <DropdownMenuItem
          v-if="canRemove && (arrangement.recurrence || arrangement.done)"
          @select="unschedule(arrangement)"
          >{{
            arrangement.recurrence ? "跳过今天" : "移出当日"
          }}</DropdownMenuItem
        >
        <DropdownMenuItem
          v-if="!arrangement.done"
          @select="emit('defer', arrangement.taskId)"
          >移到近期任务</DropdownMenuItem
        >
      </TaskMenu>
    </div>
    <p
      v-if="!task?.parentId && showScope"
      class="stage-goal"
      :title="arrangement.scope"
    >
      今日目标 · {{ arrangement.scope }}
    </p>
    <component
      :is="collapseChildren ? 'details' : 'div'"
      v-if="childRows.length"
      class="task-children-container"
    >
      <summary v-if="collapseChildren">
        展开子任务（{{ children.length }}）
      </summary>
      <ul class="task-children" :aria-label="`${title}的子任务`">
        <li
          v-for="{ item: child, depth } in childRows"
          :key="child.taskId"
          class="task-child-row"
          :class="{
            'child-focused': child.taskId === focusedTaskId,
            'unscheduled-child': !child.item,
          }"
          :style="{ '--task-indent': `${Math.min(depth - 1, 3) * 12}px` }"
        >
          <template v-if="child.item">
            <span
              v-if="store.isRecurrenceStopped(child.item.taskId)"
              class="child-check"
            >
              <CirclePause
                class="recurrence-stopped-icon"
                :size="17"
                role="img"
                aria-label="已停止重复"
              />
            </span>
            <button
              v-else
              type="button"
              class="check child-check"
              :disabled="completionLocked(child.item, child.item.task)"
              :aria-label="`${child.item.done ? '恢复' : '完成'}子任务${arrangementKind(child.item) ? '本次安排' : ''}：${child.title}`"
              :aria-pressed="child.item.done"
              :data-stage-task-id="child.item.taskId"
              @click="toggleCompletion(child.item, $event.detail === 0)"
            >
              <SquareCheck v-if="child.item.done" :size="17" /><Square
                v-else
                :size="17"
              />
            </button>
            <div class="task-child-copy">
              <div class="task-title-line">
                <button
                  class="task-child-name"
                  type="button"
                  :data-transfer-task="
                    child.item.done ? undefined : child.taskId
                  "
                  data-transfer-from="pending"
                  :title="
                    child.item.scope === child.title
                      ? child.title
                      : `${child.title} · ${child.item.scope}`
                  "
                  @click="openDetails(child.item.task)"
                >
                  {{ child.title }}
                </button>
                <span
                  v-if="arrangementKind(child.item)"
                  class="recurrence-tag"
                  >{{ arrangementKind(child.item) }}</span
                >
                <TaskImportanceBadge
                  v-if="child.item.task"
                  :importance="child.item.task.importance"
                />
                <small
                  v-if="child.item.scope !== child.title"
                  class="task-inline-scope"
                  :title="child.item.scope"
                  >{{ child.item.scope }}</small
                >
              </div>
            </div>
            <small>{{
              child.item.done
                ? arrangementKind(child.item)
                  ? "今日已完成"
                  : statusLabels.done
                : "今日待推进"
            }}</small>
            <TaskMenu
              v-if="child.item.task"
              :task="child.item.task"
              arrangement
              @edit="emit('editMenu', $event)"
              @delete="emit('deleteTask', $event)"
            >
              <DropdownMenuItem
                v-if="!child.item.done && child.item.taskId !== focusedTaskId"
                @select="emit('focusTask', child.item.taskId)"
                >聚焦这件事</DropdownMenuItem
              >
              <DropdownMenuItem
                v-if="childMoves.get(child.item.taskId)?.previous"
                @select="
                  move(
                    child.item.taskId,
                    childMoves.get(child.item.taskId)?.previous,
                  )
                "
                >上移子任务</DropdownMenuItem
              >
              <DropdownMenuItem
                v-if="childMoves.get(child.item.taskId)?.next"
                @select="
                  move(
                    child.item.taskId,
                    childMoves.get(child.item.taskId)?.next,
                  )
                "
                >下移子任务</DropdownMenuItem
              >
              <DropdownMenuItem
                v-if="Boolean(child.item.recurrence) !== child.item.done"
                @select="unschedule(child.item, arrangement.taskId)"
                >{{
                  child.item.recurrence ? "跳过今天" : "移出当日"
                }}</DropdownMenuItem
              >
              <DropdownMenuItem
                v-if="!child.item.done"
                @select="emit('defer', child.taskId)"
                >移到近期任务</DropdownMenuItem
              >
            </TaskMenu>
          </template>
          <template v-else>
            <div class="task-child-copy task-title-line">
              <button
                class="task-child-name"
                type="button"
                :title="child.title"
                @click="emit('edit', child.task)"
              >
                {{ child.title }}
              </button>
              <TaskImportanceBadge :importance="child.task.importance" />
            </div>
            <small>{{
              taskStatusLabel(
                child.task,
                Boolean(store.recurrences.get(child.taskId)),
                readProgress(child.task).done,
              )
            }}</small>
            <TaskMenu
              :task="child.task"
              @edit="emit('editMenu', $event)"
              @delete="emit('deleteTask', $event)"
            />
          </template>
        </li>
      </ul>
    </component>
  </article>
</template>
