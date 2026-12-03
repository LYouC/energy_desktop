import { _electron as electron, expect } from "@playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDir = await mkdtemp(path.join(tmpdir(), "xixu-portrait-"));
await mkdir("test-results", { recursive: true });
const app = await electron.launch({
  args: ["."],
  env: {
    ...process.env,
    XIXU_DATA_DIR: dataDir,
    XIXU_API_KEY: "",
  },
});
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const nav = page.getByRole("navigation", { name: "主导航" });
  const today = nav.getByRole("button", { name: "今日任务" });
  const all = nav.getByRole("button", { name: "所有任务" });
  const settings = nav.getByRole("button", { name: "设置" });
  const launcher = page.getByRole("button", { name: "打开 Agent 对话" });
  const sheet = page.getByRole("dialog", { name: "Agent 对话" });
  const back = page.getByRole("button", { name: "返回任务列表" });
  await expect(nav.getByRole("button")).toHaveText([
    "今日任务",
    "所有任务",
    "设置",
  ]);
  await expect(today).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "今日任务" })).toBeVisible();
  await expect(sheet).toHaveCount(0);

  await page.evaluate(async () => {
    const shiftedDate = (offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return date.toLocaleDateString("sv-SE");
    };
    const today = shiftedDate(0);
    let state = await window.desktop.load();
    const execute = async (command) => {
      state = await window.desktop.execute(state.revision, command);
    };
    const importance = {
      notes: "high",
      range: "high",
      due: "medium",
      start: "low",
      spare: "optional",
    };
    for (const [id, title, start, end, parentId] of [
      ["notes", "整理项目笔记", -1, 2],
      ["summary", "归纳本周结论", null, null, "notes"],
      ["mail", "回复邮件", null, null],
      ["range", "准备演示材料", -1, 2],
      ["due", "提交周报", null, 0],
      ["start", "启动读书计划", 0, null],
      ["spare", "有空再整理", 0, 0],
      ["past", "过去的任务", -3, -1],
      ["future", "未来的任务", 1, 3],
      ["undated", "无日期任务", null, null],
    ]) {
      await execute({
        type: "saveTask",
        task: {
          id,
          title,
          parentId: parentId ?? null,
          startDate: start === null ? "" : shiftedDate(start),
          expectedDate: end === null ? "" : shiftedDate(end),
          description: "",

          importance: importance[id] ?? null,
          progressEnabled: false,
          progressWeight: null,
          progressStage: 0,
          version: 0,
          updatedAt: new Date().toISOString(),
        },
      });
    }
    for (const [taskId, scope] of [
      ["notes", "整理项目笔记"],
      ["summary", "归纳本周结论"],
      ["mail", "回复邮件"],
    ])
      await execute({ type: "schedule", date: today, taskId, scope });
    await execute({ type: "energy", value: "状态平稳" });
  });
  await page.reload();
  const recent = page.getByRole("region", { name: "近期任务" });
  await expect(recent.locator(".task-name")).toHaveText([
    "准备演示材料",
    "提交周报",
    "启动读书计划",
    "有空再整理",
  ]);
  await expect(recent.locator(".task-dates")).toHaveText(
    Array(4).fill(/^\d{2}-\d{2}-\d{2} -> \d{2}-\d{2}-\d{2}$/),
  );
  const badges = recent.locator(".task-dates + .task-importance");
  await expect(badges).toHaveText(["关键", "优先", "常规", "可选"]);
  const badgeColors = await badges.evaluateAll((elements) =>
    elements.map((badge) => getComputedStyle(badge).color),
  );
  expect(new Set(badgeColors).size).toBe(4);
  await expect(page.locator(".focused .task-name")).toHaveText("整理项目笔记");
  await expect(
    page.locator(".focused .task-dates + .task-importance"),
  ).toHaveText("关键");
  await expect(page.locator(".focused .task-child-name")).toHaveText(
    "归纳本周结论",
  );
  await page.screenshot({ path: "test-results/portrait-today-light.png" });

  // The range matches both after completing and restoring the task.
  await recent.getByRole("button", { name: "完成任务：准备演示材料" }).click();
  await expect(
    recent.getByRole("button", { name: "准备演示材料", exact: true }),
  ).toHaveCount(0);
  await page.locator(".today-completed > summary").click();
  const completedCard = page.locator(".today-completed .unplanned-card");
  await expect(completedCard).toHaveCount(1);
  await expect(
    completedCard.locator(".task-dates + .task-importance"),
  ).toHaveText("关键");
  await completedCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/today-completed-light.png" });
  await page.getByRole("button", { name: "恢复任务：准备演示材料" }).click();
  await page.locator(".main-scroll").evaluate((scroll) => {
    scroll.scrollTop = 0;
  });
  const pending = page.getByRole("region", { name: "待推进", exact: true });
  const rangeTitle = { name: "准备演示材料", exact: true };
  const drag = async (source, target, touch = false) => {
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    const start = {
      x: Math.round(from.x + 12),
      y: Math.round(from.y + from.height / 2),
    };
    const end = { x: Math.round(to.x + 60), y: Math.round(to.y + 18) };
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [start],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [end],
      });
      await expect(target).toHaveClass(/drop-active/);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await cdp.detach();
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 });
      await expect(target).toHaveClass(/drop-active/);
      await page.mouse.up();
    }
  };
  await drag(recent.getByRole("button", rangeTitle), pending);
  await expect(page.locator(".today-plan .task-head .task-name")).toHaveText([
    "整理项目笔记",
    "回复邮件",
    "准备演示材料",
  ]);
  await expect(recent).not.toContainText("准备演示材料");
  await drag(pending.getByRole("button", rangeTitle), recent, true);
  await expect(recent.getByRole("button", rangeTitle)).toBeVisible();
  await expect(pending.getByRole("button", rangeTitle)).toHaveCount(0);
  await drag(recent.getByRole("button", rangeTitle), pending);
  await expect(pending.locator(".task-head .task-name").last()).toHaveText(
    "准备演示材料",
  );

  const note = page.getByRole("button", { name: "整理项目笔记", exact: true });
  await note.click();
  await expect(page.getByRole("heading", { name: "任务详情" })).toBeFocused();
  await expect(launcher).toHaveCount(0);
  await expect(nav).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("任务名称")).toHaveValue("整理项目笔记");
  await page.screenshot({ path: "test-results/portrait-task-light.png" });
  await back.click();
  await expect(note).toBeFocused();
  await expect(today).toHaveAttribute("aria-current", "page");
  await note.click();
  await page.getByLabel("说明", { exact: true }).fill("保留本周的三个结论。");
  await page.getByRole("button", { name: "保存任务" }).click();
  await expect(note).toBeFocused();
  await note.click();
  await expect(page.getByLabel("说明", { exact: true })).toHaveValue(
    "保留本周的三个结论。",
  );
  await back.click();
  await page.getByRole("button", { name: "回复邮件的安排操作" }).click();
  await page.getByRole("menuitem", { name: "聚焦这件事" }).click();
  await expect(page.locator(".focused .task-name")).toHaveText("回复邮件");

  await all.click();
  const search = page.getByRole("textbox", { name: "搜索任务" });
  await search.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("按任务类型筛选")).toBeFocused();
  await search.fill("未来");
  const result = page.locator(".task-list-row");
  await result.click();
  await expect(launcher).toHaveCount(0);
  await back.click();
  await expect(all).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("未来");
  await expect(result).toBeFocused();
  await search.clear();
  await page.screenshot({ path: "test-results/portrait-all-light.png" });

  // Drag on both task pages without turning the pointer release into a click.
  for (const tab of [all, today]) {
    await tab.click();
    const before = await launcher.boundingBox();
    await page.mouse.move(before.x + 25, before.y + 25);
    await page.mouse.down();
    await page.mouse.move(before.x - 65, before.y - 65, { steps: 5 });
    await page.mouse.up();
    expect((await launcher.boundingBox()).x).toBeLessThan(before.x);
    await expect(sheet).toHaveCount(0);
    await launcher.click();
    const { panel, workspace } = await page.evaluate(() => ({
      panel: document.querySelector(".agent-sheet").clientHeight,
      workspace: document.querySelector(".portrait-shell").clientHeight,
    }));
    expect(panel / workspace).toBeCloseTo(2 / 3, 1);
    await page.getByRole("button", { name: "关闭对话" }).click();
    await expect(launcher).toBeFocused();
  }

  await settings.click();
  await expect(launcher).toHaveCount(0);
  await expect(settings).toHaveAttribute("aria-current", "page");
  await page.getByLabel("主题").selectOption("dark");
  await page.getByRole("button", { name: "保存设置" }).click();
  await expect(page.getByRole("status")).toHaveText("已保存到本机");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({ path: "test-results/portrait-settings-dark.png" });
  await page.getByRole("button", { name: /^模型设置/ }).click();
  await expect(page.getByRole("dialog", { name: "模型设置" })).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.reload();
  await expect(today).toHaveAttribute("aria-current", "page");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(badges).toHaveText(["优先", "常规", "可选"]);
  const darkBadgeColors = await badges.evaluateAll((elements) =>
    elements.map((badge) => getComputedStyle(badge).color),
  );
  expect(new Set([...badgeColors, ...darkBadgeColors]).size).toBe(7);
  await page.screenshot({ path: "test-results/portrait-today-dark.png" });

  const nativeWindow = await app.browserWindow(page);
  await nativeWindow.evaluate((window) => window.setSize(720, 610));
  const shell = page.locator(".portrait-shell");
  await expect
    .poll(() =>
      shell.evaluate((element) => {
        const { left, width } = element.getBoundingClientRect();
        return width === 560 && Math.abs(left - (innerWidth - width) / 2) < 1;
      }),
    )
    .toBe(true);
  await expect(nav.getByRole("button")).toHaveCount(3);

  await nativeWindow.evaluate((window) => window.setSize(320, 610));
  await expect
    .poll(() => page.evaluate(() => innerWidth))
    .toBeLessThanOrEqual(321);
  expect(
    await badges.first().evaluate((badge) => {
      const range = badge.previousElementSibling.getBoundingClientRect();
      const label = badge.getBoundingClientRect();
      const card = badge.closest(".task-card").getBoundingClientRect();
      return (
        label.left > range.right &&
        label.right < card.right &&
        Math.abs(
          label.top + label.height / 2 - (range.top + range.height / 2),
        ) < 2
      );
    }),
  ).toBe(true);
  for (const tab of [today, all, settings]) {
    await tab.click();
    expect(
      await page
        .locator(".main-scroll")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBe(0);
  }
  await nativeWindow.dispose();
  await all.click();
  await launcher.click();
  await page.screenshot({
    path: "test-results/portrait-agent-dark-narrow.png",
  });
  await expect(page.getByLabel("和息序聊聊")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log(
    "PASS: portrait navigation, detail, today ranges, launcher, settings and layout at wide and narrow window sizes",
  );
} finally {
  await app.close();
}
