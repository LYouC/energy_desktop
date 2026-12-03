<script setup lang="ts">
import { computed } from "vue";
import { CirclePause, Square, SquareCheck } from "lucide-vue-next";
import type { Arrangement, Task } from "../../domain/model";
import type { taskProgressReader } from "../../domain/progress";
import { useWorkspace } from "@/stores/workspace";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";
import TaskMenu from "./TaskMenu.vue";
import TaskBranch from "./TaskBranch.vue";

const props = defineProps<{
  task: Task;
  arrangement?: Arrangement;
  readProgress: ReturnType<typeof taskProgressReader>;
  date: string;
  branch: readonly boolean[];
  hasChildren?: boolean;
  focused?: boolean;
}>();
const emit = defineEmits<{
  edit: [task: Task];
  editMenu: [task: Task];
  delete: [taskId: string];
  focusStage: [taskId: string];
}>();
const store = useWorkspace();
const repeating = computed(() => Boolean(store.recurrences.get(props.task.id)));
const progress = computed(() =>
  props.readProgress(props.task, repeating.value ? props.date : undefined),
);
const done = computed(() => props.arrangement?.done ?? progress.value.done);
const scope = computed(() => {
  const scope = props.arrangement?.scope;
  return scope !== props.task.title ? scope : undefined;
});
async function toggleCompletion(keyboard: boolean) {
  const taskId = props.task.id;
  const complete = !done.value;
  try {
    await store.dispatch(
      repeating.value
        ? {
            type: "setOccurrenceDone",
            taskId,
            date: props.date,
            done: complete,
          }
        : { type: "setTaskDone", taskId, done: complete },
    );
    if (keyboard) emit("focusStage", taskId);
  } catch {
    // The workspace displays the failure and reloads the latest data.
  }
}
</script>

<template>
  <li
    class="task-child-row"
    :class="{
      'child-focused': focused,
      'task-tree-root': hasChildren && branch.length < 3,
    }"
    :style="{ '--branch-depth': Math.min(branch.length, 3) }"
  >
    <TaskBranch :branch="branch" />
    <span v-if="store.isRecurrenceStopped(task.id)" class="child-check">
      <CirclePause
        class="recurrence-stopped-icon"
        :size="17"
        role="img"
        aria-label="已停止重复"
      />
    </span>
    <span
      v-else-if="repeating && !done && !progress.canChange"
      class="child-check"
      role="img"
      aria-label="等待当天安排"
      title="等待当天安排"
    >
      <span class="list-dot" aria-hidden="true"></span>
    </span>
    <button
      v-else
      type="button"
      class="check child-check"
      :disabled="!progress.canChange"
      :aria-label="`${done ? '恢复' : '完成'}子任务${repeating ? '本次安排' : ''}：${task.title}`"
      :aria-pressed="done"
      :data-stage-task-id="task.id"
      @click="toggleCompletion($event.detail === 0)"
    >
      <SquareCheck v-if="done" :size="17" aria-hidden="true" />
      <Square v-else :size="17" aria-hidden="true" />
    </button>
    <div class="task-child-copy task-title-line">
      <button
        class="task-child-name"
        type="button"
        :data-transfer-task="arrangement && !done ? task.id : undefined"
        data-transfer-from="pending"
        :title="scope ? `${task.title} · ${scope}` : task.title"
        @click="emit('edit', task)"
      >
        {{ task.title }}
      </button>
      <span v-if="repeating" class="recurrence-tag">重复</span>
      <TaskImportanceBadge :importance="task.importance" />
      <small v-if="scope" class="task-inline-scope" :title="scope">{{
        scope
      }}</small>
    </div>
    <TaskMenu
      :task="task"
      :arrangement="Boolean(arrangement)"
      @edit="emit('editMenu', $event)"
      @delete="emit('delete', $event)"
    >
      <slot />
    </TaskMenu>
  </li>
</template>
