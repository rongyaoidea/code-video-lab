#!/usr/bin/env node
// Builds a GitHub Actions matrix from the VIDEOS env var ("all" or comma-separated slugs).
// Prints `matrix={"include":[...]}` on stdout (for $GITHUB_OUTPUT), diagnostics on stderr.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEOS = path.join(ROOT, 'videos');
const raw = (process.env.VIDEOS || '').trim();

if (!raw) {
  console.error('VIDEOS is empty — pass one or more video slugs, or "all".');
  process.exit(1);
}

let slugs;
if (raw.toLowerCase() === 'all') {
  slugs = fs.readdirSync(VIDEOS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(VIDEOS, d.name, 'index.html')))
    .map((d) => d.name)
    .sort();
} else {
  slugs = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

if (!slugs.length) {
  console.error('No videos selected.');
  process.exit(1);
}

for (const slug of slugs) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) {
    console.error(`Invalid video slug: ${JSON.stringify(slug)}`);
    process.exit(1);
  }
  if (!fs.existsSync(path.join(VIDEOS, slug, 'index.html'))) {
    console.error(`Video not found: videos/${slug}/index.html`);
    process.exit(1);
  }
}

console.log('matrix=' + JSON.stringify({ include: slugs.map((video) => ({ video })) }));
