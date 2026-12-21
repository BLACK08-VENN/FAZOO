import { spawnSync } from 'node:child_process';
const result = spawnSync('corepack', ['pnpm', 'audit', '--json'], { encoding: 'utf8' });
let audit;
try {
  audit = JSON.parse(result.stdout);
} catch {
  throw new Error('Dependency audit could not run.');
}
if (!audit.metadata || !audit.advisories) throw new Error('Unexpected audit response.');
const unresolved = Object.values(audit.advisories);
if (unresolved.length) {
  console.error(
    unresolved.map((a) => `${a.severity}: ${a.module_name} ${a.github_advisory_id}`).join('\n'),
  );
  process.exitCode = 1;
} else {
  console.log('No dependency advisories reported.');
}
