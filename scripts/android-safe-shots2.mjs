// 补测：聊天页顶栏、高级设置（.nx-settings .nx-topbar）在安卓视口下的状态栏避让
import fs from "node:fs";

const OUT = "C:/Users/OOTD/airp-desktop/docs/ui/screens/android-safe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("没有找到 page target");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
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
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, "base64"));
};
const probe = () =>
  js(`(()=>{
    const out=[];
    for (const sel of ['.nx-chat-head','.nx-chat-head-row','.nx-settings .nx-topbar','.nx-topbar-inner','.nx-settings','.nx-set-wrap']) {
      const el=document.querySelector(sel);
      if(!el) continue;
      const r=el.getBoundingClientRect();
      out.push({sel, top:Math.round(r.top), bottom:Math.round(r.bottom), padTop:getComputedStyle(el).paddingTop});
    }
    return out;
  })()`);

const clickContains = (text) =>
  js(`(()=>{
    const el=[...document.querySelectorAll('button,a,[role=tab],[role=button]')].find(x=>((x.innerText||'').replace(/\\s+/g,'')).includes('${text}'));
    if(!el) return false;
    el.scrollIntoView({block:'center'});
    el.click();
    return true;
  })()`);

// 1) 聊天页
console.log("去书架:", await clickContains("书架"));
await sleep(900);
console.log("点最近会话:", await clickContains("继续"));
await sleep(1500);
console.log("06-chat", JSON.stringify(await probe()));
await shot("06-chat");

// 2) 我的 -> 高级设置
console.log("回我的:", await clickContains("我的"));
await sleep(1000);
console.log("进高级设置:", await clickContains("高级设置"));
await sleep(1500);
console.log("07-advanced", JSON.stringify(await probe()));
await shot("07-advanced");

// 3) 高级设置 -> 帮助（若在列表里）
console.log("找使用指南:", await clickContains("使用指南"));
await sleep(1300);
console.log("08-help", JSON.stringify(await probe()));
await shot("08-help");

ws.close();
console.log("done");
