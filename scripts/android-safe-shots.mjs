// 用 CDP 把窗口模拟成安卓手机，逐页截图并回读顶栏偏移，验证状态栏避让
import fs from "node:fs";

const OUT = "C:/Users/OOTD/airp-desktop/docs/ui/screens/android-safe";
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("没有找到 page target");
console.log("target:", page.url);

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
await new Promise((r) => ws.addEventListener("open", r));

const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? rej(new Error(method + " " + JSON.stringify(m.error))) : res(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result?.value;
};

await send("Emulation.setDeviceMetricsOverride", {
  width: 412, height: 915, deviceScaleFactor: 2.6, mobile: true, screenWidth: 412, screenHeight: 915,
});
await send("Emulation.setUserAgentOverride", {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Mobile Safari/537.36",
  platform: "Linux armv8l",
});
await send("Page.reload");
await sleep(3500);

const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, "base64"));
};

const clickText = (text) =>
  js(`(()=>{const el=[...document.querySelectorAll('button,a,[role=tab]')].find(x=>(x.innerText||'').trim()==='${text}');if(!el)return false;el.click();return true;})()`);

const probe = () =>
  js(`(()=>{
    const root=document.querySelector('.nr-app');
    const platform=root?root.dataset.platform:null;
    const boxes=['.nx-page','.nx-settings','.nx-chat-head'].map(sel=>{
      const el=document.querySelector(sel);
      if(!el) return null;
      const r=el.getBoundingClientRect();
      const cs=getComputedStyle(el);
      return {sel, top:Math.round(r.top), padTop:cs.paddingTop};
    }).filter(Boolean);
    const head=['.nr-page-head','.nr-lib-head','.nr-set-head','.nx-topbar-inner','.nx-chat-head-row'].map(sel=>{
      const el=document.querySelector(sel);
      if(!el) return null;
      const r=el.getBoundingClientRect();
      return {sel, top:Math.round(r.top), bottom:Math.round(r.bottom)};
    }).filter(Boolean);
    return {platform, vw:innerWidth, vh:innerHeight, boxes, head};
  })()`);

const pages = [
  ["01-home", null],
  ["02-quickstart", "新故事"],
  ["03-library", "素材"],
  ["04-settings", "我的"],
  ["05-home-back", "书架"],
];

for (const [name, tab] of pages) {
  if (tab) {
    const ok = await clickText(tab);
    if (!ok) console.log(`!! 没找到 tab: ${tab}`);
    await sleep(1200);
  }
  const p = await probe();
  console.log(name, JSON.stringify(p));
  await shot(name);
}

ws.close();
console.log("done ->", OUT);
