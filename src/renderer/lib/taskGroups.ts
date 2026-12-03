import type { Task } from "../../domain/model";
import { taskAncestorIds } from "../../domain/recurrence";

type TaskGroup<T> = { item: T; children: TaskGroup<T>[] };

export function taskGroups<T>(
  items: T[],
  taskId: (item: T) => string,
  tasks: ReadonlyMap<string, Task>,
  ancestorIds?: (item: T) => readonly string[],
) {
  const groups = new Map<string, TaskGroup<T>>(
    items.map((item) => [taskId(item), { item, children: [] }]),
  );
  const roots: TaskGroup<T>[] = [];
  for (const [id, group] of groups) {
    const parentId = (
      ancestorIds?.(group.item) ?? taskAncestorIds(tasks, id)
    ).find((parent) => groups.has(parent));
    if (parentId) groups.get(parentId)!.children.push(group);
    else roots.push(group);
  }
  return roots;
}

export function taskGroupItems<T>(groups: TaskGroup<T>[]): T[] {
  return groups.flatMap(({ item, children }) => [
    item,
    ...taskGroupItems(children),
  ]);
}

export function taskGroupRows<T>(
  groups: TaskGroup<T>[],
  depth = 0,
  ancestors: readonly boolean[] = [],
): {
  item: T;
  depth: number;
  branch: readonly boolean[];
  hasChildren: boolean;
}[] {
  return groups.flatMap(({ item, children }, index) => {
    const branch = depth ? [...ancestors, index === groups.length - 1] : [];
    return [
      { item, depth, branch, hasChildren: children.length > 0 },
      ...taskGroupRows(children, depth + 1, branch),
    ];
  });
}
