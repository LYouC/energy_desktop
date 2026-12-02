<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ branch: readonly boolean[] }>();
const levels = computed(() => props.branch.slice(0, 3));
</script>

<template>
  <span v-if="levels.length" class="task-branch-lines" aria-hidden="true">
    <template v-for="(last, index) in levels" :key="index">
      <span
        v-if="!last || index === levels.length - 1"
        class="task-branch-line"
        :class="{
          'branch-elbow': index === levels.length - 1,
          'branch-end': last,
        }"
        :style="{ '--branch-level': index }"
      />
    </template>
  </span>
</template>
