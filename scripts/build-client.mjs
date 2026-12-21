import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
mkdirSync('dist/client', { recursive: true });
await build({ entryPoints: ['src/client/main.ts'], bundle: true, outfile: 'dist/client/main.js', format: 'esm', target: 'es2022', sourcemap: true, minify: false });
copyFileSync('src/client/index.html', 'dist/client/index.html');
console.log('client built');
