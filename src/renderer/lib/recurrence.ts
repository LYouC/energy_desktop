import {
  statusLabels,
  taskSubtreeIds,
  type RecurrenceRule,
  type Task,
} from "../../domain/model";
import { effectiveRecurrences } from "../../domain/recurrence";

export const weekdays = [
  [1, "周一"],
  [2, "周二"],
  [3, "周三"],
  [4, "周四"],
  [5, "周五"],
  [6, "周六"],
  [0, "周日"],
] as const;

export function recurrenceLabel(rule: RecurrenceRule) {
  if (rule.type === "daily") return "每天";
  if (rule.type === "range") return `${rule.start} 至 ${rule.end} · 每天`;
  const days = weekdays.filter(([day]) => rule.weekdays.includes(day));
  const workweek =
    days.length === 5 && days.every(([day]) => day >= 1 && day <= 5);
  return workweek ? "每周一至周五" : days.map(([, label]) => label).join("、");
}

export function affectedRecurringTasks(tasks: Task[], ids: string[]) {
  const affected = taskSubtreeIds(tasks, ids);
  const recurrences = effectiveRecurrences(tasks);
  return tasks.filter(
    (task) => recurrences.get(task.id) && affected.has(task.id),
  );
}

export function taskStatusLabel(
  task: Task,
  repeats: boolean,
  done: boolean,
  arrangedToday = false,
) {
  if (repeats) {
    if (arrangedToday) return done ? "今日已完成" : "今日待推进";
    return done ? "本轮已完成" : "今天未安排";
  }
  return arrangedToday && !done ? "今日待推进" : statusLabels[task.status];
}
