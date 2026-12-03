import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const directory = await mkdtemp(path.join(tmpdir(), "xixu-today-"));
await mkdir("test-results", { recursive: true });
const app = await electron.launch({
  args: ["."],
  env: { ...process.env, XIXU_DATA_DIR: directory, XIXU_API_KEY: "" },
});
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 950 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(page.locator(".empty-state")).toContainText("给今天一个开始");
  const longTitle =
    "今天唯一需要处理的任务名称特别长，用来检查窄窗口下是否只显示一行";
  await page.evaluate(async (title) => {
    const state = await window.desktop.load();
    const now = new Date();
    await window.desktop.execute(state.revision, {
      type: "saveTask",
      children: [{ title: "复核提醒内容", description: "" }],
      task: {
        id: "last-due",
        title,
        description: "",

        parentId: null,
        startDate: "",
        expectedDate: now.toLocaleDateString("sv-SE"),
        importance: null,
        progressEnabled: false,
        progressWeight: null,
        progressStage: 0,
        updatedAt: now.toISOString(),
        version: 0,
      },
    });
  }, longTitle);
  await page.reload();
  const due = page.getByRole("region", { name: "近期任务" });
  await page.setViewportSize({ width: 320, height: 900 });
  const recentTitle = due.getByRole("button", { name: longTitle, exact: true });
  await expect(recentTitle).toHaveCSS("text-overflow", "ellipsis");
  await expect(recentTitle).toHaveCSS("white-space", "nowrap");
  expect(
    await recentTitle.evaluate(
      (title) => title.scrollWidth > title.clientWidth,
    ),
  ).toBe(true);
  const dates = due.locator("time");
  await expect(dates.first()).toHaveText(/^\d{2}-\d{2}-\d{2}$/);
  await expect(dates.last()).toHaveText(await dates.first().textContent());
  const completeDue = due.getByRole("button", {
    name: `完成任务：${longTitle}`,
  });
  const recentChild = due.getByRole("button", {
    name: "完成子任务：复核提醒内容",
  });
  await recentChild.click();
  await expect(due.getByRole("progressbar")).toHaveAttribute("value", "99");
  await due.getByRole("button", { name: "恢复子任务：复核提醒内容" }).click();
  await expect(due.getByRole("progressbar")).toHaveAttribute("value", "0");
  await completeDue.press("Space");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const state = await window.desktop.load();
        return {
          stage: state.tasks.find(({ id }) => id === "last-due")?.progressStage,
          arrangements: state.arrangements.length,
        };
      }),
    )
    .toEqual({ stage: 4, arrangements: 0 });
  const completed = page.locator(".today-completed");
  const completedSummary = completed.locator(":scope > summary");
  const completedCount = completedSummary.locator(".completed-count");
  await expect(due.locator(".task-card")).toHaveCount(0);
  await expect(completedCount).toHaveText("1 项");
  await expect(completedSummary).toBeFocused();
  await expect(page.locator(".empty-state")).toHaveCount(0);
  await page.reload();
  await expect(completedCount).toHaveText("1 项");
  await completedSummary.click();
  await completed
    .getByRole("button", { name: `恢复任务：${longTitle}` })
    .press("Space");
  await expect(completeDue).toBeFocused();
  await expect(completedCount).toHaveText("0 项");
  await page.evaluate(async () => {
    let state = await window.desktop.load();
    const now = new Date();
    const date = now.toLocaleDateString("sv-SE");
    const apply = async (command) => {
      state = await window.desktop.execute(state.revision, command);
    };
    await apply({ type: "deleteTask", id: "last-due" });
    await apply({ type: "energy", value: "有些疲惫" });
    for (const [id, title, scope, done] of [
      ["laundry", "洗衣服", "晾好洗完的衣服", true],
      ["blog", "写博客", "写完开头和文章提纲", false],
      ["read", "整理资料", "挑出三份值得保留的资料", false],
      ["email", "回复邮件", "确认下周会议时间", false],
      ["archived", "已完成的归档任务", "保留的安排范围", true],
    ]) {
      await apply({
        type: "saveTask",
        task: {
          id,
          title,
          description: id === "blog" ? "先写清楚这篇文章想回答的问题。" : "",

          parentId: null,
          startDate: "",
          expectedDate: id === "archived" ? date : "",
          importance: null,
          progressEnabled: id === "email",
          progressWeight: null,
          progressStage: 0,
          updatedAt: now.toISOString(),
          version: 0,
        },
      });
      await apply({ type: "schedule", taskId: id, date, scope });
      if (done) await apply({ type: "setTaskDone", taskId: id, done });
      if (id === "email")
        await apply({
          type: "setTaskProgress",
          taskId: id,
          progress: { stage: 3 },
        });
    }
    const task = state.tasks.find(({ id }) => id === "blog");
    await apply({
      type: "saveTask",
      task: {
        ...task,
        id: "due",
        title: "预计完成提醒",
        version: 0,
        expectedDate: date,
      },
    });
    for (const [id, parentId, title] of [
      ["child", "blog", "已安排的子任务"],
      ["grandchild", "child", "未安排的孙任务"],
      ["reading-step", "read", "核对资料来源"],
      ["reading-notes", "read", "记下关键结论"],
    ]) {
      await apply({
        type: "saveTask",
        task: {
          ...task,
          id,
          title,
          parentId,
          version: 0,
          progressWeight:
            id === "reading-step" ? 0.35 : id === "reading-notes" ? 0.25 : null,
        },
      });
    }
    await apply({
      type: "schedule",
      taskId: "child",
      date,
      scope: "独立的子任务范围",
    });
  });
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.reload();
  const focus = page.locator(".task-card.focused");
  const queue = page.getByRole("region", { name: "其余待推进" });
  const readingCard = queue.locator(".task-card").filter({
    has: page.getByRole("button", { name: "整理资料", exact: true }),
  });
  await expect(
    readingCard.getByRole("button", { name: "核对资料来源", exact: true }),
  ).toBeVisible();
  await expect(readingCard.locator(".progress-track")).toHaveAttribute(
    "value",
    "0",
  );
  for (const [name, wanted] of [
    ["核对资料来源", "35"],
    ["记下关键结论", "60"],
  ]) {
    const check = readingCard.getByRole("button", {
      name: `完成子任务：${name}`,
    });
    await expect(check).toBeEnabled();
    await check.press("Space");
    await expect(
      readingCard.getByRole("button", { name: `恢复子任务：${name}` }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(readingCard.locator(".progress-track")).toHaveAttribute(
      "value",
      wanted,
    );
    if (wanted === "35") {
      await readingCard
        .getByRole("button", { name: `恢复子任务：${name}` })
        .blur();
      await readingCard.screenshot({
        path: "test-results/parent-task-progress.png",
      });
    }
  }
  for (const [name, wanted] of [
    ["核对资料来源", "25"],
    ["记下关键结论", "0"],
  ]) {
    await readingCard
      .getByRole("button", { name: `恢复子任务：${name}` })
      .click();
    await expect(readingCard.locator(".progress-track")).toHaveAttribute(
      "value",
      wanted,
    );
  }
  await expect(readingCard.locator(".progress-trigger")).toHaveCount(0);
  const emailProgress = queue.getByRole("button", {
    name: /调整进度：回复邮件/,
  });
  await expect(
    emailProgress.locator("..").locator(".progress-track"),
  ).toHaveAttribute("value", "75");
  await expect(page.locator(".today-plan > :first-child")).toHaveClass(
    /focused/,
  );
  await expect(focus).toContainText("写博客");
  await expect(
    focus.getByRole("button", { name: "未安排的孙任务", exact: true }),
  ).toBeVisible();
  await expect(focus.getByRole("progressbar")).toBeVisible();
  await expect(focus.locator(".task-progress")).toHaveCSS(
    "margin-bottom",
    "0px",
  );
  expect(
    await focus.evaluate((card) => {
      const lastChild = card.querySelector(".task-children > :last-child");
      return (
        card.getBoundingClientRect().bottom -
        lastChild.getBoundingClientRect().bottom
      );
    }),
  ).toBeLessThanOrEqual(5);
  const focusedChild = focus
    .locator(".task-child-row")
    .filter({ hasText: "已安排的子任务" });
  await expect(focusedChild.locator(".progress-track")).toHaveCount(0);
  await expect(focusedChild.locator(".task-child-name")).toHaveCSS(
    "white-space",
    "nowrap",
  );
  await expect(focusedChild.locator(".task-title-line small")).toHaveText(
    "独立的子任务范围",
  );
  await expect(focus.locator(".stage-goal")).toHaveCSS(
    "text-overflow",
    "ellipsis",
  );
  await expect(due).toBeVisible();
  expect((await focus.boundingBox()).y).toBeLessThan(
    (await due.boundingBox()).y,
  );
  await expect(
    focus.getByRole("button", { name: "完成任务", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "管理", exact: true }).click();
  const select = page.getByRole("button", { name: "选择今日安排：写博客" });
  await expect(page.locator(".today-plan > :first-child")).toHaveText(/写博客/);
  await expect(select.locator(".select-box")).toBeVisible();
  await select.press("Space");
  await expect(select).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(completedCount).toHaveText("2 项");
  await expect(completed.getByText("洗衣服", { exact: true })).toBeHidden();

  for (const theme of ["light", "dark"]) {
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByLabel("主题").selectOption(theme);
    await page.getByRole("button", { name: "保存设置" }).click();
    if (theme === "dark")
      await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "今日任务", exact: true }).click();
    await page.screenshot({ path: `test-results/today-${theme}.png` });
  }
  await page.setViewportSize({ width: 320, height: 900 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const workspace = document.querySelector(".main-scroll");
        return (
          document.documentElement.scrollWidth <= window.innerWidth &&
          workspace.scrollWidth <= workspace.clientWidth
        );
      }),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/today-narrow.png" });

  await queue.getByRole("button", { name: "回复邮件的安排操作" }).click();
  await page.getByRole("menuitem", { name: "上移安排" }).click();
  await expect(queue.locator(".task-name")).toHaveText([
    "回复邮件",
    "整理资料",
  ]);
  await queue.getByRole("button", { name: "整理资料的安排操作" }).click();
  await page.getByRole("menuitem", { name: "聚焦这件事" }).click();
  await expect(focus).toContainText("整理资料");
  await expect(
    focus.getByRole("button", { name: "核对资料来源", exact: true }),
  ).toBeVisible();
  await expect(queue.locator(".task-name")).toHaveText(["写博客", "回复邮件"]);
  await queue.getByRole("button", { name: "回复邮件", exact: true }).click();
  await page.getByRole("button", { name: "返回任务列表" }).click();
  await expect(focus).toContainText("整理资料");

  for (const title of ["整理资料", "写博客", "回复邮件"]) {
    await expect(focus).toContainText(title);
    await focus.getByRole("button", { name: "完成任务", exact: true }).click();
  }
  await expect(focus).toHaveCount(0);
  await expect(page.locator(".today-finished")).toHaveText(
    "待推进的任务已完成",
  );
  await due.getByRole("button", { name: "完成任务：预计完成提醒" }).click();
  await expect(due.locator(".task-card")).toHaveCount(0);
  await expect(page.locator(".today-finished")).toHaveText(
    "待推进的任务已完成",
  );
  await page.getByRole("button", { name: /所有任务/ }).click();
  for (const title of [
    "写博客",
    "已安排的子任务",
    "未安排的孙任务",
    "预计完成提醒",
  ])
    await expect(
      page.getByRole("checkbox", { name: `${title}的整体完成状态` }),
    ).toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await expect(completedCount).toHaveText("7 项");
  await completedSummary.click();
  await expect(
    completed.getByRole("button", { name: "预计完成提醒", exact: true }),
  ).toBeVisible();
  const completedReading = completed
    .locator("article")
    .filter({ hasText: "整理资料" });
  const completedPreview = completedReading.getByRole("button", {
    name: "核对资料来源",
    exact: true,
  });
  await expect(completedPreview).toBeHidden();
  await completedReading.getByText("展开子任务", { exact: true }).click();
  await expect(completedPreview).toBeVisible();
  const completedChildCheck = completedReading.getByRole("button", {
    name: "恢复子任务：核对资料来源",
  });
  await expect(completedChildCheck).toBeDisabled();
  await expect(completedChildCheck).toHaveCSS("opacity", "1");
  const blog = completed.locator("article").filter({ hasText: "写博客" });
  await blog.getByRole("button", { name: "恢复任务", exact: true }).click();
  await expect(focus).toContainText("写博客");
  await expect(
    focus.getByRole("button", { name: "完成子任务：已安排的子任务" }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(completedSummary).toBeVisible();
  if (!(await completed.getByText("洗衣服", { exact: true }).isVisible()))
    await completedSummary.click();
  const laundry = completed.locator("article").filter({ hasText: "洗衣服" });
  await expect(
    laundry.getByRole("button", { name: "恢复任务" }),
  ).toHaveAttribute("aria-pressed", "true");
  await laundry.getByRole("button", { name: "恢复任务" }).click();
  await expect(focus).toContainText("洗衣服");
  await expect(page.locator(".today-finished")).toHaveCount(0);
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.getByLabel("按完成状态筛选").selectOption("done");
  await expect(
    page.getByRole("checkbox", { name: "已完成的归档任务的整体完成状态" }),
  ).toBeChecked();
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  const parentCard = page.locator("article.task-card").filter({
    has: page.getByRole("button", { name: "写博客", exact: true }),
  });
  const childMenu = parentCard.getByRole("button", {
    name: "已安排的子任务的安排操作",
  });
  await childMenu.press("Enter");
  const deleteChild = page.getByRole("menuitem", { name: "删除子任务" });
  await expect(deleteChild).toBeVisible();
  await deleteChild.press("Enter");
  const confirm = page.getByRole("dialog", { name: "删除子任务" });
  await expect(confirm).toContainText("已安排的子任务");
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  await expect(childMenu).toBeFocused();
  await childMenu.click();
  await deleteChild.click();
  await confirm.getByRole("button", { name: "删除 1 项", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(parentCard).toBeVisible();
  await expect(parentCard).not.toContainText("已安排的子任务");
  await expect(
    parentCard.getByRole("button", { name: "完成任务", exact: true }),
  ).toBeFocused();
  const afterDeletion = await page.evaluate(() => window.desktop.load());
  expect(afterDeletion.tasks.map(({ id }) => id)).toContain("blog");
  for (const id of ["child", "grandchild"]) {
    expect(afterDeletion.tasks.some((task) => task.id === id)).toBe(false);
    expect(afterDeletion.arrangements.some(({ taskId }) => taskId === id)).toBe(
      false,
    );
  }
  expect(errors).toEqual([]);
  console.log(
    "PASS: focus-first, queue ordering, scheduled and unscheduled completion, restoration, light/dark themes, narrow layout",
  );
} finally {
  await app.close();
}
