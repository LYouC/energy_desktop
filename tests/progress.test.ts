import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { applyAgentTurn } from "../src/agent/turn";
import {
  emptyState,
  newTask,
  type Command,
  type ProgressStage,
  type Task,
} from "../src/domain/model";
import { applyCommand } from "../src/domain/operations";
import { taskProgressReader } from "../src/domain/progress";
import { WorkspaceDatabase } from "../src/persistence/storage";

const monday = "2026-11-23";
const tuesday = "2026-11-24";
const nextMonday = "2026-11-30";
const weekly = { type: "weekly", weekdays: [1] } as const;

function fixture() {
  let state = emptyState();
  const execute = (command: Command, today = monday) => {
    state = applyCommand(state, command, today);
  };
  const task = (id: string) => state.tasks.find((item) => item.id === id)!;
  const add = (
    id: string,
    parentId: string | null = null,
    fields: Partial<Task> = {},
  ) =>
    execute({
      type: "saveTask",
      task: { ...newTask(parentId), id, title: id, ...fields },
    });
  const save = (id: string, fields: Partial<Task>) =>
    execute({ type: "saveTask", task: { ...task(id), ...fields } });
  const stage = (
    id: string,
    stage: ProgressStage,
    date?: string,
    today = monday,
  ) =>
    execute(
      {
        type: "saveTask",
        task: { ...task(id), progressEnabled: true },
        progress: { stage, date },
      },
      today,
    );
  const read = (id: string, today = monday) =>
    taskProgressReader(state, today)(task(id));
  const done = (id: string, done = true, date?: string, today = monday) =>
    execute(
      date
        ? { type: "setOccurrenceDone", taskId: id, date, done }
        : { type: "setTaskDone", taskId: id, done },
      today,
    );
  return {
    execute,
    task,
    add,
    save,
    stage,
    read,
    done,
    get state() {
      return state;
    },
  };
}

test("手动档位可与暂停等待并存，关闭后保留，勾选和最后一档可以互换", () => {
  const f = fixture();
  f.add("普通");
  f.add("重复", null, {
    recurrence: { type: "weekly", weekdays: [...weekly.weekdays] },
  });
  assert.equal(f.task("普通").progressEnabled, false);
  assert.equal(f.task("重复").progressEnabled, false);
  f.save("普通", { status: "waiting" });
  f.stage("普通", 3);
  assert.equal(f.task("普通").status, "waiting");
  f.save("普通", { progressEnabled: false });
  f.save("普通", { progressEnabled: true });
  assert.equal(f.read("普通").stage, 3);
  for (const [id, due] of [
    ["普通", undefined],
    ["重复", monday],
  ] as const) {
    f.stage(id, 4, due);
    assert.equal(f.read(id).done, true);
    f.stage(id, 3, due);
    assert.equal(f.read(id).done, false);
    assert.equal(f.read(id).stage, 3);
    f.done(id, true, due);
    assert.equal(f.read(id).stage, 4);
    f.save(id, { progressEnabled: false });
    f.done(id, false, due);
    f.save(id, { progressEnabled: true });
    assert.equal(f.read(id).stage, 0);
  }
  assert.deepEqual(f.state.repeatCompletions, []);
});

for (const repeating of [false, true]) {
  test(`${repeating ? "重复轮次" : "普通任务"}只汇总直接子项，支持等权、自定义权重和各层归零`, () => {
    const f = fixture();
    const date = repeating ? monday : undefined;
    f.add("父", null, {
      ...(repeating && { recurrence: { type: "daily" } }),
    });
    f.add("甲", "父");
    f.add("乙", "父");
    f.add("丙", "父");
    f.add("孙", "甲");
    assert.equal(f.read("父").visible, true);
    f.done("孙", true, date);
    assert.equal(f.read("甲").percent, 99);
    assert.equal(f.read("父").percent, 0);
    f.done("甲", true, date);
    f.done("乙", true, date);
    assert.equal(f.read("父").percent, 66);
    f.done("丙", true, date);
    assert.equal(f.read("父").percent, 99);
    assert.equal(f.read("父").allChildrenDone, true);
    f.done("甲", false, date);
    f.done("乙", false, date);
    f.stage("乙", 2, date);
    f.save("乙", { progressWeight: 0.2 });
    f.save("丙", { progressWeight: 0.35 });
    assert.equal(f.read("父").percent, 35);
    assert.equal(f.read("乙").stage, 2);
    assert.throws(() => f.save("丙", { progressWeight: 0 }));
    assert.throws(() => f.save("丙", { progressWeight: 0.351 }));
    assert.throws(() => f.save("丙", { progressWeight: 0.8 }), /权重合计/);
    f.save("甲", { progressWeight: 0.15 });
    f.done("甲", true, date);
    f.done("乙", true, date);
    assert.equal(f.read("父").percent, 70);
    assert.equal(f.read("父").done, false);
    f.done("父", true, date);
    assert.equal(f.read("父").percent, 100);
    f.add("后来新增", "甲", { progressEnabled: true });
    for (const id of ["甲", "乙", "丙", "孙", "后来新增"])
      assert.equal(f.read(id).done, true);
    f.done("父", false, date);
    f.done("父", false, date);
    for (const id of ["父", "甲", "乙", "丙", "孙", "后来新增"])
      assert.equal(f.read(id).percent, 0);
    assert.equal(f.task("乙").progressEnabled, false);
    assert.equal(f.task("丙").progressWeight, 0.35);
    f.execute({ type: "deleteTask", id: "甲" });
    f.execute({ type: "deleteTask", id: "乙" });
    f.save("丙", { parentId: null });
    assert.equal(f.read("父").automatic, false);
    assert.equal(f.read("父").stage, 0);
  });
}

