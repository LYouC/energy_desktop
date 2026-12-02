import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const directory = await mkdtemp(path.join(tmpdir(), "xixu-agent-ui-"));
await mkdir("test-results", { recursive: true });
// 配置损坏也必须能够打开工作台并在设置中恢复。
await writeFile(path.join(directory, "model-config.json"), "{broken-json");
const app = await electron.launch({
  args: ["."],
  env: { ...process.env, XIXU_DATA_DIR: directory, XIXU_API_KEY: "" },
});
const page = await app.firstWindow();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const launcher = page.getByRole("button", { name: "打开 Agent 对话" });
const closeChat = page.getByRole("button", { name: "关闭对话" });
try {
  await launcher.click();
  await page.getByLabel("和息序聊聊").fill("帮我推进报告");
  const sessionBeforeClose = (await page.evaluate(() => window.desktop.load()))
    .activeSessionId;
  await closeChat.click();
  await expect(launcher).toBeFocused();
  await launcher.click();
  await expect(page.getByLabel("和息序聊聊")).toHaveValue("帮我推进报告");
  expect(
    (await page.evaluate(() => window.desktop.load())).activeSessionId,
  ).toBe(sessionBeforeClose);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const dialog = page.locator(".modal-content");
  await expect(dialog).toContainText("模型设置");
  expect(
    (await page.evaluate(() => window.desktop.load())).messages,
  ).toHaveLength(0);
  await dialog.getByLabel("模型 API Key").fill("ui-test-placeholder");
  await dialog.getByRole("button", { name: "保存模型设置" }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "模型设置", exact: true }).click();
  await expect(dialog.getByLabel("模型 API Key")).toHaveValue("");
  expect(
    await page.evaluate(() => window.desktop.agentConfig()),
  ).not.toHaveProperty("apiKey");
  await page.screenshot({ path: "test-results/agent-model-settings.png" });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();

  // 测试传输只生成固定片段，避免 UI 回归触发真实模型调用。
  await app.evaluate(({ ipcMain }) => {
    let pending;
    let retryId;
    ipcMain.removeHandler("agent:send");
    ipcMain.removeHandler("agent:cancel");
    ipcMain.handle("agent:send", (event, request) => {
      if (request.text === "重试测试") {
        if (!retryId) {
          retryId = request.runId;
          for (const chunk of [
            { type: "text", text: "失败的半段文字" },
            { type: "retry", text: "正在自动重试（3/3）…" },
          ])
            event.sender.send("agent:event", {
              runId: request.runId,
              ...chunk,
            });
          throw new Error("测试网络失败");
        }
        if (retryId !== request.runId) throw new Error("重试没有复用标识");
        return null;
      }
      event.sender.send("agent:event", {
        runId: request.runId,
        type: "status",
        text: "正在查看相关任务背景…",
      });
      event.sender.send("agent:event", {
        runId: request.runId,
        type: "text",
        text: "可以先整理",
      });
      event.sender.send("agent:event", {
        runId: request.runId,
        type: "text",
        text: "报告提纲。",
      });
      return new Promise((resolve) => {
        pending = resolve;
      });
    });
    ipcMain.handle("agent:cancel", () => {
      pending?.(null);
      pending = undefined;
    });
  });
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.locator(".message.assistant")).toContainText(
    "可以先整理报告提纲。",
  );
  await expect(page.getByLabel("和息序聊聊")).toBeDisabled();
  await closeChat.click();
  await expect(page.getByRole("dialog", { name: "Agent 对话" })).toHaveCount(0);
  await launcher.click();
  await expect(page.locator(".message.assistant")).toContainText(
    "可以先整理报告提纲。",
  );
  await expect(page.getByRole("button", { name: "取消生成" })).toBeVisible();
  await page.getByRole("button", { name: "取消生成", exact: true }).click();
  await expect(page.getByLabel("和息序聊聊")).toBeEnabled();
  await expect(page.locator(".message.assistant")).toHaveCount(0);
  expect((await page.evaluate(() => window.desktop.load())).tasks).toHaveLength(
    0,
  );

  await page.getByLabel("和息序聊聊").fill("第二轮协助");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.locator(".message.assistant")).toContainText("报告提纲");
  await page.getByRole("button", { name: "新建对话", exact: true }).click();
  await expect(page.getByLabel("和息序聊聊")).toBeEnabled();
  await expect(page.locator(".message.assistant")).toHaveCount(0);
  expect(
    (await page.evaluate(() => window.desktop.load())).sessions,
  ).toHaveLength(2);
  await page.screenshot({ path: "test-results/agent-new-session.png" });

  await page.getByLabel("和息序聊聊").fill("重试测试");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const retry = page.getByRole("button", { name: "重试本轮" });
  await expect(retry).toBeVisible();
  await expect(page.getByText("失败的半段文字")).toHaveCount(0);
  await page.getByLabel("和息序聊聊").fill("保留新的草稿");
  await retry.click();
  await expect(page.getByLabel("和息序聊聊")).toBeEnabled();
  await expect(retry).toHaveCount(0);
  await expect(page.getByLabel("和息序聊聊")).toHaveValue("保留新的草稿");

  // A18 验证卡片合并展示与接受后的安排和字段联动。
  await page.evaluate(async () => {
    let state = await window.desktop.load();
    const taskId = crypto.randomUUID();
    const now = new Date().toISOString();
    state = await window.desktop.execute(state.revision, {
      type: "saveTask",
      task: {
        id: taskId,
        version: 0,
        title: "整理发票",
        description: "",
        startDate: "",
        expectedDate: "2026-11-20",
        status: "todo",
        parentId: null,
        importance: null,
        progressEnabled: false,
        progressWeight: null,
        progressStage: 0,
        updatedAt: now,
      },
    });
    state = await window.desktop.execute(state.revision, {
      type: "schedule",
      taskId,
      date: "2026-11-20",
      scope: "核对发票",
    });
    const proposalId = crypto.randomUUID();
    const change = {
      taskId,
      taskVersion: state.tasks.find((task) => task.id === taskId).version,
      children: [],
    };
    await window.desktop.execute(state.revision, {
      type: "reply",
      message: {
        id: crypto.randomUUID(),
        sessionId: state.activeSessionId,
        role: "assistant",
        text: "建议把整理发票移到明天。",
        createdAt: now,
        proposalId,
      },
      proposal: {
        id: proposalId,
        sessionId: state.activeSessionId,
        createdAt: now,
        cards: [
          {
            id: crypto.randomUUID(),
            taskId,
            title: "整理发票",
            reason: "给今天的报告留出时间",
            status: "pending",
            previousExpectedDate: "2026-11-20",
            changes: [
              {
                ...change,
                id: crypto.randomUUID(),
                type: "schedule",
                label: "移到新日期",
                fromDate: "2026-11-20",
                date: "2026-11-21",
                scope: "核对发票",
              },
              {
                ...change,
                id: crypto.randomUUID(),
                type: "update",
                label: "更新任务",
                date: "",
                scope: "",
                patch: {
                  startDate: "2026-11-19",
                  expectedDate: "2026-11-21",
                  description: "保留目标和硬截止",
                },
              },
            ],
          },
        ],
      },
    });
  });
  await page.reload();
  await launcher.click();
  const card = page.locator(".proposal-change");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("待接受", { exact: true })).toHaveCount(0);
  await expect(card).toContainText("2026-11-20 → 2026-11-21 · 核对发票");
  await expect(card).toContainText("预计开始：2026-11-19");
  await expect(card).toContainText("预计完成：2026-11-20 → 2026-11-21");
  await expect(card).toContainText("说明：保留目标和硬截止");
  await expect(
    card.getByText("给今天的报告留出时间", { exact: true }),
  ).toHaveCount(1);
  const accept = card.getByRole("button", { name: "接受", exact: true });
  await expect(accept).toHaveCount(1);
  await expect(
    card.getByRole("button", { name: "拒绝", exact: true }),
  ).toHaveCount(1);
  const pending = await page.evaluate(() => window.desktop.load());
  expect(pending.tasks[0].description).toBe("");
  expect(pending.arrangements.map(({ date }) => date)).toEqual(["2026-11-20"]);
  await accept.click();
  await expect(card).toContainText("已接受");
  const applied = await page.evaluate(() => window.desktop.load());
  expect(applied.tasks[0].description).toBe("保留目标和硬截止");
  expect(applied.tasks[0].startDate).toBe("2026-11-19");
  expect(applied.tasks[0].expectedDate).toBe("2026-11-21");
  expect(applied.arrangements.map(({ date }) => date)).toEqual(["2026-11-21"]);

  await page.evaluate(async () => {
    let state = await window.desktop.load();
    const taskId = crypto.randomUUID();
    state = await window.desktop.execute(state.revision, {
      type: "saveTask",
      task: {
        ...state.tasks[0],
        id: taskId,
        version: 0,
        title: "之后会删除的任务",
      },
    });
    const task = state.tasks.find(({ id }) => id === taskId);
    const proposal = structuredClone(state.proposals[0]);
    proposal.id = crypto.randomUUID();
    proposal.cards[0].id = crypto.randomUUID();
    proposal.cards[0].taskId = taskId;
    proposal.cards[0].title = task.title;
    proposal.cards[0].status = "pending";
    for (const change of proposal.cards[0].changes) {
      change.taskId = taskId;
      change.taskVersion = task.version;
    }
    const next = await window.desktop.execute(state.revision, {
      type: "reply",
      message: {
        id: crypto.randomUUID(),
        sessionId: state.activeSessionId,
        role: "assistant",
        text: "另一项安排建议。",
        createdAt: new Date().toISOString(),
        proposalId: proposal.id,
      },
      proposal,
    });
    await window.desktop.execute(next.revision, {
      type: "deleteTask",
      id: task.id,
    });
  });
  await page.reload();
  await launcher.click();
  const obsoleteCard = page.locator(".proposal-change").last();
  await obsoleteCard.getByRole("button", { name: "接受", exact: true }).click();
  await expect(obsoleteCard.getByRole("alert")).toHaveText(
    "执行失败：任务已被删除。",
  );
  await expect(obsoleteCard.getByRole("button")).toHaveCount(0);
  await page.reload();
  await launcher.click();
  await expect(obsoleteCard.getByRole("alert")).toHaveText(
    "执行失败：任务已被删除。",
  );

  await page.evaluate(async () => {
    let state = await window.desktop.load();
    for (let index = 0; index < 4; index++) {
      state = await window.desktop.execute(state.revision, {
        type: "session",
        id: crypto.randomUUID(),
      });
    }
  });
  await page.reload();
  await launcher.click();
  await page.getByRole("button", { name: "对话历史", exact: true }).click();
  await dialog.getByLabel("每页对话数").selectOption("5");
  await expect(dialog.getByRole("listitem")).toHaveCount(5);
  await expect(dialog.locator("time").first()).toHaveAttribute("datetime", /T/);
  await dialog.getByRole("button", { name: "下一页" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await dialog.getByRole("button", { name: /^删除对话：/ }).click();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await dialog.getByRole("button", { name: /^删除对话：/ }).click();
  await dialog.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(5);
  await expect(dialog.getByRole("button", { name: "下一页" })).toBeDisabled();
  const afterDeletion = await page.evaluate(() => window.desktop.load());
  expect(afterDeletion.sessions).toHaveLength(5);
  expect(afterDeletion.tasks).toEqual(applied.tasks);
  expect(errors).toEqual([]);
  console.log(
    "PASS: model settings, stream preview, cancellation, same-turn retry, session switch, proposal acceptance, history pagination and deletion; no model requests",
  );
} finally {
  await app.close();
}
