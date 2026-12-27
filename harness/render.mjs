#!/usr/bin/env node
// Deterministic HTML/canvas → MP4 renderer.
// Playwright Chromium captures one PNG per frame; FFmpeg encodes H.264 (BT.709).
//
// Contract for videos/<slug>/index.html -- before setting window.__ready = true:
//   window.VIDEO = { width, height, fps, duration }        // optional; defaults 1920x1080, 30fps, 10s
//   window.renderAt = async (t) => { ... }                 // draw the frame at time t (seconds)
//   window.__ready = true                                  // set after fonts/assets are loaded
//
// Anything not driven by renderAt (CSS animations, WAAPI) is paused and seeked to t automatically.
//
// Usage:
//   node harness/render.mjs <slug>                          full render -> videos/<slug>/out/<slug>.mp4
//   node harness/render.mjs <slug> --stills 0,1.5,3.5       PNG stills -> videos/<slug>/out/stills/
//   node harness/render.mjs <slug> --from 2 --to 4          render only 2s..4s
//   options: --workers 4  --scale 0.5  --crf 16  --preset medium  --threads 2
//            --out path.mp4  --audio path.wav  --noaudio  --keep-temp
//            --w 1920 --h 1080 --fps 30 --duration 8
//   env: CHROME_PATH (use a specific browser), CHROME_ARGS (extra Chromium flags), VERBOSE=1

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEOS = path.join(ROOT, 'videos');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.ktx2': 'application/octet-stream',
  '.glsl': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
};

function usage() {
  console.log(`Usage:
  node harness/render.mjs <slug> [options]

Options:
  --stills t1,t2,...   render PNG stills instead of a video (seconds)
  --from <sec>         start time (default 0)
  --to <sec>           end time (default: video duration)
  --workers <n>        parallel browser workers (default: min(4, CPU threads))
  --scale <n>          output scale, e.g. 0.5 for a fast preview (default 1)
  --crf <n>            x264 CRF, lower = better (default 16)
  --preset <name>      x264 preset (default medium)
  --threads <n>        FFmpeg threads per worker (default 2)
  --out <path>         output mp4 (default videos/<slug>/out/<slug>.mp4); for --stills a directory
  --audio <path>       audio file (default: videos/<slug>/audio.{wav,mp3,m4a,aac,ogg,flac} if present)
  --noaudio            ignore audio
  --w/--h <px>         override window.VIDEO width/height
  --fps <n>            override window.VIDEO fps
  --duration <sec>     override window.VIDEO duration
  --keep-temp          keep temporary segments
  --help               show this help`);
}

function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '-h' || k === '--help') a.help = true;
    else if (k === '--noaudio') a.noaudio = true;
    else if (k === '--keep-temp') a.keepTemp = true;
    else if (k.startsWith('--')) {
      const key = k.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) a[key] = true;
      else { a[key] = next; i++; }
    } else a._.push(k);
  }
  return a;
}

function num(v, name, { min = -Infinity, max = Infinity, int = false } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number, got: ${v}`);
  if (int && !Number.isInteger(n)) throw new Error(`--${name} must be an integer, got: ${v}`);
  if (n < min || n > max) throw new Error(`--${name} must be in [${min}, ${max}], got: ${v}`);
  return n;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        let p = path.resolve(ROOT, '.' + decodeURIComponent(u.pathname));
        if (p !== ROOT && !p.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('403'); }
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
        if (!fs.existsSync(p) || !fs.statSync(p).isFile()) { res.writeHead(404); return res.end('404 ' + u.pathname); }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        fs.createReadStream(p).pipe(res);
      } catch (e) {
        res.writeHead(500); res.end(String(e));
      }
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function ffmpeg(args) {
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  p.stdin.on('error', () => {});
  const done = new Promise((resolve, reject) => {
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg not found in PATH - install FFmpeg first') : e));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}`))));
  });
  return { p, done };
}

function writeAsync(stream, buf) {
  return new Promise((resolve, reject) => {
    if (stream.destroyed || stream.writableEnded) return reject(new Error('ffmpeg stdin closed early'));
    if (stream.write(buf)) return resolve();
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); reject(new Error('ffmpeg stdin closed before drain')); };
    const cleanup = () => { stream.off('drain', onDrain); stream.off('close', onClose); };
    stream.once('drain', onDrain);
    stream.once('close', onClose);
  });
}

const CHROME_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--force-color-profile=srgb',
  '--disable-lcd-text',
  '--font-render-hinting=none',
  '--hide-scrollbars',
  '--mute-audio',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--autoplay-policy=no-user-gesture-required',
  '--enable-unsafe-swiftshader', // lets WebGL work on GPU-less CI runners via SwiftShader
  ...(process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(/\s+/).filter(Boolean) : []),
];

function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: CHROME_ARGS,
    timeout: 120000,
  });
}

