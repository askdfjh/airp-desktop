import { logError } from "@/lib/appLog";

export type SearchProvider = "duckduckgo" | "serper" | "bing" | "brave" | "tavily";

interface ProviderConfig {
  name: string;
  url: string;
  keyHeader: string;
  keyLabel: string;
  keyPlaceholder: string;
  signupUrl: string;
  docs: string;
}

export const SEARCH_PROVIDERS: Record<SearchProvider, ProviderConfig> = {
  duckduckgo: {
    name: "DuckDuckGo",
    url: "",
    keyHeader: "",
    keyLabel: "无需 API Key",
    keyPlaceholder: "",
    signupUrl: "",
    docs: "免费，无需配置，结果较少",
  },
  serper: {
    name: "Serper.dev",
    url: "https://google.serper.dev/search",
    keyHeader: "X-API-KEY",
    keyLabel: "Serper.dev API Key",
    keyPlaceholder: "输入 Serper.dev API Key",
    signupUrl: "https://serper.dev",
    docs: "Google 搜索结果，免费 2500 次/月",
  },
  bing: {
    name: "Bing Search",
    url: "https://api.bing.microsoft.com/v7.0/search",
    keyHeader: "Ocp-Apim-Subscription-Key",
    keyLabel: "Bing Search API Key",
    keyPlaceholder: "输入 Azure Bing Search Key",
    signupUrl: "https://portal.azure.com/#create/microsoft.bingsearch",
    docs: "微软 Bing 搜索，免费层 1000 次/月",
  },
  brave: {
    name: "Brave Search",
    url: "https://api.search.brave.com/res/v1/web/search",
    keyHeader: "X-Subscription-Token",
    keyLabel: "Brave Search API Key",
    keyPlaceholder: "输入 Brave Search API Key",
    signupUrl: "https://brave.com/search/api/",
    docs: "Brave 独立搜索引擎，免费 2000 次/月",
  },
  tavily: {
    name: "Tavily",
    url: "https://api.tavily.com/search",
    keyHeader: "X-API-KEY",
    keyLabel: "Tavily API Key",
    keyPlaceholder: "输入 Tavily API Key",
    signupUrl: "https://tavily.com",
    docs: "AI 原生搜索引擎，免费 1000 次/月",
  },
};

/** 解码搜索结果里常见的 HTML 实体（各引擎返回的 snippet 常带 &amp; 等）。 */
export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export async function webSearch(query: string, provider: SearchProvider, apiKey: string): Promise<string> {
  let out: string;
  if (provider === "duckduckgo" || !apiKey) {
    out = await searchDuckDuckGo(query);
  } else if (provider === "serper") out = await searchSerper(query, apiKey);
  else if (provider === "bing") out = await searchBing(query, apiKey);
  else if (provider === "brave") out = await searchBrave(query, apiKey);
  else if (provider === "tavily") out = await searchTavily(query, apiKey);
  else out = await searchDuckDuckGo(query);
  return decodeHtmlEntities(out);
}

async function tauriHttpFetch(url: string, method: string = "GET", headers: Record<string, string> = {}, body?: string): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  const args: Record<string, unknown> = { url, method, headers };
  if (body !== undefined) args.body = body;
  return await invoke<string>("http_fetch", args);
}

async function searchSerper(query: string, apiKey: string): Promise<string> {
  const url = "https://google.serper.dev/search";
  const headers: Record<string, string> = { "X-API-KEY": apiKey, "Content-Type": "application/json" };
  const body = JSON.stringify({ q: query, gl: "cn", hl: "zh-cn" });
  const jsonText = await tauriHttpFetch(url, "POST", headers, body);
  const data = JSON.parse(jsonText);
  const parts: string[] = [];
  if (data.answerBox?.answer) parts.push("【直接答案】" + data.answerBox.answer);
  if (data.answerBox?.snippet) parts.push("【摘要】" + data.answerBox.snippet);
  if (data.knowledgeGraph?.description) parts.push("【知识图谱】" + data.knowledgeGraph.description);
  const organic = (data.organic || []).slice(0, 8);
  if (organic.length > 0) {
    parts.push("【搜索结果】");
    organic.forEach((r: Record<string, unknown>, i: number) => {
      parts.push(`${i + 1}. ${r.title || ""}`);
      parts.push(`   ${r.snippet || ""}`);
      parts.push(`   ${r.link || ""}`);
    });
  }
  return parts.join("\n") || "未找到相关结果";
}

