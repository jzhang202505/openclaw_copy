import {
  hasConfiguredSecretInput,
  normalizeEnvSecretInputString,
  normalizeSecretInputString,
  resolveSecretInputRef,
} from "./secret-input-utils.js";

export function hasConfiguredMemorySecretInput(value: unknown): boolean {
  return hasConfiguredSecretInput(value);
}

export function resolveMemorySecretInputString(params: {
  value: unknown;
  path: string;
}): string | undefined {
  const ref = resolveSecretInputRef(params.value);
  if (ref?.source === "env") {
    const envValue = normalizeEnvSecretInputString(process.env[ref.id]);
    if (envValue) {
      return envValue;
    }
  }
  // Non-throwing path: voyage memory_search calls hit this BEFORE the gateway runtime
  // snapshot is threaded in. Throwing on raw exec/op SecretRefs (e.g. op-voyage) caused
  // every memory_search to fail and the agent to fall back to direct wiki file reads,
  // accidentally surfacing absolute paths in answers. Defer resolution to call time.
  return normalizeSecretInputString(params.value);
}
