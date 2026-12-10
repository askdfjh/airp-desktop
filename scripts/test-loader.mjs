// --import 入口：注册 src 解析钩子（见 resolve-src.mjs）。
import { register } from "node:module";

register("./resolve-src.mjs", import.meta.url);
