import type { ProgressStage, State, Task } from "./model";
import {
  effectiveRecurrences,
  occurrenceStages,
  repeatTaskStatuses,
  taskAncestorIds,
} from "./recurrence";

export function taskProgressReader(state: State, today: string) {
  const tasks = new Map(state.tasks.map((task) => [task.id, task]));
  const children = new Map<string, Task[]>();
  for (const task of state.tasks) {
    if (!task.parentId) continue;
    const siblings = children.get(task.parentId) ?? [];
    siblings.push(task);
    children.set(task.parentId, siblings);
  }
  const repeats = effectiveRecurrences(state.tasks);
  const statuses = repeatTaskStatuses(state, today);
  const todayItems = new Set(
    state.arrangements
      .filter((item) => item.recurrence && item.date === today)
      .map((item) => item.taskId),
  );
  const rounds = new Map<string, Map<string, ProgressStage>>();

  return (task: Task, date?: string) => {
    const rootId = repeats.get(task.id)?.sourceId;
    const repeat = rootId ? statuses.get(rootId) : undefined;
    const arrangedToday = todayItems.has(task.id);
    const roundDate = rootId
      ? (date ??
        repeat?.undo ??
        repeat?.target ??
        (arrangedToday ? today : null))
      : null;
    let stages: Map<string, ProgressStage> | undefined;
    if (rootId && roundDate) {
      const key = `${roundDate}:${rootId}`;
      stages = rounds.get(key);
      if (!stages) {
        stages = occurrenceStages(state, rootId, roundDate);
        rounds.set(key, stages);
      }
    }
    const stageFor = (member: Task) =>
      rootId
        ? (stages?.get(member.id) ?? 0)
        : member.status === "done"
          ? 4
          : member.progressStage;
    const stage = stageFor(task);
    const done = stage === 4;
    const directChildren = children.get(task.id) ?? [];
    const automatic = directChildren.length > 0;
    const completedChildren = directChildren.filter(
      (child) => stageFor(child) === 4,
    );
    const allChildrenDone =
      automatic && completedChildren.length === directChildren.length;
    let percent = stage * 25;
    if (automatic && !done) {
      const largest = directChildren.reduce(
        (max, child) => Math.max(max, child.progressWeight),
        0,
      );
      const sum = (items: Task[]) =>
        items.reduce(
          (total, { progressWeight }) => total + progressWeight / largest,
          0,
        );
      const share = (99 * sum(completedChildren)) / sum(directChildren);
      percent = allChildrenDone ? 99 : Math.round(share * 100) / 100;
    }
    const ancestorDone = taskAncestorIds(tasks, task.id).some((id) => {
      const ancestor = tasks.get(id);
      return ancestor && stageFor(ancestor) === 4;
    });
    const canChange = rootId
      ? Boolean(
          repeat &&
          roundDate &&
          !repeat.stopped &&
          (rootId === task.id
            ? repeat.undo === roundDate ||
              (repeat.canComplete && repeat.target === roundDate)
            : arrangedToday && roundDate === today && !ancestorDone),
        )
      : task.status !== "abandoned" && !ancestorDone;
    return {
      stage,
      done,
      automatic,
      allChildrenDone,
      percent,
      roundDate,
      canChange,
    };
  };
}

export type TaskProgress = ReturnType<ReturnType<typeof taskProgressReader>>;
