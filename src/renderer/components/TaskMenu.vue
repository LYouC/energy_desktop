<script setup lang="ts">
import { Ellipsis } from "lucide-vue-next";
import {
  DropdownMenuRoot,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "reka-ui";
import type { Task } from "../../domain/model";
import { useWorkspace } from "@/stores/workspace";

const props = defineProps<{ task: Task; arrangement?: boolean }>();
const emit = defineEmits<{
  edit: [task: Task];
  delete: [id: string];
  history: [id: string];
}>();
const store = useWorkspace();
async function toggleRepeat() {
  try {
    await store.dispatch({
      type: store.isRecurrenceStopped(props.task.id)
        ? "resumeRecurrence"
        : "stopRecurrence",
      taskId: props.task.id,
    });
  } catch {
    // The workspace displays the failure and reloads the latest data.
  }
}
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger
      class="icon-button task-more"
      :aria-label="`${task.title}的${arrangement ? '安排' : '任务'}操作`"
      :data-task-menu-id="task.id"
    >
      <Ellipsis :size="18" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        class="child-actions-menu"
        align="end"
        :side-offset="4"
      >
        <DropdownMenuItem @select="emit('edit', task)">
          {{ task.recurrence ? "编辑重复任务" : "编辑任务" }}
        </DropdownMenuItem>
        <slot />
        <template v-if="task.recurrence">
          <DropdownMenuItem @select="emit('history', task.id)"
            >查看完成记录</DropdownMenuItem
          >
          <DropdownMenuItem @select="toggleRepeat">
            {{ store.isRecurrenceStopped(task.id) ? "恢复重复" : "停止重复" }}
          </DropdownMenuItem>
        </template>
        <DropdownMenuSeparator class="task-menu-separator" />
        <DropdownMenuItem
          class="delete-task-action"
          @select="emit('delete', task.id)"
        >
          {{
            task.parentId
              ? "删除子任务"
              : task.recurrence
                ? "删除重复任务"
                : "删除任务"
          }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
