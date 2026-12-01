<script setup lang="ts">
import { ref } from "vue";
import { MessageCircleMore, Sparkles } from "lucide-vue-next";

const emit = defineEmits<{ open: [] }>();
const track = ref<HTMLElement>();
const position = ref({ x: 1, y: 1 });
let gesture:
  | { id: number; x: number; y: number; offsetX: number; offsetY: number }
  | undefined;
let moved = false;

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return;
  const button = event.currentTarget as HTMLButtonElement;
  const bounds = button.getBoundingClientRect();
  gesture = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    offsetX: event.clientX - bounds.left,
    offsetY: event.clientY - bounds.top,
  };
  moved = false;
  button.setPointerCapture(event.pointerId);
}

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function drag(event: PointerEvent) {
  if (!track.value || !gesture || gesture.id !== event.pointerId) return;
  if (
    !moved &&
    Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 7
  )
    return;
  moved = true;
  const bounds = track.value.getBoundingClientRect();
  const button = event.currentTarget as HTMLButtonElement;
  position.value = {
    x: clamp(
      (event.clientX - bounds.left - gesture.offsetX) /
        Math.max(1, bounds.width - button.offsetWidth),
    ),
    y: clamp(
      (event.clientY - bounds.top - gesture.offsetY) /
        Math.max(1, bounds.height - button.offsetHeight),
    ),
  };
}

function finish(event: PointerEvent) {
  if (gesture?.id === event.pointerId) gesture = undefined;
}

function activate(event: MouseEvent) {
  if (!moved || !event.detail) emit("open");
}

function moveByKey(event: KeyboardEvent) {
  const offsets: Record<string, [number, number]> = {
    ArrowLeft: [-0.1, 0],
    ArrowRight: [0.1, 0],
    ArrowUp: [0, -0.1],
    ArrowDown: [0, 0.1],
  };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  position.value = {
    x: clamp(position.value.x + offset[0]),
    y: clamp(position.value.y + offset[1]),
  };
}
</script>

<template>
  <div ref="track" class="agent-launcher-track">
    <button
      id="agent-launcher"
      class="agent-launcher"
      type="button"
      aria-label="打开 Agent 对话"
      aria-haspopup="dialog"
      title="打开 Agent 对话 · 可拖动"
      :style="{ '--launcher-x': position.x, '--launcher-y': position.y }"
      @pointerdown="start"
      @pointermove="drag"
      @pointerup="finish"
      @pointercancel="finish"
      @lostpointercapture="finish"
      @keydown="moveByKey"
      @click="activate"
    >
      <MessageCircleMore :size="28" aria-hidden="true" />
      <Sparkles class="agent-launcher-spark" :size="13" aria-hidden="true" />
    </button>
  </div>
</template>