test("重复轮跳过、改规则及停止后恢复同一应做日期的进度", () => {
  const f = fixture();
  f.add("父", null, { recurrence: { type: "daily" }, progressEnabled: true });
  f.add("子", "父");
  f.add("手动", "父");
  f.done("子", true, monday);
  f.stage("手动", 2, monday);
  const assertProgress = () => {
    assert.equal(f.read("父").percent, 49);
    assert.equal(f.read("手动").stage, 2);
    assert.equal(
      f.state.arrangements.find(({ taskId }) => taskId === "子")?.done,
      true,
    );
  };
  f.execute({ type: "skipOccurrence", taskId: "父", date: monday });
  assert.throws(() => f.stage("手动", 3, monday), /无法调整/);
  f.execute({ type: "restoreOccurrence", taskId: "父", date: monday });
  assertProgress();
  f.save("父", { recurrence: { type: "weekly", weekdays: [2] } });
  assert.equal(f.read("父").roundDate, tuesday);
  f.save("父", { recurrence: { type: "daily" } });
  assertProgress();
  f.execute({ type: "stopRecurrence", taskId: "父" });
  f.execute({ type: "resumeRecurrence", taskId: "父" });
  assertProgress();
  assert.equal(f.read("父", tuesday).percent, 0);
});

test("SQLite 重启后保留周一部分进度，周二补勾与撤销只操作周一", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "xixu-progress-"));
  const file = path.join(dir, "workspace.db");
  let today = monday;
  let db = new WorkspaceDatabase(file, () => today);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const execute = (command: Command) => db.execute(db.load().revision, command);
  const parent = {
    ...newTask(),
    title: "周一",
    recurrence: { type: "weekly" as const, weekdays: [1] },
    progressEnabled: true,
  };
  const children = ["甲", "乙", "丙"].map((title) => ({
    ...newTask(parent.id),
    title,
  }));
  for (const task of [parent, ...children]) execute({ type: "saveTask", task });
  const mark = (taskId: string, done = true) =>
    execute({ type: "setOccurrenceDone", taskId, date: monday, done });
  mark(children[0].id);
  mark(children[1].id);
  const third = db.load().tasks.find(({ id }) => id === children[2].id)!;
  execute({
    type: "saveTask",
    task: third,
    progress: { stage: 3, date: monday },
  });
  db.close();
  today = tuesday;
  db = new WorkspaceDatabase(file, () => today);
  const read = (task: Task) => taskProgressReader(db.load(), today)(task);
  assert.equal(read(parent).roundDate, monday);
  assert.equal(read(parent).percent, 66);
  assert.equal(read(third).stage, 3);
  assert.equal(read(third).canChange, false);
  assert.throws(
    () =>
      execute({
        type: "saveTask",
        task: db.load().tasks.find(({ id }) => id === third.id)!,
        progress: { stage: 4, date: monday },
      }),
    /无法调整/,
  );
  assert.equal(db.load().arrangements.length, 0);
  mark(parent.id);
  mark(parent.id);
  assert.equal(read(parent).percent, 100);
  assert.deepEqual(db.load().repeatCompletions, [
    { taskId: parent.id, date: monday, completedOn: tuesday },
  ]);
  mark(parent.id, false);
  assert.equal(read(parent).percent, 0);
  assert.equal(read(third).stage, 0);
  mark(parent.id);
  today = nextMonday;
  assert.equal(read(parent).roundDate, nextMonday);
  assert.equal(read(parent).percent, 0);
  assert.equal(db.load().repeatCompletions.length, 1);
});

