import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleCodexConversationBindingResolved,
  handleCodexConversationInboundClaim,
  startCodexConversationThread,
} from "./conversation-binding.js";

let tempDir: string;

type NotificationHandler = (notification: Record<string, unknown>) => void;

const mocks = vi.hoisted(() => {
  const notificationHandlers: NotificationHandler[] = [];
  const request = vi.fn();
  return {
    notificationHandlers,
    request,
    client: {
      request,
      addNotificationHandler: vi.fn((handler: NotificationHandler) => {
        notificationHandlers.push(handler);
        return () => {
          const index = notificationHandlers.indexOf(handler);
          if (index >= 0) {
            notificationHandlers.splice(index, 1);
          }
        };
      }),
      addRequestHandler: vi.fn(() => () => undefined),
    },
  };
});

vi.mock("./app-server/shared-client.js", () => ({
  getSharedCodexAppServerClient: vi.fn(async () => mocks.client),
}));

const friendlyPluginConfig = { appServer: { personality: "friendly" } };

describe("codex conversation binding", () => {
  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "openclaw-codex-binding-"));
  });

  afterEach(async () => {
    mocks.request.mockReset();
    mocks.client.addNotificationHandler.mockClear();
    mocks.client.addRequestHandler.mockClear();
    mocks.notificationHandlers.length = 0;
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("passes configured personality when creating a bound Codex thread", async () => {
    const sessionFile = path.join(tempDir, "session.jsonl");
    mocks.request.mockResolvedValueOnce({
      thread: { id: "thread-1", cwd: tempDir },
      model: "gpt-5.5",
      modelProvider: "openai",
    });

    await startCodexConversationThread({
      pluginConfig: friendlyPluginConfig,
      sessionFile,
      workspaceDir: tempDir,
    });

    expect(mocks.request).toHaveBeenCalledWith(
      "thread/start",
      expect.objectContaining({ personality: "friendly" }),
      expect.anything(),
    );
  });

  it("passes configured personality when attaching an existing bound Codex thread", async () => {
    const sessionFile = path.join(tempDir, "session.jsonl");
    mocks.request.mockResolvedValueOnce({
      thread: { id: "thread-1", cwd: tempDir },
      model: "gpt-5.5",
      modelProvider: "openai",
    });

    await startCodexConversationThread({
      pluginConfig: friendlyPluginConfig,
      sessionFile,
      workspaceDir: tempDir,
      threadId: "thread-1",
    });

    expect(mocks.request).toHaveBeenCalledWith(
      "thread/resume",
      expect.objectContaining({ personality: "friendly" }),
      expect.anything(),
    );
  });

  it("passes configured personality on bound Codex turns", async () => {
    const sessionFile = path.join(tempDir, "session.jsonl");
    await fs.writeFile(
      `${sessionFile}.codex-app-server.json`,
      JSON.stringify({
        schemaVersion: 1,
        threadId: "thread-1",
        cwd: tempDir,
        model: "gpt-5.5",
        approvalPolicy: "never",
        sandbox: "danger-full-access",
      }),
    );
    mocks.request.mockImplementation(async (method: string) => {
      if (method === "turn/start") {
        queueMicrotask(() => {
          for (const handler of mocks.notificationHandlers) {
            handler({
              method: "turn/completed",
              params: {
                threadId: "thread-1",
                turn: {
                  id: "turn-1",
                  status: "completed",
                  items: [{ type: "agentMessage", id: "message-1", text: "done" }],
                },
              },
            });
          }
        });
        return { turn: { id: "turn-1" } };
      }
      throw new Error(`unexpected request: ${method}`);
    });

    const result = await handleCodexConversationInboundClaim(
      {
        content: "run this",
        channel: "discord",
        isGroup: true,
        commandAuthorized: true,
      },
      {
        channelId: "discord",
        pluginBinding: {
          bindingId: "binding-1",
          pluginId: "codex",
          pluginRoot: tempDir,
          channel: "discord",
          accountId: "default",
          conversationId: "channel-1",
          boundAt: Date.now(),
          data: {
            kind: "codex-app-server-session",
            version: 1,
            sessionFile,
            workspaceDir: tempDir,
          },
        },
      },
      { pluginConfig: friendlyPluginConfig },
    );

    expect(result).toEqual({ handled: true, reply: { text: "done" } });
    expect(mocks.request).toHaveBeenCalledWith(
      "turn/start",
      expect.objectContaining({ personality: "friendly" }),
      expect.anything(),
    );
  });

  it("clears the Codex app-server sidecar when a pending bind is denied", async () => {
    const sessionFile = path.join(tempDir, "session.jsonl");
    const sidecar = `${sessionFile}.codex-app-server.json`;
    await fs.writeFile(sidecar, JSON.stringify({ schemaVersion: 1, threadId: "thread-1" }));

    await handleCodexConversationBindingResolved({
      status: "denied",
      decision: "deny",
      request: {
        data: {
          kind: "codex-app-server-session",
          version: 1,
          sessionFile,
          workspaceDir: tempDir,
        },
        conversation: {
          channel: "discord",
          accountId: "default",
          conversationId: "channel:1",
        },
      },
    });

    await expect(fs.stat(sidecar)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("consumes inbound bound messages when command authorization is absent", async () => {
    const result = await handleCodexConversationInboundClaim(
      {
        content: "run this",
        channel: "discord",
        isGroup: true,
      },
      {
        channelId: "discord",
        pluginBinding: {
          bindingId: "binding-1",
          pluginId: "codex",
          pluginRoot: tempDir,
          channel: "discord",
          accountId: "default",
          conversationId: "channel-1",
          boundAt: Date.now(),
          data: {
            kind: "codex-app-server-session",
            version: 1,
            sessionFile: path.join(tempDir, "session.jsonl"),
            workspaceDir: tempDir,
          },
        },
      },
    );

    expect(result).toEqual({ handled: true });
  });
});
