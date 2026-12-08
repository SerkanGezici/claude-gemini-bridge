// Bundles the bridge entry (dist/index.js + its node_modules) into one file, dist/bridge.mjs.
// Why: on /mnt/c (WSL reading the Windows disk) Node loads hundreds of small module files slowly;
// the bridge took ~7.4 s to start, the single bundle ~0.2 s. MCP servers stay plain dist/*.js
// (they load few files). Output is deterministic so the CI dist drift check keeps working.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  logLevel: 'warning',
  // Some CommonJS dependencies call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __bridgeRequire } from 'module'; const require = __bridgeRequire(import.meta.url);" },
};

await build({ ...common, entryPoints: ['dist/index.js'], outfile: 'dist/bridge.mjs' });
// DICTATE-1: the desktop app's speech-to-text helper starts on every dictation, so it is bundled too.
await build({ ...common, entryPoints: ['dist/transcribe-cli.js'], outfile: 'dist/transcribe.mjs' });