async function openPage(browser, url, W, H, prefix = '') {
  const ctx = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: SCALE,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    const type = m.type();
    if (type === 'error' || type === 'warning' || process.env.VERBOSE) console.log(`${prefix}[page ${type}] ${m.text()}`);
  });
  page.on('pageerror', (e) => console.log(`${prefix}[page error] ${e.message}`));
  page.on('requestfailed', (r) => console.log(`${prefix}[request failed] ${r.url()} ${r.failure()?.errorText || ''}`));
  await page.goto(url, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 300000 });
  await page.evaluate(() => (document.fonts ? document.fonts.ready : true));
  return page;
}

async function seek(page, t) {
  await page.evaluate(async (time) => {
    for (const a of document.getAnimations()) {
      try { a.pause(); a.currentTime = time * 1000; } catch {}
    }
    if (typeof window.renderAt === 'function') await window.renderAt(time);
    // Two rAFs let style/layout/paint flush without depending on wall-clock time.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }, t);
}

function shot(page, W, H) {
  return page.screenshot({
    type: 'png',
    clip: { x: 0, y: 0, width: W, height: H },
    caret: 'hide',
    timeout: 120000,
  });
}

let SCALE = 1;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args._.length) { usage(); process.exit(args.help ? 0 : 1); }

  const slug = String(args._[0]).replace(/[\\/]+$/, '');
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) throw new Error(`invalid video slug: ${slug}`);
  const videoDir = path.join(VIDEOS, slug);
  if (!fs.existsSync(path.join(videoDir, 'index.html'))) {
    throw new Error(`video not found: videos/${slug}/index.html (create one with: npm run new -- ${slug})`);
  }

  SCALE = args.scale !== undefined ? num(args.scale, 'scale', { min: 0.1, max: 2 }) : 1;
  const CRF = args.crf !== undefined ? num(args.crf, 'crf', { min: 0, max: 51, int: true }) : 16;
  const PRESET = args.preset !== undefined ? String(args.preset) : 'medium';
  const THREADS = args.threads !== undefined ? num(args.threads, 'threads', { min: 1, max: 16, int: true }) : 2;
  const WORKERS_ARG = args.workers !== undefined ? num(args.workers, 'workers', { min: 1, max: 16, int: true }) : null;
  const HAS_RANGE = args.from !== undefined || args.to !== undefined;

  const srv = await startServer();
  const port = srv.address().port;
  const rel = path.relative(ROOT, videoDir).split(path.sep).join('/');
  const url = `http://127.0.0.1:${port}/${rel}/index.html`;

  const probeBrowser = await launchBrowser();
  const extraBrowsers = [];
  let tmp = null;
  let page0 = null;

  try {
    // ---- probe window.VIDEO -------------------------------------------------
    const pctx = await probeBrowser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'UTC' });
    const probe = await pctx.newPage();
    probe.on('pageerror', (e) => console.log(`[page error] ${e.message}`));
    await probe.goto(url, { waitUntil: 'load', timeout: 180000 });
    await probe.waitForFunction(() => window.__ready === true, undefined, { timeout: 300000 });
    const cfg = await probe.evaluate(() => window.VIDEO || window.DEMO || {});
    await pctx.close();

    const W = args.w !== undefined ? num(args.w, 'w', { min: 16, max: 16384, int: true }) : num(cfg.width || 1920, 'width');
    const H = args.h !== undefined ? num(args.h, 'h', { min: 16, max: 16384, int: true }) : num(cfg.height || 1080, 'height');
    const FPS = args.fps !== undefined ? num(args.fps, 'fps', { min: 1, max: 240 }) : num(cfg.fps || 30, 'fps');
    const DUR = args.duration !== undefined ? num(args.duration, 'duration', { min: 0.01, max: 36000 }) : num(cfg.duration || 10, 'duration');
    const TOTAL = Math.max(1, Math.round(DUR * FPS));
    const tStart = args.from !== undefined ? num(args.from, 'from', { min: 0 }) : 0;
    const tEnd = args.to !== undefined ? num(args.to, 'to', { min: 0 }) : DUR;

    // ---- stills mode --------------------------------------------------------
    if (args.stills !== undefined) {
      const times = String(args.stills).split(',').map((s) => Number(s.trim()));
      if (!times.length || times.some((t) => !Number.isFinite(t) || t < 0)) throw new Error('--stills must be comma-separated non-negative seconds, e.g. 0,1.5,3');
      const outDir = args.out ? path.resolve(String(args.out)) : path.join(videoDir, 'out', 'stills');
      fs.mkdirSync(outDir, { recursive: true });
      const t0 = performance.now();
      const page = await openPage(probeBrowser, url, W, H, '');
      for (const t of times) {
        await seek(page, t);
        const buf = await shot(page, W, H);
        const file = path.join(outDir, `t${t.toFixed(2).padStart(5, '0')}.png`);
        fs.writeFileSync(file, buf);
        console.log(`  still ${t.toFixed(2)}s -> ${path.relative(ROOT, file)}`);
      }
      await page.context().close();
      console.log(`[ok] ${times.length} still(s) in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
      return;
    }

    // ---- video mode ---------------------------------------------------------
    let f0 = Math.round(tStart * FPS);
    let f1 = Math.min(TOTAL, Math.round(tEnd * FPS));
    f0 = Math.max(0, Math.min(TOTAL, f0));
    if (!(f1 > f0)) throw new Error(`empty frame range: from=${tStart}s to=${tEnd}s (video duration ${DUR}s)`);
    const frames = f1 - f0;

    let audioPath = null;
    if (!args.noaudio) {
      if (args.audio !== undefined) {
        audioPath = path.resolve(String(args.audio));
        if (!fs.existsSync(audioPath)) throw new Error(`audio not found: ${audioPath}`);
      } else {
        for (const ext of ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac']) {
          const c = path.join(videoDir, `audio.${ext}`);
          if (fs.existsSync(c)) { audioPath = c; break; }
        }
      }
    }

    const out = args.out ? path.resolve(String(args.out)) : path.join(videoDir, 'out', `${slug}.mp4`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-video-'));
    const cpu = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
    const WORKERS = Math.max(1, Math.min(WORKERS_ARG ?? Math.min(4, Math.max(2, cpu)), frames, 16));
    const chunk = Math.ceil(frames / WORKERS);

    console.log(`> ${rel}  ${W}x${H} @ ${FPS}fps  frames ${f0}-${f1 - 1} (${frames}, ${(frames / FPS).toFixed(2)}s)  scale=${SCALE}`);
    console.log(`  workers=${WORKERS}  x264=${PRESET}/crf${CRF}  threads=${THREADS}${audioPath ? `  audio=${path.relative(ROOT, audioPath)}` : ''}${HAS_RANGE ? `  range=${tStart}..${tEnd}s` : ''}`);
    const started = performance.now();
    const state = { done: 0 };
    const logEvery = Math.max(1, Math.round(FPS * 2));
    const segs = [];
    const jobs = [];

    for (let w = 0; w < WORKERS; w++) {
      const a = f0 + w * chunk;
      const b = Math.min(f1, a + chunk);
      if (a >= b) break;
      const seg = path.join(tmp, `seg_${String(w).padStart(2, '0')}.mp4`);
      segs.push(seg);
      jobs.push((async () => {
        const br = w === 0 ? probeBrowser : await launchBrowser();
        if (w > 0) extraBrowsers.push(br);
        const page = await openPage(br, url, W, H, `[w${w}] `);
        if (w === 0) page0 = page;
        const ff = ffmpeg([
          '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
          '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
          '-r', String(FPS),
          '-c:v', 'libx264', '-preset', PRESET, '-crf', String(CRF), '-threads', String(THREADS),
          '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', String(Math.max(1, Math.round(FPS * 2))),
          '-x264-params', 'aq-mode=3',
          '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
          '-movflags', '+faststart', seg,
        ]);
        try {
          for (let f = a; f < b; f++) {
            await seek(page, f / FPS);
            await writeAsync(ff.p.stdin, await shot(page, W, H));
            state.done++;
            if (state.done % logEvery === 0 || state.done === frames) {
              const el = (performance.now() - started) / 1000;
              const rate = state.done / Math.max(el, 0.001);
              const eta = Math.max(0, (frames - state.done) / Math.max(rate, 0.001));
              console.log(`  ${String(state.done).padStart(4)}/${frames} frames  ${el.toFixed(1)}s  ${rate.toFixed(1)} fps  eta ${eta.toFixed(0)}s`);
            }
          }
          ff.p.stdin.end();
          await ff.done;
        } catch (e) {
          try { ff.p.kill('SIGKILL'); } catch {}
          throw e;
        } finally {
          await page.context().close().catch(() => {});
        }
      })().catch((e) => { throw new Error(`worker ${w}: ${e.message}`); }));
    }

    await Promise.all(jobs);

    // ---- concat segments + mux audio ---------------------------------------
    const list = path.join(tmp, 'list.txt');
    fs.writeFileSync(list, segs.map((s) => `file '${s.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    const enc = ['-f', 'concat', '-safe', '0', '-i', list];
    if (audioPath) {
      if (tStart > 0) enc.push('-ss', String(tStart));
      enc.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'apad', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-shortest');
    } else {
      enc.push('-c', 'copy');
    }
    enc.push('-movflags', '+faststart', out);
    await ffmpeg(enc).done;

    const secs = (performance.now() - started) / 1000;
    const mb = fs.statSync(out).size / 1048576;
    console.log(`[ok] ${out}  (${mb.toFixed(1)} MB, ${frames} frames in ${secs.toFixed(1)}s = ${(frames / Math.max(secs, 0.001)).toFixed(1)} fps)`);
  } finally {
    try { await page0?.context().close(); } catch {}
    for (const b of extraBrowsers) await b.close().catch(() => {});
    await probeBrowser.close().catch(() => {});
    srv.close();
    if (tmp) {
      if (args.keepTemp) console.log(`  temp kept: ${tmp}`);
      else { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
    }
  }
}

main().catch((e) => { console.error('[error] ' + (e && e.message ? e.message : e)); process.exit(1); });
