import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findLegacyConfigIssues } from "../config/legacy.js";
import type { OpenClawConfig } from "../config/types.js";
import {
  applyPluginDoctorCompatibilityMigrations,
  clearPluginDoctorContractRegistryCache,
  listPluginDoctorLegacyConfigRules,
} from "./doctor-contract-registry.js";
import {
  createColdPluginConfig,
  createColdPluginFixture,
  createColdPluginHermeticEnv,
  isColdPluginRuntimeLoaded,
} from "./test-helpers/cold-plugin-fixtures.js";
import { cleanupTrackedTempDirs, makeTrackedTempDir } from "./test-helpers/fs-fixtures.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  return makeTrackedTempDir("openclaw-doctor-contract-load-paths", tempDirs);
}

function makeHermeticDoctorEnv(stateDir: string): NodeJS.ProcessEnv {
  return {
    ...createColdPluginHermeticEnv(stateDir),
    OPENCLAW_DISABLE_BUNDLED_PLUGINS: "1",
  };
}

function writeDoctorContractApi(pluginRoot: string, pluginId: string): void {
  fs.writeFileSync(
    path.join(pluginRoot, "doctor-contract-api.cjs"),
    `
const pluginId = ${JSON.stringify(pluginId)};

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

module.exports = {
  legacyConfigRules: [
    {
      path: ["plugins", "entries", pluginId, "config", "summaryModel"],
      message: "load-path doctor contract warning",
    },
  ],
  normalizeCompatibilityConfig({ cfg }) {
    const root = isRecord(cfg) ? { ...cfg } : {};
    const plugins = isRecord(root.plugins) ? { ...root.plugins } : {};
    const entries = isRecord(plugins.entries) ? { ...plugins.entries } : {};
    const entry = isRecord(entries[pluginId]) ? { ...entries[pluginId] } : {};
    const llm = isRecord(entry.llm) ? { ...entry.llm } : {};
    const allowedModels = Array.isArray(llm.allowedModels) ? [...llm.allowedModels] : [];
    if (!allowedModels.includes("openai-codex/gpt-5.4-mini")) {
      allowedModels.push("openai-codex/gpt-5.4-mini");
    }
    root.plugins = plugins;
    plugins.entries = entries;
    entries[pluginId] = entry;
    entry.llm = {
      ...llm,
      allowModelOverride: true,
      allowedModels,
    };
    return {
      config: root,
      changes: ["configured load-path doctor contract LLM policy"],
    };
  },
};
`,
    "utf8",
  );
}

function createDoctorPluginConfig(pluginRoot: string, pluginId: string): OpenClawConfig {
  return {
    plugins: {
      load: { paths: [pluginRoot] },
      entries: {
        [pluginId]: {
          enabled: true,
          config: {
            summaryModel: "gpt-5.4-mini",
          },
        },
      },
    },
  };
}

function readPluginLlmPolicy(config: OpenClawConfig, pluginId: string): Record<string, unknown> {
  const entry = config.plugins?.entries?.[pluginId] as { llm?: unknown } | undefined;
  return entry?.llm && typeof entry.llm === "object" && !Array.isArray(entry.llm)
    ? (entry.llm as Record<string, unknown>)
    : {};
}

beforeEach(() => {
  clearPluginDoctorContractRegistryCache();
});

afterEach(() => {
  clearPluginDoctorContractRegistryCache();
  cleanupTrackedTempDirs(tempDirs);
});

describe("doctor contract registry load-path plugins", () => {
  it("discovers doctor warning rules from plugins.load.paths", () => {
    const stateDir = makeTempDir();
    const pluginRoot = makeTempDir();
    const fixture = createColdPluginFixture({
      rootDir: pluginRoot,
      pluginId: "load-path-doctor",
    });
    writeDoctorContractApi(pluginRoot, fixture.pluginId);
    const config = createDoctorPluginConfig(pluginRoot, fixture.pluginId);

    const rules = listPluginDoctorLegacyConfigRules({
      config,
      env: makeHermeticDoctorEnv(stateDir),
      pluginIds: [fixture.pluginId],
    });
    expect(rules).toEqual([
      {
        path: ["plugins", "entries", fixture.pluginId, "config", "summaryModel"],
        message: "load-path doctor contract warning",
      },
    ]);
    expect(findLegacyConfigIssues(config, config, rules)).toEqual([
      {
        path: `plugins.entries.${fixture.pluginId}.config.summaryModel`,
        message: "load-path doctor contract warning",
      },
    ]);
    expect(isColdPluginRuntimeLoaded(fixture)).toBe(false);
  });

  it("applies compatibility normalizers from plugins.load.paths", () => {
    const stateDir = makeTempDir();
    const pluginRoot = makeTempDir();
    const fixture = createColdPluginFixture({
      rootDir: pluginRoot,
      pluginId: "load-path-doctor",
    });
    writeDoctorContractApi(pluginRoot, fixture.pluginId);
    const config = createColdPluginConfig(pluginRoot, fixture.pluginId);

    const result = applyPluginDoctorCompatibilityMigrations(config, {
      env: makeHermeticDoctorEnv(stateDir),
      pluginIds: [fixture.pluginId],
    });
    const llm = readPluginLlmPolicy(result.config, fixture.pluginId);

    expect(result.changes).toEqual(["configured load-path doctor contract LLM policy"]);
    expect(llm).toMatchObject({
      allowModelOverride: true,
      allowedModels: ["openai-codex/gpt-5.4-mini"],
    });
    expect(llm).not.toHaveProperty("allowAgentIdOverride");
    expect(isColdPluginRuntimeLoaded(fixture)).toBe(false);
  });
});
