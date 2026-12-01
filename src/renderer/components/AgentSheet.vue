<script setup lang="ts">
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from "reka-ui";

const open = defineModel<boolean>("open", { required: true });

function restoreFocus(event: Event) {
  event.preventDefault();
  document.getElementById("agent-launcher")?.focus({ preventScroll: true });
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="agent-sheet-overlay" />
      <DialogContent class="agent-sheet" @close-auto-focus="restoreFocus">
        <DialogTitle class="sr-only">Agent 对话</DialogTitle>
        <DialogDescription class="sr-only"
          >当前会话及消息输入</DialogDescription
        >
        <slot />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
