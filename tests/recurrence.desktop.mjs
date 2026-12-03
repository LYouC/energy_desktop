import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDir = await mkdtemp(path.join(tmpdir(), "xixu-recurrence-desktop-"));
let app;
let page;
const errors = [];
async function launch() {
  app = await electron.launch({
    args: ["."],
    env: { ...process.env, XIXU_DATA_DIR: dataDir, XIXU_API_KEY: "" },
  });
  page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(page.getByRole("heading", { name: "今日任务" })).toBeVisible();
}

async function expectInlineTag(row, text = "重复") {
  const line = row.locator(".task-title-line");
  await expect(line.locator(".recurrence-tag")).toHaveText(text);
  await expect
    .poll(() =>
      line.evaluate((element) => {
        const [name, tag] = Array.from(element.children, (child) =>
          child.getBoundingClientRect(),
        );
        return (
          tag.left >= name.right &&
          tag.top < name.bottom &&
          tag.bottom > name.top
        );
      }),
    )
    .toBe(true);
}

try {
  await launch();
  const taskMenu = (title) =>
    page.getByRole("button", { name: `${title}的任务操作`, exact: true });
  const historyDialog = () => page.getByRole("dialog", { name: "完成记录" });
  async function openHistory(title, count) {
    await taskMenu(title).click();
    await page.getByRole("menuitem", { name: "查看完成记录" }).click();
    await expect(historyDialog().getByRole("listitem")).toHaveCount(count);
  }
  const editor = page.locator(".detail-page");
  await page
    .getByRole("button", { name: "记下一件事", exact: true })
    .first()
    .click();
  await editor.getByLabel("任务名称").fill("整理纪要");
  await expect(editor.getByText("安排一次推进", { exact: true })).toHaveCount(
    0,
  );
  await expect(editor.getByLabel("本次阶段目标")).toHaveCount(0);
  await editor.getByRole("button", { name: "保存任务" }).click();
  await expect(editor).toBeHidden();

  await page.getByRole("button", { name: /所有任务/ }).click();
  await taskMenu("整理纪要").click();
  await page.getByRole("menuitem", { name: "加入待推进" }).click();
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  await editor.getByLabel("任务名称").fill("练英语");
  await editor
    .getByRole("combobox", { name: "重要性", exact: true })
    .selectOption("high");
  const frequency = editor.getByRole("combobox", { name: "重复", exact: true });
  await frequency.selectOption("weekly");
  await editor.getByRole("checkbox", { name: "周一", exact: true }).check();
  await frequency.selectOption("range");
  await expect(editor.getByLabel("重复开始日期")).toBeVisible();
  await expect(editor.getByLabel("重复结束日期")).toBeVisible();
  await frequency.selectOption("daily");
  await editor.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(editor).toBeHidden();
  let template = page.locator(".task-list-row").filter({ hasText: "练英语" });
  await openHistory("练英语", 0);
  await expect(historyDialog()).toContainText("还没有完成记录");
  await page.keyboard.press("Escape");
  await expect(taskMenu("练英语")).toBeFocused();
  await page
    .getByRole("combobox", { name: "按任务类型筛选" })
    .selectOption("single");
  await expect(template).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "按任务类型筛选" })
    .selectOption("repeated");
  await page
    .getByRole("combobox", { name: "按重要性筛选" })
    .selectOption("high");
  await expect(template).toHaveCount(1);
  await expectInlineTag(template);
  const search = page.getByRole("textbox", { name: "搜索任务" });
  await search.fill("不存在");
  await expect(template).toHaveCount(0);
  await search.clear();

  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const occurrence = page
    .locator("article.task-card")
    .filter({ hasText: "练英语" });
  await expectInlineTag(occurrence);
  await expect(occurrence.locator(".stage-goal")).toHaveCount(0);
  await occurrence.getByRole("button", { name: "练英语的安排操作" }).click();
  await page.getByRole("menuitem", { name: "上移安排" }).click();
  await expect(page.locator(".task-card.focused")).toContainText("练英语");
  await expectInlineTag(page.locator(".task-card.focused"));
  await occurrence.getByRole("button", { name: "练英语的安排操作" }).click();
  await page.getByRole("menuitem", { name: "下移安排" }).click();
  await expect(page.locator(".task-card.focused")).toContainText("整理纪要");
  await page.getByRole("button", { name: "管理", exact: true }).click();
  await expectInlineTag(
    page.locator(".select-card").filter({ hasText: "练英语" }),
  );
  const management = page.getByRole("toolbar", { name: "批量管理任务" });
  await management.getByRole("button", { name: "全选", exact: true }).click();
  await expect(
    management.getByRole("button", { name: "删除 1 项普通任务" }),
  ).toBeVisible();
  await management.getByRole("button", { name: "跳过 1 项重复安排" }).click();
  await expect(
    management.getByRole("button", { name: "删除 1 项普通任务" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await occurrence.getByRole("button", { name: "练英语的安排操作" }).click();
  await page.getByRole("menuitem", { name: "跳过今天", exact: true }).click();
  await expect(occurrence).toHaveCount(0);
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(occurrence).toHaveCount(1);
  await occurrence.getByRole("button", { name: "练英语", exact: true }).click();
  let repeatEditor = page.locator(".detail-page");
  await expect(repeatEditor.getByLabel("任务名称")).toHaveValue("练英语");
  await expect(repeatEditor.getByLabel("本次范围")).toHaveCount(0);
  await repeatEditor.getByLabel("说明").fill("跟读五分钟");
  await repeatEditor
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  await occurrence.getByRole("button", { name: "完成本次安排" }).click();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(template).toContainText("今日已完成");
  await openHistory("练英语", 1);
  await page.keyboard.press("Escape");
  await template.click();
  await expect(repeatEditor.getByLabel("说明")).toHaveValue("跟读五分钟");
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await taskMenu("练英语").click();
  await page.getByRole("menuitem", { name: "停止重复", exact: true }).click();
  await expect(template).toContainText("已停止");
  await expect(template.locator(".recurrence-stopped-icon")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "练英语的本轮完成状态" }),
  ).toHaveCount(0);
  await app.close();
  app = undefined;

  await launch();
  template = page.locator(".task-list-row").filter({ hasText: "练英语" });
  repeatEditor = page.locator(".detail-page");
  const restored = page
    .locator("article.task-card")
    .filter({ hasText: "练英语" });
  await page.locator(".today-completed summary").click();
  await expect(restored).toBeVisible();
  await expect(restored.getByRole("img", { name: "已停止重复" })).toBeVisible();
  await expect(
    restored.getByRole("button", { name: "恢复本次安排" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await openHistory("练英语", 1);
  await page.keyboard.press("Escape");
  await taskMenu("练英语").click();
  await page.getByRole("menuitem", { name: "恢复重复", exact: true }).click();
  await expect(template).toContainText("今日已完成");
  await expect(
    page.getByRole("checkbox", { name: "练英语的本轮完成状态" }),
  ).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("按完成状态筛选").selectOption("done");
  await expect(template).toContainText("今日已完成");
  await page.getByLabel("按完成状态筛选").selectOption("all");

  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const ordinary = page
    .locator("article.task-card")
    .filter({ hasText: "整理纪要" });
  await ordinary.getByRole("button", { name: "整理纪要", exact: true }).click();
  const editOrdinary = page.locator(".detail-page");
  await editOrdinary
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("weekly");
  const tomorrow = await page.evaluate(() => (new Date().getDay() + 1) % 7);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  await editOrdinary
    .getByRole("checkbox", { name: weekdays[tomorrow], exact: true })
    .check();
  await editOrdinary
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  await expect(ordinary).toHaveCount(0);

  // 用保存的 Agent 方案验证真实 IPC、方案卡和部分接受。
  await page.evaluate(async () => {
    const state = await window.desktop.load();
    const task = state.tasks.find((item) => item.title === "整理纪要");
    const occurrence = state.arrangements.find(
      (item) => item.recurrence && item.scope === "练英语",
    );
    const sessionId = state.activeSessionId;
    const proposalId = crypto.randomUUID();
    const pending = {
      date: occurrence.date,
      scope: "",
      children: [],
    };
    await window.desktop.execute(state.revision, {
      type: "reply",
      message: {
        id: crypto.randomUUID(),
        sessionId,
        role: "assistant",
        text: "两项建议待确认。",
        createdAt: new Date().toISOString(),
        proposalId,
      },
      proposal: {
        id: proposalId,
        sessionId,
        createdAt: new Date().toISOString(),
        cards: [
          {
            ...pending,
            id: crypto.randomUUID(),
            label: "设置重复规则「整理纪要」",
            type: "updateRecurrence",
            taskId: task.id,
            taskVersion: task.version,
            recurrence: { type: "daily" },
          },
          {
            ...pending,
            id: crypto.randomUUID(),
            label: "记录今日完成状态「练英语」",
            type: "setOccurrenceDone",
            taskId: occurrence.taskId,
            taskVersion: state.tasks.find(({ id }) => id === occurrence.taskId)
              .version,
            occurrence,
            done: false,
          },
        ].map((change) => ({
          id: crypto.randomUUID(),
          taskId: change.taskId,
          title: change.label,
          reason: "用户希望先看建议",
          status: "pending",
          changes: [change],
        })),
      },
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  const plan = page.locator(".proposal");
  await expect(plan).toContainText("每天");
  await expect(plan).toContainText("恢复为未完成");
  await plan.getByRole("button", { name: "接受", exact: true }).first().click();
  await expect(plan.locator(".proposal-change").first()).toContainText(
    "已接受",
  );
  await expect(
    plan
      .locator(".proposal-change")
      .last()
      .getByRole("button", { name: "接受", exact: true }),
  ).toBeVisible();
  const accepted = await page.evaluate(() => window.desktop.load());
  expect(
    accepted.tasks.find((item) => item.title === "整理纪要").recurrence,
  ).toEqual({ type: "daily" });
  expect(
    accepted.arrangements.find(
      (item) => item.recurrence && item.scope === "练英语",
    ).done,
  ).toBe(true);
  await plan.getByRole("button", { name: "拒绝", exact: true }).click();
  await expect(plan.locator(".proposal-change").last()).toContainText("已拒绝");
  await page.getByRole("button", { name: "关闭对话" }).click();

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("主题").selectOption("dark");
  await page.getByRole("button", { name: "保存设置" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 900 });
  await expectInlineTag(ordinary);
  await page.locator(".today-completed summary").click();
  await expectInlineTag(restored);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const main = document.querySelector(".main-scroll");
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          main.scrollWidth <= main.clientWidth
        );
      }),
    )
    .toBe(true);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.locator(".task-list-row").filter({ hasText: "整理纪要" }).click();
  const taskEditor = page.locator(".detail-page");
  await taskEditor.getByRole("button", { name: "添加子任务" }).click();
  await taskEditor.getByLabel("子任务 1 名称").fill("检查行动项");
  await taskEditor
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const childRow = page
    .locator(".task-list-row")
    .filter({ hasText: "检查行动项" });
  const listChildCheck = page.getByRole("checkbox", {
    name: "检查行动项的本轮完成状态",
  });
  await expectInlineTag(childRow);
  await expect(
    page.locator(".task-list-item.is-nested").filter({ has: childRow }),
  ).toBeVisible();
  await page.getByLabel("搜索任务").fill("检查行动项");
  await expect(childRow).toContainText("父任务 · 整理纪要");
  await expect(listChildCheck).not.toBeChecked({ timeout: 2000 });
  await listChildCheck.press("Space");
  await expect(listChildCheck).toBeChecked();
  await expect(childRow).toContainText("今日已完成");
  await page.getByLabel("搜索任务").clear();
  await expect(
    page.getByRole("checkbox", { name: "整理纪要的本轮完成状态" }),
  ).not.toBeChecked();
  await openHistory("整理纪要", 0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const childList = page.getByRole("list", { name: "整理纪要的子任务" });
  const childCheck = childList.getByRole("button", {
    name: "完成子任务本次安排：检查行动项",
  });
  const restoreChild = childList.getByRole("button", {
    name: "恢复子任务本次安排：检查行动项",
  });
  await expect(restoreChild).toBeVisible();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await listChildCheck.click();
  await expect(listChildCheck).not.toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await expect(childCheck).toBeVisible();
  await expect(
    page.getByRole("button", { name: "检查行动项", exact: true }),
  ).toHaveCount(1);
  await childList
    .getByRole("button", { name: "检查行动项", exact: true })
    .click();
  await expect(page.locator(".detail-page")).toBeVisible();
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await childCheck.press("Space");
  await expect(restoreChild).toBeVisible();
  await expect(page.locator(".detail-page")).toHaveCount(0);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(listChildCheck).toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await restoreChild.click();
  await expect(childCheck).toBeVisible();
  const parentCard = ordinary;
  await parentCard
    .getByRole("button", { name: "完成本次安排", exact: true })
    .click();
  await page.locator(".today-completed > summary").click();
  await expect(childList).toBeHidden();
  await parentCard.getByText("展开子任务", { exact: true }).click();
  await expect(childList).toBeVisible();
  await expect(
    childList.getByRole("button", { name: "恢复子任务本次安排：检查行动项" }),
  ).toBeDisabled();
  await expect(
    parentCard.getByRole("button", { name: "恢复本次安排", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(childRow).toContainText("今日已完成");
  await expect(listChildCheck).toHaveCount(0);
  const completionFilter = page.getByLabel("按完成状态筛选");
  await completionFilter.selectOption("done");
  await expect(childRow).toBeVisible();
  await completionFilter.selectOption("incomplete");
  await expect(childRow).toHaveCount(0);
  await completionFilter.selectOption("all");
  await childRow.click();
  await expect(taskEditor.getByText("随父任务重复 · 每天")).toBeVisible();
  await expect(taskEditor.getByLabel("所属任务")).toHaveCount(0);
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.locator(".today-completed > summary").click();
  await parentCard
    .getByRole("button", { name: "恢复本次安排", exact: true })
    .click();
  await expect(restoreChild).toHaveCount(0);
  await expect(childCheck).toBeVisible();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(listChildCheck).not.toBeChecked();
  await completionFilter.selectOption("done");
  await expect(childRow).toHaveCount(0);
  await completionFilter.selectOption("all");
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await childList
    .getByRole("button", { name: "检查行动项的安排操作" })
    .press("Enter");
  await page.getByRole("menuitem", { name: "跳过今天", exact: true }).click();
  await expect(page.locator(".recurrence-undo")).toContainText(
    "已从今天移除 1 项重复安排",
  );
  await app.close();
  app = undefined;
  await launch();
  await expect(page.locator(".recurrence-undo")).toHaveCount(0);
  const reopened = await page.evaluate(() => window.desktop.load());
  expect(
    reopened.skippedOccurrences.some(
      ({ arrangement }) =>
        arrangement.recurrence && arrangement.scope === "检查行动项",
    ),
  ).toBe(true);

  await page.getByRole("button", { name: /所有任务/ }).click();
  const skippedActionRow = page
    .locator(".task-list-item")
    .filter({ hasText: "检查行动项" });
  await expect(skippedActionRow.getByRole("checkbox")).toHaveCount(0);
  await expect(skippedActionRow.locator(".list-dot")).toBeVisible();
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  const newDialog = page.locator(".detail-page");
  await newDialog.getByLabel("任务名称").fill("短暂移除测试");
  await newDialog
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("daily");
  await newDialog
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const skippedParentRow = page
    .locator(".task-list-item")
    .filter({ hasText: "短暂移除测试" });
  await skippedParentRow.locator(".task-list-row").click();
  await newDialog.getByRole("button", { name: "添加子任务" }).click();
  await newDialog.getByLabel("子任务 1 名称").fill("随父任务跳过的子项");
  await newDialog
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const skippedChildRow = page
    .locator(".task-list-item")
    .filter({ hasText: "随父任务跳过的子项" });
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.clock.install();
  const secondRemoval = page
    .locator("article.task-card")
    .filter({ hasText: "短暂移除测试" });
  const remove = secondRemoval.getByRole("button", {
    name: "短暂移除测试的安排操作",
  });
  const skip = page.getByRole("menuitem", { name: "跳过今天", exact: true });
  const notice = page.locator(".recurrence-undo");
  await remove.click();
  await skip.click();
  await expect(notice).toContainText("已从今天移除 1 项重复安排");
  await notice.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(secondRemoval).toBeVisible();
  await expect(
    page.locator(".task-name").filter({ hasText: /^检查行动项$/ }),
  ).toHaveCount(0);
  await remove.click();
  await skip.click();
  await expect(notice).toBeVisible();
  await page.clock.fastForward(10_001);
  await expect(notice).toHaveCount(0);
  await expect(secondRemoval).toHaveCount(0);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(skippedParentRow).toContainText("下次");
  await expect(skippedChildRow).not.toContainText("随父任务重复");
  for (const colorScheme of ["light", "dark"]) {
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByLabel("主题").selectOption(colorScheme);
    await page.getByRole("button", { name: "保存设置" }).click();
    await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
    await page.getByRole("button", { name: "所有任务", exact: true }).click();
    for (const row of [skippedParentRow, skippedChildRow]) {
      await expect(row.getByRole("checkbox")).toHaveCount(0);
      const marker = row.locator(".list-dot");
      await expect(marker).toBeVisible();
      await expect(marker).toHaveCSS("border-radius", "50%");
      await expect(marker).toHaveCSS("border-top-width", "0px");
      await expect(marker).not.toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
    }
  }
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.evaluate(async () => {
    let state = await window.desktop.load();
    const now = new Date();
    const root = state.tasks.find((task) => task.title === "整理纪要");
    const parent = {
      ...root,
      id: crypto.randomUUID(),
      parentId: root.id,
      version: 0,
      title: "未安排的中层任务",
      recurrence: undefined,
    };
    const grandchild = {
      ...parent,
      id: crypto.randomUUID(),
      parentId: parent.id,
      title: "今天安排的孙任务",
    };
    // Use a one-off root so the bridge does not inherit a repeating arrangement.
    const independent = {
      ...parent,
      id: crypto.randomUUID(),
      parentId: null,
      title: "三层结构根任务",
    };
    parent.parentId = independent.id;
    for (const task of [independent, parent, grandchild])
      state = await window.desktop.execute(state.revision, {
        type: "saveTask",
        task,
      });
    for (const task of [grandchild, independent])
      state = await window.desktop.execute(state.revision, {
        type: "schedule",
        taskId: task.id,
        date: now.toLocaleDateString("sv-SE"),
        scope: task.title,
      });
  });
  await page.reload();
  const branch = page.getByRole("list", { name: "三层结构根任务的子任务" });
  await expect(branch.getByRole("listitem")).toHaveCount(2);
  await expect(branch.getByRole("listitem").nth(0)).toContainText(
    "未安排的中层任务",
  );
  await expect(branch.getByRole("listitem").nth(1)).toHaveAttribute(
    "style",
    "--branch-depth: 2;",
  );
  await expect(
    branch.locator(".task-tree-root > .task-branch-lines .branch-end"),
  ).toHaveCount(1);
  await expect(
    branch.getByRole("listitem").nth(1).locator(".branch-elbow.branch-end"),
  ).toBeVisible();
  for (const title of ["未安排的中层任务", "今天安排的孙任务"])
    await expect(
      branch.getByRole("button", { name: `完成子任务：${title}` }),
    ).toBeEnabled();
  await branch
    .getByRole("button", { name: "今天安排的孙任务的安排操作" })
    .press("Enter");
  await page
    .getByRole("menuitem", { name: "移到近期任务", exact: true })
    .click();
  await expect(
    branch.getByRole("button", { name: "完成子任务：今天安排的孙任务" }),
  ).toHaveCount(0);
  await expect(
    branch.getByRole("button", { name: "完成子任务：未安排的中层任务" }),
  ).toBeEnabled();
  const state = await page.evaluate(() => window.desktop.load());
  const remainingTask = state.tasks.find(
    (task) => task.title === "今天安排的孙任务",
  );
  expect(remainingTask).toBeDefined();
  expect(
    state.arrangements.some(({ taskId }) => taskId === remainingTask.id),
  ).toBe(false);

  async function showDate(day) {
    await app.evaluate((_electron, day) => {
      const NativeDate = globalThis.Date;
      const time = new NativeDate(`${day}T12:00:00`).valueOf();
      globalThis.Date = class extends NativeDate {
        constructor(...args) {
          super(...(args.length ? args : [time]));
        }
        static now() {
          return time;
        }
      };
    }, day);
    await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
    await page.reload();
    await expect(page.getByRole("heading", { name: "今日任务" })).toBeVisible();
  }

  await showDate("2027-01-04");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  const cycleEditor = page.locator(".detail-page");
  await cycleEditor.getByLabel("任务名称").fill("日历轮次");
  await cycleEditor
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("range");
  await cycleEditor.getByLabel("重复开始日期").fill("2027-01-06");
  await cycleEditor.getByLabel("重复结束日期").fill("2027-01-07");
  await cycleEditor
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const cycleRow = page
    .locator(".task-list-item")
    .filter({ hasText: "日历轮次" });
  const cycleCheck = cycleRow.getByRole("checkbox", {
    name: "日历轮次的本轮完成状态",
  });
  await expect(cycleRow).toContainText("下次 2027-01-06");
  await expect(cycleCheck).toHaveCount(0);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const cycleCard = page
    .locator("article.task-card")
    .filter({ hasText: "日历轮次" });
  await expect(cycleCard).toHaveCount(0);

  await showDate("2027-01-06");
  await expect(cycleCard).toBeVisible();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(cycleCheck).toHaveAttribute("aria-checked", "false");
  await cycleCheck.press("Space");
  await expect(cycleCheck).toHaveAttribute("aria-checked", "true");
  await expect(cycleRow).toContainText("下次 2027-01-07");
  await expect(cycleRow).toContainText("今日已完成");
  await cycleRow.locator(".task-list-row").click();
  const cycleDetailsAfterCompletion = page.locator(".detail-page");
  await cycleDetailsAfterCompletion
    .getByRole("button", { name: "添加子任务" })
    .click();
  await cycleEditor.getByLabel("子任务 1 名称").fill("本轮补加步骤");
  await cycleEditor
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const lateCycleChild = page
    .locator(".task-list-item")
    .filter({ hasText: "本轮补加步骤" });
  await expect(lateCycleChild).toContainText("今日已完成");
  await expect(lateCycleChild.getByRole("checkbox")).toHaveCount(0);
  await expect(
    cycleRow.getByRole("button", { name: /提前完成|撤销完成/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.locator("details.today-completed > summary").click();
  await expect(cycleCard).toBeVisible();

  await showDate("2027-01-07");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(cycleCheck).toHaveAttribute("aria-checked", "false");
  await expect(lateCycleChild).not.toContainText("随父任务重复");

  await showDate("2027-01-08");
  await expect(cycleCard).toHaveCount(0);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(cycleRow.locator(".repeat-overdue time")).toHaveText(
    "2027-01-07",
  );
  await cycleCheck.click();
  await expect(cycleCheck).toHaveAttribute("aria-checked", "true");
  await expect(cycleRow).toContainText("重复已结束");
  await openHistory("日历轮次", 2);
  await expect(historyDialog()).toContainText(
    "2027-01-07 安排 · 2027-01-08 勾选完成",
  );
  await page.keyboard.press("Escape");
  await cycleCheck.click();
  await expect(cycleCheck).toHaveAttribute("aria-checked", "false");
  await expect(cycleRow.locator(".repeat-overdue time")).toHaveText(
    "2027-01-07",
  );
  await cycleRow.locator(".task-list-row").click();
  const cycleDetails = page.locator(".detail-page");
  await cycleDetails
    .getByRole("button", { name: "删除重复任务", exact: true })
    .click();
  await cycleDetails
    .getByRole("button", { name: "确认删除重复任务", exact: true })
    .click();
  await expect(cycleRow).toHaveCount(0);

  await showDate("2027-01-11");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  await cycleEditor.getByLabel("任务名称").fill("周一周四练琴");
  await cycleEditor
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("weekly");
  await cycleEditor
    .getByRole("checkbox", { name: "周一", exact: true })
    .check();
  await cycleEditor
    .getByRole("checkbox", { name: "周四", exact: true })
    .check();
  await cycleEditor
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  const practiceRow = page
    .locator(".task-list-item")
    .filter({ hasText: "周一周四练琴" });
  const practiceCheck = practiceRow.getByRole("checkbox", {
    name: "周一周四练琴的本轮完成状态",
  });
  await practiceRow.locator(".task-list-row").click();
  await cycleDetails
    .getByRole("button", { name: "停止重复", exact: true })
    .click();
  await expect(practiceRow.locator(".recurrence-stopped-icon")).toBeVisible();
  await expect(practiceRow.locator(".list-dot")).toHaveCount(0);
  await expect(practiceCheck).toHaveCount(0);
  await practiceRow.locator(".task-list-row").click();
  await cycleDetails
    .getByRole("button", { name: "恢复重复", exact: true })
    .click();
  await expect(practiceCheck).toHaveAttribute("aria-checked", "false");
  await practiceRow.locator(".task-list-row").click();
  await cycleDetails.getByRole("switch", { name: "显示进度" }).check();
  await cycleDetails
    .getByRole("button", { name: "保存任务", exact: true })
    .click();
  await expect(cycleDetails).toBeHidden();
  await practiceCheck.click();
  await expect(practiceCheck).toHaveAttribute("aria-checked", "true");
  await showDate("2027-01-12");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.getByLabel("按完成状态筛选").selectOption("done");
  await expect(practiceCheck).toHaveAttribute("aria-checked", "true");
  await expect(practiceRow).toContainText("本轮已完成");
  await expect(
    practiceRow.locator('time[datetime="2027-01-11"]'),
  ).toBeVisible();
  await expect(practiceRow).toContainText("下次 2027-01-14");
  await expect(
    practiceRow.getByRole("button", { name: /提前完成/ }),
  ).toHaveCount(0);
  await showDate("2027-01-14");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(practiceCheck).toHaveAttribute("aria-checked", "false");

  const progressEditor = page.locator(".detail-page");
  const saveDetail = async () => {
    await progressEditor
      .getByRole("button", { name: "保存任务", exact: true })
      .click();
    await expect(progressEditor).toBeHidden();
  };
  const progressRow = (title) =>
    page.locator(".task-list-row").filter({ hasText: title });
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  await progressEditor.getByLabel("任务名称").fill("进度手动验证");
  await expect(
    progressEditor.getByRole("switch", { name: "显示进度" }),
  ).not.toBeChecked();
  await progressEditor.getByRole("switch", { name: "显示进度" }).check();
  await saveDetail();
  const manualProgress = page.getByRole("button", {
    name: /调整进度：进度手动验证/,
  });
  const chooseStage = async (trigger, name) => {
    await trigger.press("Enter");
    await page.getByRole("menuitemradio", { name, exact: true }).press("Enter");
  };
  await chooseStage(manualProgress, "完成大半");
  await expect(manualProgress).toContainText("完成大半");
  const manualTrack = manualProgress.locator("..").locator(".progress-track");
  await expect(manualTrack).toBeVisible();
  await expect(manualTrack).toHaveAttribute("value", "75");
  await expect(manualProgress).toBeFocused();
  const manualCheck = page.getByRole("checkbox", {
    name: "进度手动验证的整体完成状态",
  });
  await chooseStage(manualProgress, "完成");
  await expect(manualCheck).toBeChecked();
  await chooseStage(manualProgress, "完成大半");
  await expect(manualCheck).not.toBeChecked();
  await expect(page.getByRole("slider")).toHaveCount(0);
  await taskMenu("进度手动验证").click();
  await page.getByRole("menuitem", { name: "加入待推进" }).click();

  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  await progressEditor.getByLabel("任务名称").fill("进度轮次验证");
  await progressEditor
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("daily");
  const childWeights = [
    ["进度子项甲", "0.15"],
    ["进度子项乙", "0.20"],
    ["进度子项丙", "0.35"],
  ];
  for (const [index, [title]] of childWeights.entries()) {
    await progressEditor
      .getByRole("button", { name: "添加子任务", exact: true })
      .click();
    await progressEditor.getByLabel(`子任务 ${index + 1} 名称`).fill(title);
  }
  await saveDetail();
  const parentProgress = progressRow("进度轮次验证");
  for (const [title, weight] of childWeights) {
    await progressRow(title).click();
    await progressEditor.getByLabel("进度权重").fill(weight);
    await saveDetail();
  }
  const parentTrack = page.getByRole("progressbar", {
    name: "进度轮次验证完成进度",
  });
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page
    .getByRole("button", { name: "完成子任务本次安排：进度子项丙" })
    .click();
  await expect(parentTrack).toHaveAttribute("value", "35");
  await page.getByRole("button", { name: "进度轮次验证的安排操作" }).click();
  await page.getByRole("menuitem", { name: "移到近期任务" }).click();
  const recentRound = page.locator(".recent-tasks .task-card").filter({
    has: page.getByRole("button", { name: "进度轮次验证", exact: true }),
  });
  await expect(recentRound.locator(".recurrence-tag")).toHaveText("重复");
  await expect(recentRound.getByRole("progressbar")).toHaveAttribute(
    "value",
    "35",
  );
  await recentRound
    .getByRole("button", { name: "进度轮次验证的任务操作" })
    .click();
  await page.getByRole("menuitem", { name: "加入待推进" }).click();
  await expect(
    page.locator(".today-plan").getByRole("progressbar", {
      name: "进度轮次验证完成进度",
    }),
  ).toHaveAttribute("value", "35");
  await expect(manualProgress).toContainText("完成大半");
  const progressBounds = await manualProgress.boundingBox();
  const trackBounds = await manualTrack.boundingBox();
  expect(trackBounds.width).toBeGreaterThan(progressBounds.width);
  expect(trackBounds.x + trackBounds.width).toBeLessThan(progressBounds.x);
  expect(
    Math.abs(
      trackBounds.y +
        trackBounds.height / 2 -
        (progressBounds.y + progressBounds.height / 2),
    ),
  ).toBeLessThan(1);
  await manualProgress.click();
  await page
    .getByRole("menuitemradio", { name: "完成一半", exact: true })
    .click();
  await expect(manualProgress).toContainText("完成一半");
  await expect(manualTrack).toHaveAttribute("value", "50");
  const card = page
    .locator("article.task-card")
    .filter({ has: manualProgress });
  const cardBounds = await card.boundingBox();
  expect(
    cardBounds.x + cardBounds.width - progressBounds.x - progressBounds.width,
  ).toBeLessThan(24);
  await manualProgress.blur();
  await page.screenshot({ path: "test-results/task-progress-today.png" });
  await chooseStage(manualProgress, "完成");
  await expect(
    page
      .locator(".today-plan")
      .getByRole("button", { name: /调整进度：进度手动验证/ }),
  ).toHaveCount(0);
  const completedTasks = page.locator(".today-completed");
  await completedTasks.locator("summary").click();
  await expect(manualProgress).toContainText("完成");
  await chooseStage(manualProgress, "完成一半");
  await expect(
    page
      .locator(".today-plan")
      .getByRole("button", { name: /调整进度：进度手动验证/ }),
  ).toContainText("完成一半");
  await completedTasks.locator("summary").click();

  await page.getByRole("button", { name: /^所有任务/ }).click();
  await expect(manualProgress).toContainText("完成一半");
  await expect(parentTrack).toHaveAttribute("value", "35");
  for (const title of ["进度子项甲", "进度子项乙"])
    await page
      .getByRole("checkbox", { name: `${title}的本轮完成状态` })
      .click();
  await expect(parentTrack).toHaveAttribute("value", "70");
  await expect(parentTrack.locator("..").getByRole("button")).toHaveCount(0);
  await expect(parentTrack.locator("..")).toHaveText("");
  await page
    .locator(".task-list-group")
    .filter({ has: parentProgress })
    .screenshot({
      path: "test-results/task-progress-summary.png",
    });
  await parentProgress.click();
  await expect(
    progressEditor.getByRole("switch", { name: "显示进度" }),
  ).toHaveCount(0);
  await progressEditor
    .getByRole("button", { name: "完成本轮", exact: true })
    .click();
  await expect(progressEditor.getByRole("progressbar")).toHaveAttribute(
    "value",
    "100",
  );
  await progressEditor
    .getByRole("button", { name: "撤销本轮完成", exact: true })
    .click();
  await expect(progressEditor.getByRole("progressbar")).toHaveAttribute(
    "value",
    "0",
  );
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await expect(
    page.getByRole("checkbox", { name: "进度子项丙的本轮完成状态" }),
  ).not.toBeChecked();

  await parentProgress.click();
  await progressEditor
    .getByRole("combobox", { name: "重复", exact: true })
    .selectOption("weekly");
  await progressEditor
    .getByRole("checkbox", { name: "周四", exact: true })
    .check();
  await saveDetail();
  await progressRow("进度子项丙").click();
  await expect(
    progressEditor.getByRole("switch", { name: "显示进度" }),
  ).toHaveCount(0);
  await chooseStage(
    progressEditor.getByRole("button", { name: /调整进度/ }),
    "完成大半",
  );
  await expect(progressEditor.locator(".progress-track")).toHaveAttribute(
    "value",
    "75",
  );
  await saveDetail();
  await showDate("2027-01-15");
  await page.getByRole("button", { name: /^所有任务/ }).click();
  await page.getByRole("textbox", { name: "搜索任务" }).fill("进度子项丙");
  const overdueChild = progressRow("进度子项丙");
  await expect(overdueChild.locator(".task-progress")).toHaveCount(0);
  await expect(
    overdueChild.locator('time[datetime="2027-01-14"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "进度子项丙的本轮完成状态" }),
  ).toHaveCount(0);
  await overdueChild.click();
  await expect(progressEditor.locator(".task-progress")).toContainText(
    "完成大半",
  );

  expect(errors).toEqual([]);
  console.log(
    "PASS: recurring cycles, history, restart, transient undo, Agent proposal acceptance and task progress",
  );
} finally {
  await app?.close();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
}
