import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Minimal `.env` loader for operational scripts.
 *
 * Next.js loads env files itself; `tsx scripts/…` does not. Existing process
 * environment variables always win, so this never overwrites a shell-provided
 * secret. Values are never logged.
 */
export function loadEnvFiles(cwd = process.cwd(), files = ['.env', '.env.local']): void {
  for (const file of files) {
    const path = resolve(cwd, file);
    if (!existsSync(path)) continue;
    const content = readFileSync(path, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const equals = trimmed.indexOf('=');
      if (equals < 0) continue;
      const key = trimmed.slice(0, equals).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let value = trimmed.slice(equals + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

/** Presence check without exposing the value. */
export function hasEnv(...names: string[]): boolean {
  return names.every((name) => Boolean(process.env[name]?.trim()));
}

export function envSummary(names: string[]): Record<string, 'set' | 'missing'> {
  return Object.fromEntries(
    names.map((name) => [name, process.env[name]?.trim() ? 'set' : 'missing']),
  );
}
