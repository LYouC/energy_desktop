<script setup lang="ts">
import { importanceLabels, type Task } from "../../domain/model";

defineProps<{ importance: Task["importance"] }>();
</script>

<template>
  <span
    v-if="importance"
    class="task-importance"
    :data-importance="importance"
    title="重要性"
    >{{ importanceLabels[importance] }}</span
  >
</template>
