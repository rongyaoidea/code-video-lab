#!/usr/bin/env node
// Scaffold a new video: node harness/new.mjs <slug> [--title "My Video"]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const a = { _: [], title: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--title') { a.title = argv[i + 1] || ''; i++; }
    else if (!argv[i].startsWith('--')) a._.push(argv[i]);
  }
  return a;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const args = parse(process.argv.slice(2));
const slug = (args._[0] || '').trim().toLowerCase();
if (!/^[a-z0-9][a-z0-9-_]*$/.test(slug)) {
  console.error('Usage: node harness/new.mjs <slug> [--title "My Video"]\nSlug: lowercase letters, digits, "-" or "_".');
  process.exit(1);
}
const dir = path.join(ROOT, 'videos', slug);
if (fs.existsSync(dir)) {
  console.error(`Already exists: videos/${slug}`);
  process.exit(1);
}

const title = args.title || slug;
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
  html, body { margin: 0; width: 100%; height: 100%; background: #0c0f14; overflow: hidden; }
  canvas { display: block; width: 100vw; height: 100vh; }
</style>
</head>
<body>
<canvas id="stage" width="1920" height="1080"></canvas>
<script>
(() => {
  // Contract: window.VIDEO + window.renderAt(t) + window.__ready = true.
  // Every pixel must be a pure function of t — no Date.now(), no Math.random().
  const W = 1920, H = 1080, FPS = 30, DURATION = 6;
  window.VIDEO = { width: W, height: H, fps: FPS, duration: DURATION };

  const TITLE = ${JSON.stringify(title)};
  const ctx = document.getElementById('stage').getContext('2d', { alpha: false });
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x); };

  window.renderAt = async (t) => {
    t = clamp(t, 0, DURATION);

    // background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#10151d');
    bg.addColorStop(1, '#080a0e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // moving accent bar
    const p = easeOut(t / DURATION);
    ctx.fillStyle = '#ff5b2e';
    ctx.fillRect(120, 800, 1680 * p, 6);

    // orbiting dot
    const a = t * 1.2;
    const cx = 1450 + Math.cos(a) * 190, cy = 470 + Math.sin(a) * 190;
    ctx.strokeStyle = 'rgba(242,234,219,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(1450, 470, 190, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#c7f464';
    ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2); ctx.fill();

    // title reveal
    const k = easeOut(clamp((t - 0.15) / 0.9));
    ctx.save();
    ctx.beginPath();
    ctx.rect(110, 380, 1250, 260);
    ctx.clip();
    ctx.fillStyle = '#f2eadb';
    ctx.font = '700 128px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(TITLE, 120, 560 + (1 - k) * 150);
    ctx.restore();

    // caption
    ctx.globalAlpha = smooth(0.8, 1.4, t);
    ctx.fillStyle = 'rgba(242,234,219,0.66)';
    ctx.font = '500 30px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('frame ' + Math.min(Math.round(DURATION * FPS) - 1, Math.floor(t * FPS)) + ' / ' + Math.round(DURATION * FPS) + '  ·  t = ' + t.toFixed(2) + 's', 124, 660);
    ctx.globalAlpha = 1;
  };

  window.renderAt(0).then(() => { window.__ready = true; });
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
fs.writeFileSync(path.join(dir, 'index.html'), html);
console.log(`Created videos/${slug}/index.html`);
console.log(`Preview: npm run render -- ${slug} --workers 2`);
console.log(`Stills:  npm run stills -- ${slug} --stills 0,2,5`);