async function searchBing(query: string, apiKey: string): Promise<string> {
  const url = "https://api.bing.microsoft.com/v7.0/search?q=" + encodeURIComponent(query) + "&count=8&mkt=zh-CN";
  const headers: Record<string, string> = { "Ocp-Apim-Subscription-Key": apiKey };
  const jsonText = await tauriHttpFetch(url, "GET", headers);
  const data = JSON.parse(jsonText);
  const parts: string[] = [];
  if (data.webPages?.value?.length > 0) {
    parts.push("【搜索结果】");
    data.webPages.value.slice(0, 8).forEach((r: Record<string, unknown>, i: number) => {
      parts.push(`${i + 1}. ${r.name || ""}`);
      if (r.snippet) parts.push(`   ${r.snippet}`);
      if (r.url) parts.push(`   ${r.url}`);
    });
  }
  return parts.join("\n") || "未找到相关结果";
}

async function searchBrave(query: string, apiKey: string): Promise<string> {
  const url = "https://api.search.brave.com/res/v1/web/search?q=" + encodeURIComponent(query) + "&count=8";
  const headers: Record<string, string> = { "X-Subscription-Token": apiKey, "Accept": "application/json" };
  const jsonText = await tauriHttpFetch(url, "GET", headers);
  const data = JSON.parse(jsonText);
  const parts: string[] = [];
  const web = data.web?.results || [];
  if (web.length > 0) {
    parts.push("【搜索结果】");
    web.slice(0, 8).forEach((r: Record<string, unknown>, i: number) => {
      parts.push(`${i + 1}. ${r.title || ""}`);
      if (r.description) parts.push(`   ${r.description}`);
      if (r.url) parts.push(`   ${r.url}`);
    });
  }
  return parts.join("\n") || "未找到相关结果";
}

async function searchTavily(query: string, apiKey: string): Promise<string> {
  const url = "https://api.tavily.com/search";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const body = JSON.stringify({ api_key: apiKey, query, search_depth: "basic", max_results: 8 });
  const jsonText = await tauriHttpFetch(url, "POST", headers, body);
  const data = JSON.parse(jsonText);
  const parts: string[] = [];
  if (data.answer) parts.push("【AI 摘要】" + data.answer);
  const results = data.results || [];
  if (results.length > 0) {
    parts.push("【搜索结果】");
    results.forEach((r: Record<string, unknown>, i: number) => {
      parts.push(`${i + 1}. ${r.title || ""}`);
      if (r.content) parts.push(`   ${r.content}`);
      if (r.url) parts.push(`   ${r.url}`);
    });
  }
  return parts.join("\n") || "未找到相关结果";
}

const SEARCH_REQUEST_TIMEOUT = 5000;
const SEARCH_STAGE_TIMEOUT = 6000;

async function fetchWithTimeout(url: string, timeoutMs = SEARCH_REQUEST_TIMEOUT): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  // Promise.race 只让前端提前返回；Rust 端请求由 http_fetch 的客户端超时（P1-16）兜底
  return await Promise.race([
    invoke<string>("http_fetch", { url, method: "GET", headers: {} }),
    new Promise<string>((_, reject) =>
      setTimeout(() => reject(new Error(`请求超时 (${timeoutMs}ms)`)), timeoutMs)
    ),
  ]);
}

