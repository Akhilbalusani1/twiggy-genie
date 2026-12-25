// Bundles our own TypeScript into plain JS; npm packages stay external.
import { build } from 'esbuild';
await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: { server: 'src/server.ts', app: 'src/app.ts', seed: '../../scripts/seed.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  plugins: [{
    name: 'externals',
    setup(b) {
      b.onResolve({ filter: /^[^./]/ }, (a) => a.kind === 'entry-point' || a.path.startsWith('@twiggy/') ? undefined : { path: a.path, external: true });
    },
  }],
});
