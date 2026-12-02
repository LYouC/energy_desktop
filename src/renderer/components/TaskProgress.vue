<script setup lang="ts">
import { computed, ref } from "vue";
import { Check, ChevronDown, ListChecks, Milestone } from "lucide-vue-next";
import {
  DropdownMenuContent,
  DropdownMenuItem,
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
import { taskProgressReader, type TaskProgress } from "../../domain/progress";
import { useWorkspace } from "@/stores/workspace";

const props = defineProps<{
  task: Task;
  progress: TaskProgress;
  date: string;
  staged?: boolean;
}>();
const emit = defineEmits<{
  choose: [stage: ProgressStage];
}>();
const store = useWorkspace();
const busy = ref(false);
const label = computed(() =>
  props.progress.automatic
    ? props.progress.done
      ? "已完成"
      : `子任务 · ${props.progress.completedChildren}/${props.progress.childCount}`
    : progressStages[props.progress.stage],
);
const children = computed(() => {
  if (!props.progress.automatic || props.staged) return [];
  const readProgress = taskProgressReader(store.state, props.date);
  return store.state.tasks
    .filter((child) => child.parentId === props.task.id)
    .map((task) => ({
      task,
      progress: readProgress(task, props.progress.roundDate ?? undefined),
    }));
});
const interactive = computed(() =>
  props.progress.automatic
    ? children.value.length > 0
    : props.progress.canChange,
);
function choose(value: unknown) {
  emit("choose", Number(value) as ProgressStage);
}
async function toggleChild(task: Task, progress: TaskProgress) {
  if (busy.value) return;
  busy.value = true;
  try {
    await store.dispatch(
      progress.roundDate
        ? {
            type: "setOccurrenceDone",
            taskId: task.id,
            date: progress.roundDate,
            done: !progress.done,
          }
        : { type: "setTaskDone", taskId: task.id, done: !progress.done },
    );
  } catch {
    // The workspace shows errors and refreshes the current task.
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="progress.visible" class="task-progress">
    <DropdownMenuRoot v-if="interactive" :modal="false">
      <DropdownMenuTrigger
        class="progress-row progress-trigger"
        :aria-label="`${progress.automatic ? '查看子任务进度' : '调整进度'}：${task.title} · ${label}${progress.automatic ? ` · ${progress.percent}%` : ''}`"
        :disabled="busy"
      >
        <ListChecks v-if="progress.automatic" :size="15" aria-hidden="true" />
        <Milestone v-else :size="15" aria-hidden="true" />
        <span>{{ label }}</span>
        <span v-if="progress.automatic" class="progress-percent"
          >{{ progress.percent }}%</span
        >
        <ChevronDown :size="14" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent
          class="child-actions-menu progress-menu"
          align="start"
          :side-offset="4"
        >
          <template v-if="progress.automatic">
            <DropdownMenuItem
              v-for="child in children"
              :key="child.task.id"
              :disabled="!child.progress.canChange"
              :aria-label="`${child.progress.done ? '恢复' : '完成'}子任务：${child.task.title}`"
              @select="toggleChild(child.task, child.progress)"
            >
              <span class="progress-option-icon" aria-hidden="true">
                <Check v-if="child.progress.done" :size="14" />
                <span v-else class="progress-option-dot" />
              </span>
              <span class="progress-child-title">{{ child.task.title }}</span>
            </DropdownMenuItem>
          </template>
          <DropdownMenuRadioGroup
            v-else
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
                <DropdownMenuItemIndicator>
                  <Check :size="14" />
                </DropdownMenuItemIndicator>
              </span>
              <span>{{ name }}</span>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
    <div v-else class="progress-row">
      <ListChecks v-if="progress.automatic" :size="15" aria-hidden="true" />
      <Milestone v-else :size="15" aria-hidden="true" />
      <span>{{ label }}</span>
      <span v-if="progress.automatic" class="progress-percent"
        >{{ progress.percent }}%</span
      >
    </div>
  </div>
</template>

<style scoped>
.task-progress {
  min-width: 0;
  margin-block: 4px 0;
  color: var(--muted);
  font-size: 12px;
}
.progress-row {
  display: flex;
  width: 100%;
  min-height: 33px;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
  border-top: 1px solid var(--line);
  text-align: left;
  color: var(--text);
}
.progress-row > span:nth-child(2) {
  flex: 1;
}
.progress-row > svg:first-child,
.progress-percent {
  color: var(--accent);
}
.progress-trigger:hover,
.progress-trigger[data-state="open"] {
  color: var(--accent);
}
.progress-trigger:hover > span:nth-child(2),
.progress-trigger[data-state="open"] > span:nth-child(2) {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.progress-percent {
  font-variant-numeric: tabular-nums;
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
.progress-child-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
