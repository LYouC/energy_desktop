import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDir = await mkdtemp(path.join(tmpdir(), "xixu-smoke-"));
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
let { app, page } = await launch();
try {
  const navigation = page.getByRole("navigation", { name: "主导航" });
  await expect(navigation.getByRole("button")).toHaveCount(3);
  const maximized = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isMaximized(),
    );
  const maximize = page.getByRole("button", { name: "最大化窗口" });
  await maximize.focus();
  await page.keyboard.press("Enter");
  const restore = page.getByRole("button", { name: "还原窗口" });
  await expect(restore).toBeVisible();
  await expect.poll(maximized).toBe(true);
  await restore.click();
  await expect.poll(maximized).toBe(false);
  await page.getByRole("button", { name: "最小化窗口" }).click();
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isMinimized(),
      ),
    )
    .toBe(true);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].restore(),
  );

  for (const [title, description] of [
    ["完成产品调研报告", "形成可检查的初稿"],
    ["英语练习", "完成一次阅读练习"],
  ]) {
    await page
      .getByRole("button", { name: "记下一件事", exact: true })
      .first()
      .click();
    const detail = page.locator(".detail-page");
    await detail.getByLabel("任务名称").fill(title);
    await detail
      .getByLabel("说明", { exact: true })
      .fill(`${description}，下一步打开${title}的材料`);
    await detail.getByRole("button", { name: "保存任务", exact: true }).click();
    await expect(detail).not.toBeVisible();
  }
  await page.getByLabel("此刻的能量").selectOption("有些疲惫");
  const before = await page.evaluate(() => window.desktop.load());
  expect(before.messages).toHaveLength(0);
  expect(before.arrangements).toHaveLength(0);
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  await page.getByRole("button", { name: "重新分析", exact: true }).click();
  expect(await page.getByLabel("和息序聊聊").inputValue()).toContain(
    "有些疲惫",
  );
  await page.getByRole("button", { name: "关闭对话" }).click();
  await page.getByRole("button", { name: /所有任务/ }).click();
  await expect(
    page.getByRole("heading", { name: "所有任务", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".task-list-row")).toHaveCount(2);
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  await expect(page.getByLabel("和息序聊聊")).toHaveValue(/有些疲惫/);
  await page.getByRole("button", { name: "关闭对话" }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("主题").selectOption("dark");
  await page.getByLabel("明确偏好").fill("晚上保留休息时间");
  await page.getByRole("button", { name: "保存设置" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.screenshot({ path: "test-results/desktop-dark.png" });
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  await page.getByRole("button", { name: "查看当前上下文" }).click();
  await expect(page.locator(".context-preview")).toContainText("有些疲惫");
  await expect(page.locator(".context-preview")).toContainText(
    "晚上保留休息时间",
  );
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByLabel("和息序聊聊").fill("保留这段输入草稿");
  await page.waitForTimeout(400);
  await app.close();
  ({ app, page } = await launch());
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "打开 Agent 对话" }).click();
  await expect(page.getByLabel("和息序聊聊")).toHaveValue("保留这段输入草稿");
  await page.getByRole("button", { name: "关闭对话" }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("主题").selectOption("light");
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.screenshot({ path: "test-results/desktop-light.png" });
  await page.getByRole("button", { name: /所有任务/ }).click();
  await page.locator(".task-list-row").filter({ hasText: "英语练习" }).click();
  await page.getByLabel("任务状态").selectOption("done");
  await page.getByRole("button", { name: "保存任务", exact: true }).click();
  await page.getByLabel("按完成状态筛选").selectOption("done");
  await expect(page.locator(".task-list-row")).toHaveCount(1);
  await expect(page.locator(".task-list-row")).toContainText("英语练习");
  await page.locator(".task-list-row").click();
  await page.getByRole("button", { name: "删除任务", exact: true }).click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(page.locator(".task-list-row")).toHaveCount(0);
  await page.getByRole("button", { name: "今日任务", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 900 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: "test-results/desktop-narrow.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
  console.log(
    "PASS: CRUD, latest energy, themes, context, SQLite restart, draft, narrow layout",
  );
  const closed = page.waitForEvent("close");
  await page.getByRole("button", { name: "关闭窗口" }).click();
  await closed;
} finally {
  await app.close();
}
