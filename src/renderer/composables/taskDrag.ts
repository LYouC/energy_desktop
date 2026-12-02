import { onBeforeUnmount, shallowRef } from "vue";

type Section = "recent" | "pending";
type Drag = {
  id: string;
  from: Section;
  title: string;
  x: number;
  y: number;
  target: Section | null;
};

export function useTaskDrag(transfer: (id: string, target: Section) => void) {
  const dragging = shallowRef<Drag>();
  let gesture:
    | {
        id: number;
        x: number;
        y: number;
        source: HTMLElement;
        scroll: Element;
        from: Section;
        taskId: string;
      }
    | undefined;
  let frame = 0;
  let clickTimer = 0;

  function stopSuppressingClick() {
    window.removeEventListener("click", preventDragClick, true);
    window.clearTimeout(clickTimer);
  }

  function update(x: number, y: number) {
    const current = dragging.value;
    if (!current) return;
    const target = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-task-drop]")?.dataset.taskDrop;
    const destination = current.from === "recent" ? "pending" : "recent";
    dragging.value = {
      ...current,
      x,
      y,
      target: target === destination ? destination : null,
    };
  }

  function scrollWhileDragging() {
    const current = dragging.value;
    if (!current || !gesture) return;
    const { top, bottom, left, right } = gesture.scroll.getBoundingClientRect();
    if (current.x >= left && current.x <= right) {
      const delta = current.y < top + 44 ? -9 : current.y > bottom - 44 ? 9 : 0;
      if (delta) {
        gesture.scroll.scrollTop += delta;
        update(current.x, current.y);
      }
    }
    frame = requestAnimationFrame(scrollWhileDragging);
  }

  function move(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    if (!dragging.value) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 7)
        return;
      gesture.source.setPointerCapture(event.pointerId);
      dragging.value = {
        id: gesture.taskId,
        from: gesture.from,
        title: gesture.source.textContent?.trim() ?? "",
        x: event.clientX,
        y: event.clientY,
        target: null,
      };
      frame = requestAnimationFrame(scrollWhileDragging);
    }
    update(event.clientX, event.clientY);
  }

  function cancel() {
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    window.removeEventListener("blur", cancel);
    gesture = undefined;
    dragging.value = undefined;
  }

  function finish(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    if (event.type === "pointerup") update(event.clientX, event.clientY);
    const current = dragging.value;
    cancel();
    if (!current || event.type !== "pointerup") return;
    window.addEventListener("click", preventDragClick, true);
    clickTimer = window.setTimeout(stopSuppressingClick, 0);
    if (current.target) transfer(current.id, current.target);
  }

  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    const source =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-transfer-task]")
        : null;
    const scroll = source?.closest(".main-scroll");
    const taskId = source?.dataset.transferTask;
    const from = source?.dataset.transferFrom;
    if (
      !source ||
      !scroll ||
      !taskId ||
      (from !== "recent" && from !== "pending")
    )
      return;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      source,
      scroll,
      from,
      taskId,
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", cancel);
  }

  function preventDragClick(event: MouseEvent) {
    if (!event.detail) return;
    event.preventDefault();
    event.stopPropagation();
    stopSuppressingClick();
  }

  onBeforeUnmount(() => {
    cancel();
    stopSuppressingClick();
  });
  return { dragging, begin, cancel };
}
