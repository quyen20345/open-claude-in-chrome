// The zoom action: runs the SHIPPED takeScreenshot with a region against a mock
// CDP layer. The bug this guards: zoom returned a picture of the whole viewport
// and left the cropping to a client that never did it.
import fs from "node:fs";
import { extractFunction, compile, BACKGROUND } from "./_extract.mjs";

let fail = 0;
const ok = (c, m) => { console.log((c ? "  PASS " : "  FAIL ") + m); if (!c) fail++; };

let viewport = null; // [innerWidth, innerHeight, dpr, pageLeft, pageTop], or null when unreadable
let shots = [];
let pageZoom = 1;
const cdp = async (tabId, method, params) => {
  if (method === "Runtime.evaluate") {
    if (!viewport) throw new Error("Execution context was destroyed");
    return { result: { value: JSON.stringify(viewport) } };
  }
  shots.push(params);
  return { data: "AAAA" };
};
const src = fs.readFileSync(BACKGROUND, "utf8");
const limits = src.match(/^const MAX_SCREENSHOT_(WIDTH|HEIGHT) = \d+;$/gm).join("\n");
const takeScreenshot = compile(
  limits,
  { ensureAttached: async () => {}, cdp, dbg: () => {}, screenshotStore: new Map(), chrome: { tabs: { getZoom: async () => pageZoom } } },
  `(${extractFunction("takeScreenshot")})`
);

const zoom = async (region, vp = [2000, 1000, 1, 0, 0]) => {
  viewport = vp; shots = [];
  try {
    const r = await takeScreenshot(1, region);
    return { ...r, clip: shots[0].clip };
  } catch (e) {
    return { error: e.message };
  }
};
const at = (c, x, y, w, h) => c && c.x === x && c.y === y && c.width === w && c.height === h;
const near = (a, b) => Math.abs(a - b) < 1e-9;

let r = await zoom([100, 200, 420, 400]);
ok(at(r.clip, 100, 200, 320, 200), "captures only the region");
ok(r.zoom === 4 && r.clip.scale === 4, "enlarged to fit 1280x800");

r = await zoom([100, 200, 420, 400], [2000, 1000, 2, 0, 3000]);
ok(at(r.clip, 100, 3200, 320, 200), "scrolled page: region is relative to the viewport");
ok(near(r.clip.scale, 2) && r.zoom === 4, "2x display: same output size");

pageZoom = 1.25;
r = await zoom([100, 200, 420, 400], [2000, 1000, 1.25, 0, 0]);
pageZoom = 1;
ok(at(r.clip, 125, 250, 400, 250) && near(r.clip.width * r.clip.scale, 1280), "125% browser zoom: region converted to DIPs, same output size");

r = await zoom([0, 0, 2000, 1000]);
ok(r.zoom === 1, "a region larger than 1280x800 is never shrunk");

r = await zoom([1900, 900, 2500, 1500]);
ok(at(r.clip, 1900, 900, 100, 100), "clamped to the viewport");

for (const [name, region] of [["outside the viewport", [3000, 0, 3100, 100]], ["inverted", [400, 400, 100, 100]]]) {
  r = await zoom(region);
  ok(/empty or outside/.test(r.error || "") && shots.length === 0, `${name}: error, nothing captured`);
}
r = await zoom([0, 0, 100, 100], null);
ok(r.error && shots.length === 0, "viewport unreadable: error, not a picture of the whole page");

r = await zoom(null);
ok(at(r.clip, 0, 0, 2000, 1000) && r.zoom === 1, "no region: plain screenshot unchanged");

ok(/takeScreenshot\(tabId, args\.region\)/.test(src), "the zoom action passes its region");

console.log(fail === 0 ? "\nALL ZOOM REGION TESTS PASSED" : `\n${fail} FAILED`);
process.exit(fail ? 1 : 0);
