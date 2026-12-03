<script setup lang="ts">
import { computed } from "vue";
import { Repeat2, Square, SquareCheck } from "lucide-vue-next";
import { DropdownMenuItem } from "reka-ui";
import type { ProgressStage, Task } from "../../domain/model";
import type { taskProgressReader } from "../../domain/progress";
import TaskChildRow from "./TaskChildRow.vue";
import TaskDates from "./TaskDates.vue";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";
import TaskMenu from "./TaskMenu.vue";
import TaskProgress from "./TaskProgress.vue";

const props = defineProps<{
  task: Task;
  readProgress: ReturnType<typeof taskProgressReader>;
  children?: Task[];
  date: string;
  done?: boolean;
  recurring?: boolean;
}>();
const emit = defineEmits<{
  complete: [keyboard: boolean];
  focusStage: [taskId: string];
  edit: [task: Task];
  editMenu: [task: Task];
  delete: [id: string];
  advance: [id: string];
  history: [id: string];
  changeProgress: [taskId: string, stage: ProgressStage, due?: string];
}>();
const progress = computed(() =>
  props.readProgress(props.task, props.recurring ? props.date : undefined),
);
</script>

<template>
  <li class="task-card unplanned-card" :class="{ 'stage-done': done }">
    <div class="task-card-main task-head">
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
      <span v-else class="child-check" aria-label="已暂移当天安排" role="img">
        <span class="list-dot" aria-hidden="true"></span>
      </span>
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
          <span v-if="recurring" class="recurrence-tag">
            <Repeat2 :size="12" aria-hidden="true" />重复
          </span>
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
      <TaskProgress
        v-if="!task.parentId"
        :task="task"
        :progress="progress"
        @choose="
          emit(
            'changeProgress',
            task.id,
            $event,
            progress.roundDate ?? undefined,
          )
        "
      />
    </div>
    <component
      :is="done ? 'details' : 'div'"
      v-if="children?.length"
      class="task-children-container"
    >
      <summary v-if="done">展开子任务</summary>
      <ul class="task-children" :aria-label="`${task.title}的子任务`">
        <TaskChildRow
          v-for="(child, index) in children"
          :key="child.id"
          :task="child"
          :branch="[index === children.length - 1]"
          :read-progress="readProgress"
          :date="date"
          @edit="emit('edit', $event)"
          @edit-menu="emit('editMenu', $event)"
          @delete="emit('delete', $event)"
          @focus-stage="emit('focusStage', $event)"
        />
      </ul>
    </component>
  </li>
</template>
