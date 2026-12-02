import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDir = await mkdtemp(path.join(tmpdir(), "xixu-task-fields-"));
await mkdir("test-results", { recursive: true });
const errors = [];
async function launch() {
  const app = await electron.launch({
    args: ["."],
    env: { ...process.env, XIXU_DATA_DIR: dataDir },
  });
  const page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(page.getByRole("heading", { name: "今日任务" })).toBeVisible();
  return { app, page };
}
async function expectCompactForm(detail) {
  const start = detail.getByLabel("开始日期");
  const end = detail.getByLabel("结束日期");
  await expect(detail.locator(".task-date-input > span")).toHaveText([
    "开始",
    "结束",
  ]);
  const titleBox = await detail.getByLabel("任务名称").boundingBox();
  const childrenBox = await detail
    .getByRole("button", { name: "添加子任务", exact: true })
    .boundingBox();
  const importanceBox = await detail.getByLabel("重要性").boundingBox();
  expect(childrenBox.x).toBeGreaterThan(titleBox.x);
  expect(childrenBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
  expect(childrenBox.y + childrenBox.height).toBeLessThanOrEqual(
    importanceBox.y,
  );
  const startBox = await start.boundingBox();
  const endBox = await end.boundingBox();
  expect(endBox.x).toBeGreaterThan(startBox.x + startBox.width);
  expect(endBox.y).toBeCloseTo(startBox.y);
  await expect(start).toHaveCSS("border-top-width", "0px");
  await expect(detail.getByLabel("所属任务")).toHaveCount(0);
  await expect(detail.getByLabel("任务状态")).toHaveCount(0);
  await expect(
    detail.getByRole("switch", { name: "显示进度" }),
  ).not.toBeChecked();
}
let { app, page } = await launch();
try {
  await page.emulateMedia({ colorScheme: "light" });
  const [invalidEnd, parentStart, parentEnd] = await page.evaluate(() =>
    [-5, -4, -1].map((offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return date.toLocaleDateString("sv-SE");
    }),
  );
  await page
    .getByRole("button", { name: "记下一件事", exact: true })
    .first()
    .click();
  let detail = page.locator(".detail-page");
  await expectCompactForm(detail);
  await expect(detail.locator("input[required]")).toHaveCount(1);
  await expect(detail.getByText("前置依赖", { exact: true })).toHaveCount(0);
  await expect(
    detail
      .getByRole("combobox", { name: "重要性", exact: true })
      .locator("option:checked"),
  ).toHaveText("重要性未设置");
  await expect(detail.getByText("真实截止", { exact: true })).toHaveCount(0);
  await detail.getByLabel("任务名称").fill("买洗衣液");
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.locator(".task-list-row").filter({ hasText: "买洗衣液" }).click();
  await detail.getByLabel("开始日期").fill(parentStart);
  await detail.getByLabel("结束日期").fill(invalidEnd);
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(detail.getByRole("alert")).toContainText("不能早于");
  await detail.getByLabel("结束日期").fill(parentEnd);
  await detail
    .getByRole("combobox", { name: "重要性", exact: true })
    .selectOption("high");
  await detail
    .getByLabel("说明", { exact: true })
    .fill("购买一瓶\n周五之前必须买到");
  await detail.getByRole("button", { name: "添加子任务", exact: true }).click();
  const childDraft = detail.getByLabel("子任务 1 名称");
  await expect(childDraft).toBeFocused();
  await childDraft.fill("选择规格");
  await childDraft.dispatchEvent("keydown", {
    key: "Enter",
    isComposing: true,
  });
  await expect(detail.getByLabel("子任务 2 名称")).toHaveCount(0);
  await childDraft.press("Enter");
  await expect(detail.getByLabel("子任务 2 名称")).toBeFocused();
  await expect(detail.getByLabel("任务名称")).toHaveValue("买洗衣液");
  await expect(detail.getByLabel("结束日期")).toHaveValue(parentEnd);
  await page.screenshot({ path: "test-results/task-fields-light.png" });
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  await page.locator(".task-list-row").filter({ hasText: "选择规格" }).click();
  await expect(detail.getByLabel("开始日期")).toHaveCount(0);
  await expect(detail.getByRole("switch")).toHaveCount(0);
  const weight = detail.getByLabel("进度权重");
  await expect(weight).toHaveAttribute("placeholder", "平均分配 0.99");
  await detail.getByLabel("说明", { exact: true }).fill("查看容量和香型");
  await weight.fill("0.456");
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  await expect(detail.getByRole("alert")).toContainText("最多两位小数");
  await weight.fill("0.45");
  await expect(detail.getByRole("alert")).toHaveCount(0);
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  let state = await page.evaluate(() => window.desktop.load());
  expect(state.tasks).toHaveLength(2);
  const parent = state.tasks.find((task) => task.title === "买洗衣液");
  const child = state.tasks.find((task) => task.title === "选择规格");
  expect(child.parentId).toBe(parent.id);
  expect(child.progressWeight).toBe(0.45);
  expect(child.startDate).toBe("");
  expect(child.expectedDate).toBe("");
  expect(parent.importance).toBe("high");
  expect(child.importance).toBeNull();
  expect(Object.keys(parent).sort()).toEqual(Object.keys(child).sort());
  const rows = page.locator(".task-list-row");
  const parentRow = rows.filter({ hasText: "买洗衣液" });
  const overdueDate = parentRow.getByTitle("逾期");
  await expect(overdueDate.locator("time")).toHaveText([
    parentStart.slice(2),
    parentEnd.slice(2),
  ]);
  await expect(overdueDate).toHaveCSS("color", "rgb(144, 75, 63)");
  await expect(
    page.getByRole("button", { name: "买洗衣液的任务操作" }),
  ).toBeVisible();
  const family = page.locator(".task-list-group").filter({ has: parentRow });
  await expect(
    family.locator(".task-list-item.is-nested").filter({ hasText: "选择规格" }),
  ).toBeVisible();
  await expect(
    family.getByRole("progressbar", { name: "买洗衣液完成进度" }),
  ).toBeVisible();
  await expect(family.locator(".task-tree-root")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await expect(
    family.locator(".is-nested .branch-elbow.branch-end"),
  ).toBeVisible();
  await expect(family.locator(".list-subtask-name")).toHaveCSS(
    "display",
    "flex",
  );
  await page.screenshot({ path: "test-results/all-tasks-light.png" });
  const importanceFilter = page.getByLabel("按重要性筛选");
  await expect(importanceFilter).toHaveValue("all");
  await expect(parentRow.locator(".task-dates + .task-importance")).toHaveText(
    "关键",
  );
  await importanceFilter.selectOption("high");
  await expect(rows).toHaveCount(1);
  const search = page.getByLabel("搜索任务");
  await search.fill("选择");
  await expect(page.getByText("没有匹配的任务。")).toBeVisible();
  await search.clear();
  await page.getByRole("button", { name: "管理", exact: true }).click();
  await expect(page.locator(".task-list-actions")).toHaveCount(0);
  await page.getByRole("button", { name: "全选", exact: true }).click();
  await expect(parentRow).toHaveAttribute("aria-pressed", "true");
  await importanceFilter.selectOption({ label: "未设置重要性" });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("选择规格");
  await expect(rows.first()).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "删除选中" })).toBeDisabled();
  await importanceFilter.selectOption("all");
  await expect(rows).toHaveCount(2);
  await expect(parentRow).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await parentRow.click();
  await expect(detail.getByLabel("所属任务")).toHaveCount(0);
  await expect(detail.getByText("安排一次推进", { exact: true })).toHaveCount(
    0,
  );
  await expect(detail.getByLabel("推进日期")).toHaveCount(0);
  await expect(detail.getByLabel("本次阶段目标")).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "保存并安排", exact: true }),
  ).toHaveCount(0);
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  state = await page.evaluate(() => window.desktop.load());
  expect(state.tasks.find((task) => task.id === parent.id).startDate).toBe(
    parentStart,
  );
  expect(state.arrangements).toHaveLength(0);
  expect(state.messages).toHaveLength(0);
  await app.close();
  ({ app, page } = await launch());
  detail = page.locator(".detail-page");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(
    page
      .locator(".task-list-row")
      .filter({ hasText: "买洗衣液" })
      .locator(".task-importance"),
  ).toHaveText("关键");
  await page.locator(".task-list-row").filter({ hasText: "选择规格" }).click();
  await expect(detail.getByLabel("开始日期")).toHaveCount(0);
  await expect(detail.getByLabel("进度权重")).toHaveValue("0.45");
  await expect(detail.getByLabel("说明", { exact: true })).toHaveValue(
    "查看容量和香型",
  );
  await page.getByRole("button", { name: "返回任务列表" }).click();
  const parentCheckbox = page.getByRole("checkbox", {
    name: "买洗衣液的整体完成状态",
  });
  const childCheckbox = page.getByRole("checkbox", {
    name: "选择规格的整体完成状态",
  });
  await expect(parentCheckbox).not.toBeChecked();
  await expect(childCheckbox).not.toBeChecked();
  await expect(page.locator(".list-dot")).toHaveCount(0);
  await childCheckbox.click();
  await expect(childCheckbox).toBeChecked();
  await expect(parentCheckbox).not.toBeChecked();
  state = await page.evaluate(() => window.desktop.load());
  expect(state.tasks.find((task) => task.id === parent.id).progressStage).toBe(
    0,
  );
  const completionFilter = page.getByLabel("按完成状态筛选");
  const typeFilter = page.getByLabel("按任务类型筛选");
  const listRows = page.locator(".task-list-row");
  const listParent = listRows.filter({ hasText: "买洗衣液" });
  const listChild = listRows.filter({ hasText: "选择规格" });
  const listCount = page.locator(".list-heading");
  const listSearch = page.getByLabel("搜索任务");
  await expect(completionFilter.locator("option")).toHaveText([
    "全部任务",
    "已完成",
    "未完成",
  ]);
  await expect(completionFilter).toHaveValue("all");
  await expect(listCount).toContainText("2 项");
  await completionFilter.selectOption("done");
  await expect(listCount).toContainText("0 项");
  await expect(page.getByText("没有匹配的任务。")).toBeVisible();
  await completionFilter.selectOption("incomplete");
  await expect(listCount).toContainText("2 项");
  await expect(page.locator(".task-list-item.is-nested")).toContainText(
    "选择规格",
  );

  await typeFilter.selectOption("single");
  await page.getByLabel("按重要性筛选").selectOption("high");
  await listSearch.fill("洗衣液");
  await expect(listCount).toContainText("1 项");
  await expect(listRows).toContainText(["买洗衣液"]);
  await typeFilter.selectOption("repeated");
  await expect(listCount).toContainText("0 项");
  await typeFilter.selectOption("all");
  await page.getByLabel("按重要性筛选").selectOption("all");
  await listSearch.fill("选择规格");
  await expect(listChild).toBeVisible();
  await completionFilter.selectOption("done");
  await expect(listChild).toHaveCount(0);
  await completionFilter.selectOption("all");
  await listSearch.clear();

  await childCheckbox.click();
  await expect(childCheckbox).not.toBeChecked();
  await completionFilter.selectOption("incomplete");
  await parentCheckbox.press("Space");
  await expect(listRows).toHaveCount(0);
  await expect(completionFilter).toBeFocused();
  await completionFilter.selectOption("all");
  await expect(parentCheckbox).toBeChecked();
  await expect(childCheckbox).toBeChecked();
  await expect(childCheckbox).toBeDisabled();
  await expect(childCheckbox).toHaveCSS("opacity", "1");
  await expect(listRows.getByTitle("逾期")).toHaveCount(0);
  await listChild.click();
  await expect(detail.getByText("完成", { exact: true })).toBeVisible();
  await expect(
    detail.getByRole("button", { name: /调整进度|撤销完成/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await completionFilter.selectOption("done");
  await expect(listCount).toContainText("2 项");
  await expect(page.locator(".task-list-item.is-nested")).toContainText(
    "选择规格",
  );
  await page.getByRole("button", { name: "管理", exact: true }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: "全选", exact: true }).click();
  await expect(listParent).toHaveAttribute("aria-pressed", "true");
  await expect(listChild).toHaveAttribute("aria-pressed", "true");
  await completionFilter.selectOption("incomplete");
  await expect(listRows).toHaveCount(0);
  await expect(page.getByRole("button", { name: "删除选中" })).toBeDisabled();
  await completionFilter.selectOption("all");
  await expect(listParent).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await parentCheckbox.click();
  await expect(parentCheckbox).not.toBeChecked();
  await expect(childCheckbox).toBeEnabled();
  await expect(childCheckbox).not.toBeChecked();
  await expect(listChild.getByTitle("逾期")).toHaveCount(0);
  await expect(page.locator(".list-dot")).toHaveCount(0);
  await childCheckbox.click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("主题").selectOption("dark");
  await page.getByRole("button", { name: "保存设置", exact: true }).click();
  await page.getByRole("button", { name: "所有任务", exact: true }).click();
  await expect(page.getByLabel("按重要性筛选")).toBeVisible();
  await expect(completionFilter).toBeVisible();
  await expect(page.locator(".task-importance")).toBeVisible();
  await expect(listParent.getByTitle("逾期")).toHaveCSS(
    "color",
    "rgb(227, 161, 147)",
  );
  await page.locator(".task-list-row").filter({ hasText: "买洗衣液" }).click();
  await page.screenshot({ path: "test-results/task-fields-dark.png" });
  await page.setViewportSize({ width: 320, height: 900 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await page.screenshot({ path: "test-results/task-fields-narrow.png" });
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await expect(completionFilter).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "添加任务", exact: true }).click();
  await expectCompactForm(detail);
  await page.screenshot({ path: "test-results/task-independent-narrow.png" });
  const today = await page.evaluate(() =>
    new Date().toLocaleDateString("sv-SE"),
  );
  await detail.getByLabel("任务名称").fill("吃牛奶");
  await detail.getByLabel("结束日期").fill(today);
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  const beforePlan = await page.evaluate(() => window.desktop.load());
  const dueTask = beforePlan.tasks.find((task) => task.title === "吃牛奶");
  expect(
    beforePlan.arrangements.some((item) => item.taskId === dueTask.id),
  ).toBe(false);
  const milkRow = listRows.filter({ hasText: "吃牛奶" });
  await expect(milkRow.locator(".task-dates time")).toHaveText([
    today.slice(2),
    today.slice(2),
  ]);
  await expect(milkRow.getByTitle("逾期")).toHaveCount(0);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const dueSection = page.getByRole("region", { name: "近期任务" });
  await expect(dueSection).toContainText("吃牛奶");
  await dueSection
    .getByRole("button", { name: "吃牛奶的任务操作" })
    .press("Enter");
  await page.getByRole("menuitem", { name: "加入待推进" }).press("Enter");
  await expect(dueSection.locator(".task-card")).toHaveCount(0);
  await expect(
    page.locator(".task-card").filter({ hasText: "吃牛奶" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "完成任务", exact: true }),
  ).toBeFocused();
  const plan = await page.evaluate(() => window.desktop.load());
  expect(
    plan.arrangements.filter((item) => item.taskId === dueTask.id),
  ).toEqual([
    { date: today, done: false, scope: "吃牛奶", taskId: dueTask.id },
  ]);
  await page.getByRole("button", { name: /所有任务/ }).click();
  const milkCheckbox = page.getByRole("checkbox", {
    name: "吃牛奶的整体完成状态",
  });
  await milkCheckbox.click();
  await expect(milkCheckbox).toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const completedToday = page.locator("details.today-completed");
  await completedToday.locator("summary").click();
  await expect(completedToday).toContainText("吃牛奶");
  await page.getByRole("button", { name: /所有任务/ }).click();
  await milkCheckbox.click();
  await expect(milkCheckbox).not.toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await expect(page.locator(".today-plan")).toContainText("吃牛奶");
  expect(
    (await page.evaluate(() => window.desktop.load())).arrangements,
  ).toEqual(plan.arrangements);

  const tomorrow = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return date.toLocaleDateString("sv-SE");
  });
  await page.getByRole("button", { name: "所有任务", exact: true }).click();
  await page.locator(".task-list-row").filter({ hasText: "买洗衣液" }).click();
  await detail.getByRole("button", { name: "添加子任务", exact: true }).click();
  await detail.getByLabel("子任务 1 名称").fill("整理明天的材料");
  await detail.getByRole("button", { name: "保存任务", exact: true }).click();
  await page
    .locator(".task-list-row")
    .filter({ hasText: "整理明天的材料" })
    .click();
  await expect(detail.getByLabel("开始日期")).toHaveCount(0);
  await expect(detail.getByLabel("进度权重")).toHaveAttribute(
    "placeholder",
    "平均分配 0.54",
  );
  await page.screenshot({ path: "test-results/task-child-dark.png" });
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await page.evaluate(async (date) => {
    const state = await window.desktop.load();
    const task = state.tasks.find((item) => item.title === "整理明天的材料");
    await window.desktop.execute(state.revision, {
      type: "schedule",
      taskId: task.id,
      date,
      scope: "带齐明天要用的资料",
    });
  }, tomorrow);
  await page.getByRole("button", { name: /所有任务/ }).click();
  const action = page.getByRole("button", {
    name: "整理明天的材料的任务操作",
  });
  const futureRow = page
    .locator(".task-list-row")
    .filter({ hasText: "整理明天的材料" });
  await expect(
    page.locator(".task-list-item.is-nested").filter({ has: futureRow }),
  ).toBeVisible();
  await expect(futureRow).not.toContainText(tomorrow);
  await expect(futureRow.getByTitle("逾期")).toHaveCount(0);
  await expect(action).toBeVisible();
  for (const title of ["选择规格", "吃牛奶"]) {
    await page.getByRole("button", { name: `${title}的任务操作` }).click();
    await expect(
      page.getByRole("menuitem", { name: "加入待推进" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  await expect
    .poll(() =>
      page
        .locator(".main-scroll")
        .evaluate(
          (workspace) => workspace.scrollWidth <= workspace.clientWidth,
        ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const state = await window.desktop.load();
    await window.desktop.execute(state.revision, {
      type: "energy",
      value: "状态平稳",
    });
  });
  await action.press("Enter");
  await page.getByRole("menuitem", { name: "加入待推进" }).press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(action).toBeFocused();
  await expect(action).toBeEnabled();
  await action.press("Enter");
  await page.getByRole("menuitem", { name: "加入待推进" }).press("Enter");
  await expect(detail).toHaveCount(0);
  await expect(action).toBeFocused();
  await expect(futureRow).toContainText("今日");
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await expect(page.locator(".today-plan .task-name")).toHaveText([
    "吃牛奶",
    "整理明天的材料",
  ]);
  const scheduled = await page.evaluate(() => window.desktop.load());
  const futureTask = scheduled.tasks.find(
    (task) => task.title === "整理明天的材料",
  );
  expect(futureTask).toMatchObject({
    startDate: "",
    expectedDate: "",
    progressWeight: null,
  });
  expect(
    scheduled.arrangements.filter((item) => item.taskId === futureTask.id),
  ).toEqual([
    {
      taskId: futureTask.id,
      date: tomorrow,
      scope: "带齐明天要用的资料",
      done: false,
    },
    {
      taskId: futureTask.id,
      date: today,
      scope: "整理明天的材料",
      done: false,
    },
  ]);
  expect(scheduled.messages).toHaveLength(0);

  const currentTime = Date.now();
  const yesterday = new Date(currentTime);
  yesterday.setDate(yesterday.getDate() - 1);
  await page.clock.setSystemTime(yesterday);
  await page.reload();
  await page.getByRole("button", { name: /所有任务/ }).click();
  const afterMidnight = page.getByRole("button", {
    name: "买洗衣液的任务操作",
  });
  await expect(afterMidnight).toBeVisible();
  await page.clock.setSystemTime(currentTime);
  await afterMidnight.click();
  await page.getByRole("menuitem", { name: "加入待推进" }).click();
  await expect(listParent).toContainText("今日");
  const refreshed = await page.evaluate(() => window.desktop.load());
  expect(refreshed.arrangements.at(-1)).toEqual({
    taskId: parent.id,
    date: today,
    scope: "买洗衣液",
    done: false,
  });
  const longTitle =
    "这是一条用于确认窄窗口里任务标题始终只占一行的很长很长的任务名称";
  await page.evaluate(
    async ({ title, date }) => {
      const state = await window.desktop.load();
      await window.desktop.execute(state.revision, {
        type: "saveTask",
        task: {
          ...state.tasks[0],
          id: "long-title",
          title,

          parentId: null,
          startDate: date,
          expectedDate: date,
          importance: "optional",
          progressEnabled: false,
          version: 0,
        },
      });
    },
    { title: longTitle, date: tomorrow },
  );
  await page.reload();
  await page.getByRole("button", { name: "所有任务", exact: true }).click();
  const longTask = page
    .locator(".task-list-item")
    .filter({ hasText: longTitle });
  const longLabel = longTask.getByTitle(longTitle, { exact: true });
  await expect(longLabel).toHaveCSS("white-space", "nowrap");
  await expect(longLabel).toHaveCSS("text-overflow", "ellipsis");
  expect(
    await longLabel.evaluate((label) => label.scrollWidth > label.clientWidth),
  ).toBe(true);
  await expect(longTask.locator("time")).toHaveText([
    tomorrow.slice(2),
    tomorrow.slice(2),
  ]);
  const longBadge = longTask.locator(".task-dates + .task-importance");
  await expect(longBadge).toHaveText("可选");
  expect(
    await longBadge.evaluate((badge) => {
      const range = badge.previousElementSibling.getBoundingClientRect();
      const label = badge.getBoundingClientRect();
      return (
        label.left > range.right &&
        Math.abs(
          label.top + label.height / 2 - (range.top + range.height / 2),
        ) < 2
      );
    }),
  ).toBe(true);
  const schedule = await longTask
    .getByRole("button", { name: `${longTitle}的任务操作` })
    .boundingBox();
  const longRow = await longTask.locator(".task-list-row").boundingBox();
  expect(schedule.x).toBeGreaterThanOrEqual(longRow.x + longRow.width);
  expect(schedule.y + schedule.height / 2).toBeCloseTo(
    longRow.y + longRow.height / 2,
  );
  await page.screenshot({ path: "test-results/all-tasks-narrow-dark.png" });
  const childMenu = page.getByRole("button", { name: "选择规格的任务操作" });
  const removeChild = page.getByRole("menuitem", { name: "删除子任务" });
  const deleteDialog = page.getByRole("dialog", { name: "删除子任务" });
  await childMenu.press("Enter");
  await removeChild.press("Enter");
  await expect(deleteDialog).toContainText("选择规格");
  await deleteDialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(childMenu).toBeFocused();
  await childMenu.click();
  await removeChild.click();
  await deleteDialog
    .getByRole("button", { name: "删除 1 项", exact: true })
    .click();
  await expect(childMenu).toHaveCount(0);
  await expect(listParent).toBeFocused();
  await expect(futureRow).toBeVisible();
  expect(errors).toEqual([]);
  console.log(
    "PASS: task fields, shared child editor, filters, both schedule-to-today entries, SQLite restart, themes and narrow layout; no model calls",
  );
} finally {
  await app.close();
}