test("Agent 普通恢复与重复轮次撤销共用整组归零规则", () => {
  const f = fixture();
  f.add("普通");
  f.add("普通子项", "普通");
  f.add("重复", null, { recurrence: { type: "daily" } });
  f.add("重复子项", "重复");
  f.done("普通");
  f.done("重复", true, monday);
  const state = applyAgentTurn(
    f.state,
    f.state.activeSessionId,
    "撤销两个父任务的完成。",
    {
      text: "已恢复。",
      actions: [
        {
          type: "adjustTask",
          mode: "direct",
          taskId: "普通",
          patch: { status: "todo" },
        },
        {
          type: "setOccurrenceDone",
          mode: "direct",
          taskId: "重复",
          date: monday,
          done: false,
        },
      ],
    },
    undefined,
    monday,
  );
  for (const task of state.tasks)
    assert.equal(taskProgressReader(state, monday)(task).percent, 0);
});

test("接受撤销方案前重新核对整组范围，多个调整合并时也会回滚", () => {
  const f = fixture();
  f.add("普通");
  f.add("重复", null, { recurrence: { type: "daily" } });
  f.add("待移动");
  f.done("普通");
  f.done("重复", true, monday);
  const state = applyAgentTurn(
    f.state,
    f.state.activeSessionId,
    "先看看调整方案。",
    {
      text: "请确认调整。",
      actions: [
        {
          type: "adjustTask",
          mode: "proposal",
          reason: "整理所属任务。",
          taskId: "待移动",
          patch: { parentId: "重复" },
        },
        {
          type: "proposal",
          reason: "恢复这轮推进。",
          actions: [
            {
              type: "setOccurrenceDone",
              taskId: "重复",
              date: monday,
              done: false,
            },
          ],
        },
        {
          type: "adjustTask",
          mode: "proposal",
          reason: "重新推进任务。",
          taskId: "普通",
          patch: { status: "todo" },
        },
      ],
    },
    undefined,
    monday,
  );
  const proposal = state.proposals.at(-1)!;
  const [move, repeat, ordinary] = proposal.cards;
  const accept = (input: typeof state, cardIds: string[]) =>
    applyCommand(
      input,
      { type: "resolve", proposalId: proposal.id, cardIds, accept: true },
      monday,
    );
  assert.throws(
    () => accept(state, [move.id, repeat.id]),
    /子任务的完成范围已变化/,
  );
  assert.equal(state.tasks.find(({ id }) => id === "待移动")?.parentId, null);
  const withChild = applyCommand(
    state,
    {
      type: "saveTask",
      task: { ...newTask("普通"), title: "提交方案后添加" },
    },
    monday,
  );
  assert.throws(
    () => accept(withChild, [ordinary.id]),
    /子任务的完成范围已变化/,
  );
});

test("同时接受跨组移动与旧轮次完成时，整批回滚", () => {
  const f = fixture();
  for (const id of ["来源", "目标"])
    f.add(id, null, { recurrence: { type: "daily" } });
  f.add("分组", "来源");
  f.add("叶子", "分组");
  const state = applyAgentTurn(
    f.state,
    f.state.activeSessionId,
    "先让我确认调整。",
    {
      text: "请确认。",
      actions: [
        {
          type: "adjustTask",
          mode: "proposal",
          reason: "调整所属。",
          taskId: "分组",
          patch: { parentId: "目标" },
        },
        {
          type: "proposal",
          reason: "记录当前轮次。",
          actions: [
            {
              type: "setOccurrenceDone",
              taskId: "叶子",
              date: monday,
              done: true,
            },
          ],
        },
      ],
    },
    undefined,
    monday,
  );
  const proposal = state.proposals.at(-1)!;
  assert.throws(
    () =>
      applyCommand(
        state,
        {
          type: "resolve",
          proposalId: proposal.id,
          cardIds: proposal.cards.map(({ id }) => id),
          accept: true,
        },
        monday,
      ),
    /重复轮次所属任务已变化/,
  );
  assert.equal(state.tasks.find(({ id }) => id === "分组")?.parentId, "来源");
  assert.deepEqual(state.repeatTaskProgress, []);
});
