<script setup lang="ts">
import { computed } from "vue";
import { Check, ChevronDown } from "lucide-vue-next";
import {
  DropdownMenuContent,
  DropdownMenuItemIndicator,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from "reka-ui";
import {
  progressStages,
  type ProgressStage,
  type Task,
} from "../../domain/model";
import type { TaskProgress } from "../../domain/progress";

const props = defineProps<{
  task: Task;
  progress: TaskProgress;
}>();
const emit = defineEmits<{
  choose: [stage: ProgressStage];
}>();
const label = computed(() => progressStages[props.progress.stage]);
function choose(value: unknown) {
  emit("choose", Number(value) as ProgressStage);
}
</script>

<template>
  <div
    v-if="progress.visible"
    class="task-progress"
    :class="{ 'automatic-progress': progress.automatic }"
  >
    <progress
      class="progress-track"
      :value="progress.percent"
      max="100"
      :aria-hidden="!progress.automatic"
      :aria-label="progress.automatic ? `${task.title}完成进度` : undefined"
    />
    <template v-if="!progress.automatic">
      <DropdownMenuRoot v-if="progress.canChange" :modal="false">
        <DropdownMenuTrigger
          class="progress-trigger"
          :aria-label="`调整进度：${task.title} · ${label}`"
        >
          <span>{{ label }}</span>
          <ChevronDown :size="14" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent
            class="child-actions-menu progress-menu"
            align="end"
            :side-offset="4"
          >
            <DropdownMenuRadioGroup
              :model-value="String(progress.stage)"
              @update:model-value="choose"
            >
              <DropdownMenuRadioItem
                v-for="(name, stage) in progressStages"
                :key="stage"
                :value="String(stage)"
              >
                <span class="progress-option-icon" aria-hidden="true">
                  <span class="progress-option-dot" />
                  <DropdownMenuItemIndicator
                    ><Check :size="14"
                  /></DropdownMenuItemIndicator>
                </span>
                <span>{{ name }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
      <span v-else class="progress-label">{{ label }}</span>
    </template>
  </div>
</template>

<style scoped>
.task-progress {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  margin-block: 2px 0;
  color: var(--muted);
  font-size: 12px;
}
.progress-trigger,
.progress-label {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  min-height: 30px;
  white-space: nowrap;
}
.progress-trigger {
  padding: 0 1px 0 2px;
  border-radius: 5px;
  color: var(--text);
}
.progress-trigger:hover,
.progress-trigger[data-state="open"] {
  color: var(--accent);
}
.progress-track {
  display: block;
  width: 100%;
  height: 5px;
  appearance: none;
  pointer-events: none;
}
.automatic-progress {
  grid-template-columns: minmax(0, 1fr);
  padding-block: 7px;
}
.progress-track::-webkit-progress-bar {
  background: color-mix(in srgb, var(--accent) 18%, var(--line));
  border-radius: 999px;
}
.progress-track::-webkit-progress-value {
  background: var(--accent);
  border-radius: 999px;
}
.progress-option-icon {
  display: grid;
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  place-items: center;
  color: var(--accent);
}
.progress-option-icon > * {
  grid-area: 1 / 1;
}
.progress-option-dot {
  width: 6px;
  height: 6px;
  border: 1px solid currentColor;
  border-radius: 50%;
}
[data-state="checked"] .progress-option-dot {
  visibility: hidden;
}
</style>
