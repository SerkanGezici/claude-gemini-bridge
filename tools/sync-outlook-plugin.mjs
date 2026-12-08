// ADR-0008: the app's Outlook tool ships inside the bridge package (assets/plugins/outlook-local), so a PC
// without the user's Claude plugins still has it. Copies the plugin from the outlook-local repo (tests left out).
// Usage: node tools/sync-outlook-plugin.mjs [path-to-outlook-local-repo]
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = resolve(process.argv[2] ?? join(import.meta.dirname, '..', '..', 'outlook-local'));
const src = join(repo, 'plugins', 'outlook-local');
const dst = join(import.meta.dirname, '..', 'assets', 'plugins', 'outlook-local');
if (!existsSync(join(src, '.claude-plugin', 'plugin.json'))) throw new Error(`outlook-local plugin not found: ${src}`);
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true, filter: (p) => !/[\\/]tests([\\/]|$)/.test(p.slice(src.length)) });
cpSync(join(repo, 'LICENSE'), join(dst, 'LICENSE'));
const { version } = JSON.parse(readFileSync(join(dst, '.claude-plugin', 'plugin.json'), 'utf8'));
writeFileSync(join(dst, 'BUNDLED.md'), `Copied from the outlook-local repo by tools/sync-outlook-plugin.mjs. Version ${version}. Do not edit here.\n`);
console.log(`outlook-local ${version} -> ${dst}`);
