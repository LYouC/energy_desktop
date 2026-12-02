<script setup lang="ts">
import type { Task } from "../../domain/model";
import TaskImportanceBadge from "./TaskImportanceBadge.vue";

defineProps<{
  start: string;
  end: string;
  importance: Task["importance"];
  overdue?: boolean;
}>();
</script>

<template>
  <span v-if="start || end" class="task-date-line">
    <span
      class="task-dates"
      :class="{ 'overdue-date': overdue }"
      :title="
        overdue ? '逾期' : `预计开始 ${start || end}，预计结束 ${end || start}`
      "
    >
      <span v-if="overdue" class="sr-only">逾期 · </span>
      <time :datetime="start || end" :aria-label="`预计开始 ${start || end}`">{{
        (start || end).slice(2)
      }}</time>
      <span aria-hidden="true"> -&gt; </span>
      <time :datetime="end || start" :aria-label="`预计结束 ${end || start}`">{{
        (end || start).slice(2)
      }}</time>
    </span>
    <TaskImportanceBadge :importance="importance" />
  </span>
</template>
