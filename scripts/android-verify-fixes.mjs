// 验证：1) 原生剪贴板读取权限是否通  2) 换模型弹层里切换服务商是否真的换列表
import fs from "node:fs";

const OUT = "C:/Users/OOTD/airp-desktop/docs/ui/screens/android-safe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("没找到 page target");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
await new Promise((r) => ws.addEventListener("open", r));
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? rej(new Error(method + " " + JSON.stringify(m.error))) : res(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description ?? "exception" };
  return r.result?.value;
};
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, "base64"));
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

// 1) 剪贴板读取（Tauri 插件）
const clip = await js(`(async()=>{ try { return await window.__TAURI_INTERNALS__.invoke('plugin:clipboard-manager|read_text'); } catch(e) { return 'ERR ' + (e?.message||e); } })()`);
console.log("clipboard.read_text ->", JSON.stringify(clip));

// 2) 进会话
const click = (text) =>
  js(`(()=>{const el=[...document.querySelectorAll('button,a,[role=tab]')].find(x=>((x.innerText||'').replace(/\\s+/g,'')).includes('${text}'));if(!el)return false;el.click();return true;})()`);
console.log("书架->继续:", await click("继续"));
await sleep(1400);

// 3) header 的 ⋯ 菜单
console.log("打开 ⋯:", await js(`(()=>{const b=[...document.querySelectorAll('.nx-chat-menuwrap button')];if(!b.length)return false;b[b.length-1].click();return true;})()`));
await sleep(700);
console.log("点换个 AI 模型:", await click("换个AI模型"));
await sleep(900);

const probe = () =>
  js(`(()=>{
    const sheet=document.querySelector('.nx-model-sheet');
    if(!sheet) return {sheet:false};
    const chips=[...sheet.querySelectorAll('.nx-model-providers .nx-chip')].map(c=>({t:c.innerText.trim(), on:c.className.includes('on')}));
    const models=[...sheet.querySelectorAll('.nx-model-n')].map(m=>m.innerText.trim());
    return {sheet:true, chips, models};
  })()`);

let p = await probe();
console.log("初始:", JSON.stringify(p));
await shot("09-model-sheet");

// 4) 点非当前服务商
if (p.chips && p.chips.length > 1) {
  const target = p.chips.find((c) => !c.on) ?? p.chips[1];
  await js(`(()=>{const c=[...document.querySelectorAll('.nx-model-providers .nx-chip')].find(x=>x.innerText.trim()==='${target.t}');if(!c)return false;c.click();return true;})()`);
  await sleep(900);
  p = await probe();
  console.log(`点「${target.t}」后:`, JSON.stringify(p));
  await shot("10-model-switch");
}

ws.close();
console.log("done");
