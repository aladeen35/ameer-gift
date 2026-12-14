// Measures the demo museum on a phone-sized viewport: draw calls, triangles, render passes and
// CPU frame time per scene. Software GL (SwiftShader) makes absolute ms meaningless for a phone,
// so compare runs against each other and read draw calls / triangles as the hard numbers.
//   npm run build && npm run preview &   then:   node tools/perf-probe.mjs [low,medium,high]
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://localhost:4173/";
const tiers = (process.argv[2] || "low,medium,high").split(",");
const FRAMES = +(process.env.FRAMES || 90);

// Counts every draw and framebuffer bind between two requestAnimationFrame callbacks.
const probe = () => {
  const st = { calls: 0, tris: 0, fbos: 0, frames: [] };
  window.__probe = st;
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const p = C.prototype;
    const tri = (mode, n) => (mode === 4 ? n / 3 : 0);
    const wrap = (name, fn) => { const o = p[name]; if (o) p[name] = function (...a) { fn(a); return o.apply(this, a); }; };
    wrap("drawElements", a => { st.calls++; st.tris += tri(a[0], a[1]); });
    wrap("drawArrays", a => { st.calls++; st.tris += tri(a[0], a[2]); });
    wrap("drawElementsInstanced", a => { st.calls++; st.tris += tri(a[0], a[1]) * a[4]; });
    wrap("drawArraysInstanced", a => { st.calls++; st.tris += tri(a[0], a[2]) * a[3]; });
    wrap("bindFramebuffer", () => { st.fbos++; });
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(t => {
    const t0 = performance.now(); cb(t);
    if (st.on) st.frames.push({ calls: st.calls, tris: st.tris, fbos: st.fbos, ms: performance.now() - t0 });
    st.calls = 0; st.tris = 0; st.fbos = 0;
  });
};

async function sample(page, label) {
  await page.evaluate(() => { window.__probe.frames = []; window.__probe.on = true; });
  await page.waitForFunction(n => window.__probe.frames.length >= n, FRAMES, { timeout: 180000, polling: 250 });
  const fr = await page.evaluate(() => { window.__probe.on = false; return window.__probe.frames.filter(f => f.calls > 0); });
  if (!fr.length) return { label, frames: 0 };
  const med = k => { const v = fr.map(f => f[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const ms = fr.map(f => f.ms).sort((a, b) => a - b);
  return { label, frames: fr.length, calls: med("calls"), tris: Math.round(med("tris")), passes: med("fbos"), cpuMsAvg: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1), cpuMsP95: +ms[Math.floor(ms.length * 0.95)].toFixed(1) };
}

const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const rows = [];
for (const q of tiers) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(probe);
  await page.goto(`${BASE}museum.html?demo=1&q=${q}&lang=ar&soon=100000`);
  await page.locator("#soon").waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
  rows.push({ tier: q, ...(await sample(page, "waiting")) });
  await page.goto(`${BASE}museum.html?demo=1&q=${q}&lang=ar`);
  await page.locator("#sheet").waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
  rows.push({ tier: q, ...(await sample(page, "entrance")) });
  await page.click("#enter");
  await page.waitForFunction(() => window.__ag?.S.mode === "museum", null, { timeout: 120000 });
  await page.waitForTimeout(4000);
  rows.push({ tier: q, ...(await sample(page, "hall")) });
  await ctx.close();
}
await browser.close();
console.table(rows);
if (process.env.JSON) console.log(JSON.stringify(rows));
