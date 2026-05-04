import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import {
  classifyGatewayEventLoopHealthReasons,
  createGatewayEventLoopHealthMonitor,
} from "./event-loop-health.js";

describe("classifyGatewayEventLoopHealthReasons", () => {
  it("does not degrade on utilization or CPU from a sub-second sample", () => {
    expect(
      classifyGatewayEventLoopHealthReasons({
        intervalMs: 250,
        delayP99Ms: 20,
        delayMaxMs: 25,
        utilization: 1,
        cpuCoreRatio: 1,
      }),
    ).toEqual([]);
  });

  it("degrades on utilization and CPU after a stable sample window", () => {
    expect(
      classifyGatewayEventLoopHealthReasons({
        intervalMs: 1_000,
        delayP99Ms: 20,
        delayMaxMs: 25,
        utilization: 0.99,
        cpuCoreRatio: 0.95,
      }),
    ).toEqual(["event_loop_utilization", "cpu"]);
  });

  it("still degrades on event-loop delay from a short sample", () => {
    expect(
      classifyGatewayEventLoopHealthReasons({
        intervalMs: 250,
        delayP99Ms: 20,
        delayMaxMs: 1_500,
        utilization: 0.1,
        cpuCoreRatio: 0.1,
      }),
    ).toEqual(["event_loop_delay"]);
  });

  it("keeps rate baselines until a full sample window is available", () => {
    vi.useFakeTimers();
    try {
      const startedAt = 10_000;
      vi.setSystemTime(startedAt);
      const monitor = createGatewayEventLoopHealthMonitor();

      vi.setSystemTime(startedAt + 250);
      expect(monitor.snapshot()).toBeUndefined();

      vi.setSystemTime(startedAt + 1_000);
      const first = monitor.snapshot();
      expect(first).toEqual(expect.objectContaining({ intervalMs: 1_000 }));

      vi.setSystemTime(startedAt + 1_250);
      expect(monitor.snapshot()).toBe(first);

      vi.setSystemTime(startedAt + 2_000);
      const second = monitor.snapshot();
      expect(second).toEqual(expect.objectContaining({ intervalMs: 1_000 }));
      expect(second).not.toBe(first);

      monitor.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
