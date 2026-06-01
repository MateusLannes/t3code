import * as NodeOS from "node:os";

import type { VerbooSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { expandHomePath } from "../../pathExpansion.ts";

/** Matches a path that points at a JavaScript/TypeScript module entry. */
const JS_MODULE_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx)$/i;

/**
 * Decide how to spawn the configured Verboo binary.
 *
 * The `@verboo/code` CLI ships its real entry point as a JS module
 * (`dist/cli.mjs`) behind a `#!/usr/bin/env node` shim. Windows does not honor
 * shebangs, and the Claude Agent SDK only runs a path through `node` when it
 * ends in a JS extension — otherwise it tries to spawn it as a native binary,
 * which fails for a bare command like `verboo` or an extensionless shim.
 *
 * So when the configured path is a JS module we launch it with the current JS
 * runtime (`process.execPath`) directly — cross-platform, no shell, no shebang.
 * A bare command (e.g. `verboo`) is run as-is, using a shell on Windows so the
 * `.cmd`/`PATHEXT` shim resolves.
 */
export function resolveVerbooInvocation(binaryPath: string): {
  readonly command: string;
  readonly prefixArgs: ReadonlyArray<string>;
  readonly useShell: boolean;
} {
  const trimmed = binaryPath.trim();
  if (JS_MODULE_RE.test(trimmed)) {
    return { command: process.execPath, prefixArgs: [expandHomePath(trimmed)], useShell: false };
  }
  return { command: trimmed, prefixArgs: [], useShell: process.platform === "win32" };
}

/**
 * Ensure the Verboo binary's own directory is on PATH.
 *
 * The `@verboo/code` CLI is a `#!/usr/bin/env node` script, so spawning it via
 * its shim requires `node` to be resolvable from the child process's PATH. When
 * T3 Code runs as a packaged GUI app (Finder/Dock on macOS, or a packaged
 * Electron app), the process can inherit only a minimal PATH without nvm,
 * Homebrew or the npm-global bin dir — so neither `verboo` nor `node` is found.
 *
 * For nvm/npm-global installs the `verboo` shim lives in the same `bin`
 * directory as `node`. So when the configured binary path is absolute (contains
 * a path separator), we prepend its directory to PATH. A bare command name
 * (e.g. `"verboo"`) is left untouched — there is no directory to derive.
 */
export function withVerbooBinaryDirOnPath(
  env: NodeJS.ProcessEnv,
  binaryPath: string,
): NodeJS.ProcessEnv {
  const trimmed = binaryPath.trim();
  if (!/[\\/]/.test(trimmed)) return env;
  const expanded = expandHomePath(trimmed);
  const lastSep = Math.max(expanded.lastIndexOf("/"), expanded.lastIndexOf("\\"));
  const dir = lastSep > 0 ? expanded.slice(0, lastSep) : expanded.slice(0, lastSep + 1);
  if (!dir) return env;
  const delimiter = process.platform === "win32" ? ";" : ":";
  const current = env.PATH ?? "";
  const parts = current.split(delimiter).filter(Boolean);
  if (parts.includes(dir)) return env;
  return { ...env, PATH: [dir, ...parts].join(delimiter) };
}

export const resolveVerbooHomePath = Effect.fn("resolveVerbooHomePath")(function* (
  config: Pick<VerbooSettings, "homePath">,
): Effect.fn.Return<string, never, Path.Path> {
  const path = yield* Path.Path;
  const homePath = config.homePath.trim();
  return path.resolve(homePath.length > 0 ? expandHomePath(homePath) : NodeOS.homedir());
});

export const makeVerbooEnvironment = Effect.fn("makeVerbooEnvironment")(function* (
  config: Pick<VerbooSettings, "homePath">,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Effect.fn.Return<NodeJS.ProcessEnv, never, Path.Path> {
  const homePath = config.homePath.trim();
  if (homePath.length === 0) return baseEnv;
  const resolvedHomePath = yield* resolveVerbooHomePath(config);
  return {
    ...baseEnv,
    HOME: resolvedHomePath,
  };
});

export const makeVerbooContinuationGroupKey = Effect.fn("makeVerbooContinuationGroupKey")(
  function* (config: Pick<VerbooSettings, "homePath">): Effect.fn.Return<string, never, Path.Path> {
    const resolvedHomePath = yield* resolveVerbooHomePath(config);
    return `verboo:home:${resolvedHomePath}`;
  },
);

export const makeVerbooCapabilitiesCacheKey = Effect.fn("makeVerbooCapabilitiesCacheKey")(
  function* (
    config: Pick<VerbooSettings, "binaryPath" | "homePath">,
  ): Effect.fn.Return<string, never, Path.Path> {
    const resolvedHomePath = yield* resolveVerbooHomePath(config);
    return `${config.binaryPath}\0${resolvedHomePath}`;
  },
);