async function searchDuckDuckGo(query: string): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  // 只预置 DuckDuckGo 自己的同意 cookie，不再清空全站 cookie：
  // reqwest 的 Jar 不支持按域名清空，旧实现 http_clear_cookies 会误删其他站点的 cookie。
  try {
    await invoke("http_set_cookie", { args: { url: "https://duckduckgo.com/", name: "accept", value: "auto", domain: "duckduckgo.com", path: "/" } });
    await invoke("http_set_cookie", { args: { url: "https://duckduckgo.com/", name: "duckduckgo-accept", value: "true", domain: "duckduckgo.com", path: "/" } });
  } catch (e) {
    logError("[search] DDG cookie 预置失败", e instanceof Error ? e.message : String(e), e);
  }

  // 并发执行多个策略，返回第一个成功的结果；全部失败或总超时返回 null
  const firstSuccessful = async (
    label: string,
    tasks: Array<() => Promise<string>>,
    timeoutMs = SEARCH_STAGE_TIMEOUT,
  ): Promise<string | null> => {
    try {
      return await Promise.race([
        Promise.any(tasks.map((t) => t())),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`总超时 (${timeoutMs}ms)`)), timeoutMs)
        ),
      ]);
    } catch (e) {
      const errs = (e as { errors?: unknown[] }).errors;
      const detail = errs?.length
        ? errs.map((x) => (x instanceof Error ? x.message : String(x))).join(" | ")
        : e instanceof Error ? e.message : String(e);
      logError(`[search] ${label} 失败`, detail);
      return null;
    }
  };

  // 策略 1+2：Bing HTML 与 DDG HTML 并发，取第一个可用结果（总超时 6s，单请求 5s）
  const htmlResult = await firstSuccessful("Bing/DDG HTML", [
    async () => {
      const bingUrl = "https://www.bing.com/search?q=" + encodeURIComponent(query) + "&setlang=zh-cn";
      const html = await fetchWithTimeout(bingUrl);
      const results: string[] = [];
      // Bing results: <li class="b_algo">...</li>
      const liRe = /<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
      let m: RegExpExecArray | null;
      let idx = 0;
      while ((m = liRe.exec(html)) !== null && idx < 8) {
        const block = m[1];
        const titleM = /<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i.exec(block);
        const snippetM = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block) ||
                          /<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
        if (titleM) {
          idx++;
          const title = titleM[2].replace(/<[^>]*>/g, "").trim();
          const link = titleM[1];
          results.push(`${idx}. ${title}`);
          if (snippetM) {
            const snippet = snippetM[1].replace(/<[^>]*>/g, "").trim();
            if (snippet) results.push(`   ${snippet}`);
          }
          results.push(`   ${link}`);
        }
      }
      if (results.length === 0) throw new Error("Bing 未解析到结果");
      return results.join("\n");
    },
    async () => {
      const searchUrl = "https://duckduckgo.com/html/?q=" + encodeURIComponent(query);
      const html = await fetchWithTimeout(searchUrl);
      const results: string[] = [];
      const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippetRe = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
      const links: string[] = [], titles: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = linkRe.exec(html)) !== null) {
        // DuckDuckGo uses redirect URLs, extract the real URL
        let url = m[1];
        const uRe = /uddg=([^&]+)/.exec(url);
        if (uRe) url = decodeURIComponent(uRe[1]);
        links.push(url);
        titles.push(m[2].replace(/<[^>]*>/g, "").trim());
      }
      const snippets: string[] = [];
      while ((m = snippetRe.exec(html)) !== null) snippets.push(m[1].replace(/<[^>]*>/g, "").trim());
      if (links.length === 0) throw new Error("DuckDuckGo 未解析到结果");
      for (let i = 0; i < Math.min(links.length, 5); i++) {
        results.push(`${i + 1}. ${titles[i] || ""}`);
        if (snippets[i]) results.push(`   ${snippets[i]}`);
        results.push(`   ${links[i] || ""}`);
      }
      return results.join("\n");
    },
  ]);
  if (htmlResult) return htmlResult;

  // 策略 3+4：DDG Instant Answer 与 Google News RSS 并发兜底
  const fallbackResult = await firstSuccessful("DDG API/Google News RSS", [
    async () => {
      const apiUrl = "https://api.duckduckgo.com/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1&no_redirect=1";
      const jsonText = await fetchWithTimeout(apiUrl);
      const data = JSON.parse(jsonText);
      const parts: string[] = [];
      if (data.AbstractText) parts.push("【摘要】" + data.AbstractText);
      if (data.Answer) parts.push("【答案】" + data.Answer);
      if (data.Definition) parts.push("【定义】" + data.Definition);
      const related = (data.RelatedTopics || []).slice(0, 5);
      for (const r of related) {
        if (r.Text) parts.push("- " + r.Text);
      }
      const topics = (data.Topics || []).slice(0, 5);
      for (const t of topics) {
        if (t.Text) parts.push("- " + t.Text);
      }
      if (parts.length === 0) throw new Error("DuckDuckGo API 无有效数据");
      return parts.join("\n");
    },
    async () => {
      const rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + "&hl=zh-CN&gl=CN&ceid=CN:zh-Hans";
      const xml = await fetchWithTimeout(rssUrl);
      const results: string[] = [];
      const itemRe = /<item>([\s\S]*?)<\/item>/gi;
      let m: RegExpExecArray | null;
      let idx = 0;
      while ((m = itemRe.exec(xml)) !== null && idx < 8) {
        const block = m[1];
        const titleM = /<title>([\s\S]*?)<\/title>/.exec(block);
        const linkM = /<link>([\s\S]*?)<\/link>/.exec(block);
        const pubM = /<pubDate>([\s\S]*?)<\/pubDate>/.exec(block);
        const descM = /<description>([\s\S]*?)<\/description>/.exec(block);
        if (titleM) {
          idx++;
          results.push(`${idx}. ${titleM[1].replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, "").trim()}`);
          if (descM) {
            const desc = descM[1].replace(/<[^>]*>/g, "").replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, "").trim();
            if (desc) results.push(`   ${desc}`);
          }
          if (pubM) results.push(`   时间: ${pubM[1]}`);
          if (linkM) results.push(`   ${linkM[1]}`);
        }
      }
      if (results.length === 0) throw new Error("Google News RSS 无结果");
      return results.join("\n");
    },
  ]);
  if (fallbackResult) return fallbackResult;

  return "搜索未返回结果。请尝试在设置(Settings)中配置其他搜索服务（Serper.dev、Bing、Brave、Tavily）的 API Key 以获得更可靠的搜索体验。";
}
