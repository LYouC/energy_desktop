<script setup lang="ts">
import { Repeat2, Square, SquareCheck } from "lucide-vue-next";
import { DropdownMenuItem } from "reka-ui";
import type { Task } from "../../domain/model";
import type { TaskProgress } from "../../domain/progress";
import TaskDates from "./TaskDates.vue";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";
import TaskMenu from "./TaskMenu.vue";
import TaskProgressBar from "./TaskProgressBar.vue";

defineProps<{
  task: Task;
  progress: TaskProgress;
  done?: boolean;
  recurring?: boolean;
}>();
const emit = defineEmits<{
  complete: [keyboard: boolean];
  edit: [task: Task];
  editMenu: [task: Task];
  delete: [id: string];
  advance: [id: string];
  history: [id: string];
}>();
</script>

<template>
  <li class="task-card unplanned-card" :class="{ 'stage-done': done }">
    <button
      v-if="!recurring"
      class="check"
      type="button"
      :disabled="!progress.canChange"
      :aria-label="`${done ? '恢复' : '完成'}任务：${task.title}`"
      :aria-pressed="Boolean(done)"
      :data-stage-task-id="task.id"
      @click="emit('complete', $event.detail === 0)"
    >
      <SquareCheck v-if="done" :size="17" aria-hidden="true" />
      <Square v-else :size="17" aria-hidden="true" />
    </button>
    <span v-else class="unplanned-repeat" aria-label="重复任务" role="img"
      ><Repeat2 :size="17" aria-hidden="true"
    /></span>
    <div class="task-info">
      <div class="task-title-line">
        <button
          class="task-name"
          type="button"
          :title="task.title"
          :data-stage-task-id="recurring ? task.id : undefined"
          :data-transfer-task="done ? undefined : task.id"
          data-transfer-from="recent"
          @click="emit('edit', task)"
        >
          {{ task.title }}
        </button>
        <TaskImportanceBadge
          v-if="!task.startDate && !task.expectedDate"
          :importance="task.importance"
        />
      </div>
      <TaskDates
        :start="task.startDate"
        :end="task.expectedDate"
        :importance="task.importance"
      />
      <TaskProgressBar v-if="!task.parentId" :progress="progress" />
    </div>
    <TaskMenu
      :task="task"
      @edit="emit('editMenu', $event)"
      @delete="emit('delete', $event)"
      @history="emit('history', $event)"
    >
      <DropdownMenuItem v-if="!done" @select="emit('advance', task.id)"
        >加入待推进</DropdownMenuItem
      >
    </TaskMenu>
  </li>
</template>
