import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const directory = await mkdtemp(path.join(tmpdir(), "xixu-review-"));
await mkdir("test-results", { recursive: true });
const app = await electron.launch({
  args: ["."],
  env: { ...process.env, XIXU_DATA_DIR: directory },
});
const page = await app.firstWindow();
const errors = [];
const checks = [];
page.on("pageerror", (error) => errors.push(error.message));
async function settings(theme) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("主题").selectOption(theme);
  await page.getByRole("button", { name: "保存设置" }).click();
  await expect(page.getByRole("status")).toHaveText("已保存到本机");
}
try {
  await expect(page.getByRole("heading", { name: "今日任务" })).toBeVisible();
  await page.evaluate(async () => {
    let state = await window.desktop.load();
    const task = (id, title, parentId = null) => ({
      id,
      title,
      parentId,
      version: 0,
      description: `留下可以检查的阶段产出，用户明确提供的背景，下一步先打开${title}的材料`,
      startDate: "",
      expectedDate: "",
      status: "todo",
      importance: null,
      progressEnabled: false,
      progressWeight: null,
      progressStage: 0,
      updatedAt: new Date().toISOString(),
    });
    const apply = async (command) => {
      state = await window.desktop.execute(state.revision, command);
    };
    await apply({ type: "saveTask", task: task("parent", "报告父任务") });
    await apply({
      type: "saveTask",
      task: task("child", "选中的分析子任务", "parent"),
    });
    const date = new Date();
    const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    await apply({
      type: "schedule",
      taskId: "parent",
      date: today,
      scope: "今天整理资料",
    });
    await apply({
      type: "schedule",
      taskId: "parent",
      date: "2030-01-01",
      scope: "未来交付终稿",
    });
  });
  await page.reload();
  await expect(page.locator(".task-card")).toHaveCount(1);
  await settings("system");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  await page.getByLabel("和息序聊聊").fill("系统主题切换时保留草稿");
  const before = await page.evaluate(() => window.desktop.load());
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByLabel("和息序聊聊")).toHaveValue(
    "系统主题切换时保留草稿",
  );
  const after = await page.evaluate(() => window.desktop.load());
  expect(after.arrangements).toEqual(before.arrangements);
  expect(after.messages).toEqual(before.messages);
  checks.push("跟随系统实时切换，保留草稿、安排和会话");
  await page.getByRole("button", { name: "关闭对话" }).click();
  await settings("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  checks.push("手选浅色不受系统深色事件覆盖");
  for (const theme of ["light", "dark"]) {
    await settings(theme);
    await page.getByRole("button", { name: "今日任务", exact: true }).click();
    await page.screenshot({ path: `test-results/review-${theme}-today.png` });
    await expect(page.locator(".stage-goal")).toContainText("今天整理资料");
    await page.getByRole("button", { name: "报告父任务", exact: true }).click();
    await page.screenshot({ path: `test-results/review-${theme}-task.png` });
    await expect(page.getByText("安排一次推进", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByLabel("推进日期")).toHaveCount(0);
    await expect(page.getByLabel("本次阶段目标")).toHaveCount(0);
    checks.push(`${theme}任务编辑器不显示单次阶段推进入口，原范围仍可读`);
    await page.getByRole("button", { name: "返回任务列表" }).click();
    await page.getByRole("button", { name: /所有任务/ }).click();
    await page.screenshot({ path: `test-results/review-${theme}-list.png` });
    await page.getByRole("button", { name: "今日任务", exact: true }).click();
  }
  await page.locator(".task-child-name").click();
  await page.getByRole("button", { name: "返回任务列表" }).click();
  const contrastRatios = (selectors) =>
    page.evaluate((selectors) => {
      function luminance(color) {
        const values = color
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number)
          .map((value) => value / 255)
          .map((value) =>
            value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
          );
        return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
      }
      return selectors.map((selector) => {
        const element = document.querySelector(selector);
        let parent = element;
        let background;
        while (parent) {
          background = getComputedStyle(parent).backgroundColor;
          if (background !== "rgba(0, 0, 0, 0)" && background !== "transparent")
            break;
          parent = parent.parentElement;
        }
        const foreground = getComputedStyle(element).color;
        const values = [luminance(foreground), luminance(background)].sort(
          (a, b) => a - b,
        );
        return {
          selector,
          foreground,
          background,
          ratio: (values[1] + 0.05) / (values[0] + 0.05),
        };
      });
    }, selectors);
  for (const theme of ["light", "dark"]) {
    await settings(theme);
    await page.getByRole("button", { name: "今日任务", exact: true }).click();
    const ratios = await contrastRatios([
      ".bottom-nav-item",
      ".energy-pill select",
      ".task-card.focused .task-name",
    ]);
    await page.getByRole("button", { name: "打开 Agent 对话" }).click();
    ratios.push(...(await contrastRatios([".chat-header > span"])));
    await page.getByRole("button", { name: "关闭对话" }).click();
    await page.getByRole("button", { name: "所有任务", exact: true }).click();
    await page.getByLabel("按重要性筛选").focus();
    await page.keyboard.press("Tab");
    const completionFilter = page.getByLabel("按完成状态筛选");
    await expect(completionFilter).toBeFocused();
    await expect(completionFilter).toHaveCSS("outline-style", "solid");
    ratios.push(
      ...(await contrastRatios(['select[aria-label="按完成状态筛选"]'])),
    );
    for (const result of ratios)
      expect(
        result.ratio,
        `${theme} ${result.selector} contrast`,
      ).toBeGreaterThanOrEqual(4.5);
    checks.push(`${theme}导航、能量和完成状态筛选的文字对比度均达到4.5:1`);
    await page.getByRole("button", { name: "今日任务", exact: true }).click();
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole("button", { name: "报告父任务", exact: true }).click();
  await page
    .getByLabel("任务名称", { exact: true })
    .fill("长任务标题".repeat(20));
  await page.screenshot({
    path: "test-results/review-narrow-detail.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(
      () => !!document.activeElement?.closest(".detail-page"),
    ),
  ).toBe(true);
  checks.push("320px 详情页无横向溢出，Tab 进入详情控件");
  expect(errors).toEqual([]);
  await writeFile(
    "test-results/review-results.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(checks.join("\n"));
} finally {
  await app.close();
}
