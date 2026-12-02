<script setup lang="ts">
import { computed } from "vue";
import { progressStages } from "../../domain/model";
import type { TaskProgress } from "../../domain/progress";

const props = defineProps<{ progress: TaskProgress }>();
const label = computed(() =>
  props.progress.automatic
    ? `${props.progress.percent}%`
    : progressStages[props.progress.stage],
);
</script>

<template>
  <span v-if="progress.visible" class="task-progress">
    <progress
      :value="progress.percent"
      max="100"
      :aria-label="`进度 · ${label}`"
    />
    <span aria-hidden="true">{{ label }}</span>
    <span
      v-if="!progress.done && progress.allChildrenDone"
      class="task-progress-note"
      >子任务已全部完成，待确认整体完成</span
    >
  </span>
</template>

<style scoped>
.task-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-block: 4px;
  color: var(--muted);
  font-size: 11px;
}
.task-progress progress {
  width: 64px;
  height: 5px;
  appearance: none;
}
:is(.task-card, .recent-tasks, .today-completed-tasks, .list-task-name)
  .task-progress {
  margin-block: 1px 0;
  gap: 2px 7px;
  line-height: 1.35;
}
.task-progress progress::-webkit-progress-bar {
  background: var(--line);
  border-radius: 4px;
}
.task-progress progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 4px;
}
.task-progress-note {
  flex-basis: 100%;
}
</style>
