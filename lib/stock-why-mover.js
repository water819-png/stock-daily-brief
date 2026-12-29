/**
 * stock-why-mover.js — 🕵️ 總裁專線「個股漲跌歸因偵探」小模組（零外部依賴、不預存巨量歷史）
 * --------------------------------------------------------------------------------------
 * 觸發句型範例：
 *   - `3036 在漲什麼` / `中華資安 最近在漲什麼` / `7765 漲什麼` / `3036 漲跌原因`
 *   - `2376 在跌什麼` / `技嘉 為什麼跌` / `2376 下跌原因`
 * 運作流程（約 1.5 ~ 3.5 秒，走免費 replyToken 不扣推播額度）：
 *   1. 即時抓取 Google News 台灣財經 RSS 近 30 天該股新聞（抓完即用、不落地存檔）。
 *   2. 毫秒讀取 `line_bot_index.json` 內部獨家證據（官方 ETF 換股納入/刪除、四大主動 ETF 調倉、
 *      三大法人買賣超、TDCC 大戶增減、系統 9 最新月營收 YoY、1M/3M 漲跌與位階、技術關鍵 K 棒）。
 *   3. 若 Vercel 已設定 `GEMINI_API_KEY`，呼叫 Gemini Interactions API 快速濃縮 4 點白話歸因；
 *      若未設定或尖峰逾時，自動無縫降級呈現「內部籌碼鐵證 ＋ 近 30 日重點新聞」雙欄卡，永不失敗！
 */

const WHY_KEYWORDS_RE =
  /(最近|近期|今天|今日|這陣子)?(到底)?(為什麼|為何|在漲什麼|在漲甚麼|漲什麼|漲甚麼|在跌什麼|在跌甚麼|跌什麼|跌甚麼|漲跌原因|上漲原因|下跌原因|為什麼漲|為什麼跌|為何大漲|為何大跌|漲跌歸因)/i;

function decodeXml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/**
 * 解析使用者是否正在詢問「某檔台股在漲什麼／跌什麼」
 * 回傳 { code, name, stock, direction } 或 null
 */
function parseWhyMoverIntent(q, idx) {
  const raw = String(q || "").trim();
  if (!raw || !WHY_KEYWORDS_RE.test(raw)) return null;

  const isDown = /(跌|重挫|破底|殺|利空)/.test(raw) && !/漲跌原因|漲跌歸因/.test(raw);
  const isUp = /(漲|飆|創高|噴|利多)/.test(raw) && !/漲跌原因|漲跌歸因/.test(raw);
  const direction = isDown ? "down" : isUp ? "up" : "both";

  const token = raw
    .replace(WHY_KEYWORDS_RE, " ")
    .replace(/(最近|近期|今天|今日|一個月|這週|本週|請問|幫我查|想知道|股票|個股|\?|？)/g, " ")
    .trim()
    .split(/\s+/)[0];

  if (!token) return null;
  const stocks = (idx && idx.stocks) || {};
  const nameMap = (idx && idx.name_to_code) || {};

  // 1. 直接匹配股票代號
  const cleanCode = token.toUpperCase();
  if (stocks[cleanCode]) {
    return { code: cleanCode, name: stocks[cleanCode].n || cleanCode, stock: stocks[cleanCode], direction };
  }
  const codeMatch = token.match(/^([0-9]{4,6}[A-Z]?)$/i);
  if (codeMatch && stocks[codeMatch[1].toUpperCase()]) {
    const c = codeMatch[1].toUpperCase();
    return { code: c, name: stocks[c].n || c, stock: stocks[c], direction };
  }

  // 2. 直接或模糊匹配中文股名（例如「中華資安」、「文曄」）
  if (nameMap[token] && stocks[nameMap[token]]) {
    const c = nameMap[token];
    return { code: c, name: stocks[c].n || token, stock: stocks[c], direction };
  }
  for (const [nm, c] of Object.entries(nameMap)) {
    if ((nm.includes(token) || token.includes(nm)) && nm.length >= 2 && stocks[c]) {
      return { code: c, name: stocks[c].n || nm, stock: stocks[c], direction };
    }
  }
  for (const [c, st] of Object.entries(stocks)) {
    const nm = st.n || "";
    if (nm && (nm === token || (token.length >= 2 && nm.includes(token)))) {
      return { code: c, name: nm, stock: st, direction };
    }
  }
  return null;
}

/**
 * 即時抓取近 30 天 Google News 台灣財經 RSS（不存檔、極速 0.8s）
 */
async function fetchRecentStockNews(code, name) {
  const queries = [
    `${code} ${name} when:30d`,
    `"${name}" (股價 OR 營收 OR 法說 OR ETF OR 訂單) when:30d`,
  ];

  const fetchRss = async (qStr) => {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(qStr)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3200);
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!resp.ok) return [];
      const xml = await resp.text();
      const items = [];
      const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const block of itemMatches.slice(0, 8)) {
        const tM = block.match(/<title>([\s\S]*?)<\/title>/);
        const dM = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
        let title = tM ? decodeXml(tM[1]) : "";
        if (!title) continue;
        // 分離尾端 " - 媒體名稱"
        let source = "";
        const dashIdx = title.lastIndexOf(" - ");
        if (dashIdx > 6) {
          source = title.slice(dashIdx + 3).trim();
          title = title.slice(0, dashIdx).trim();
        }
        let dateShort = "";
        if (dM) {
          const dt = new Date(decodeXml(dM[1]));
          if (!isNaN(dt.getTime())) {
            const tw = new Date(dt.getTime() + 8 * 3600 * 1000);
            dateShort = tw.toISOString().slice(5, 10).replace("-", "/");
          }
        }
        items.push({ title, source, date: dateShort, ts: dM ? new Date(decodeXml(dM[1])).getTime() || 0 : 0 });
      }
      return items;
    } catch (_) {
      clearTimeout(t);
      return [];
    }
  };

  const [r1, r2] = await Promise.all(queries.map(fetchRss));
  const merged = [...r1, ...r2].filter((x) => x.title.includes(name) || x.title.includes(code));
  merged.sort((a, b) => b.ts - a.ts);

  const seen = new Set();
  const deduped = [];
  for (const it of merged) {
    const key = it.title.slice(0, 16);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(it);
    if (deduped.length >= 8) break;
  }
  return deduped;
}

/**
 * 彙整我們系統內部獨家的籌碼／ETF換股／大戶／營收／技術證據
 */
function collectInternalEvidence(code, s, idx) {
  const bullets = [];
  const hr = s.hr || {};

  // 1. 價位與區間位階
  let rangeTxt = `最新收盤 ${s.p} 元 (單日 ${s.c >= 0 ? "+" : ""}${s.c}%)`;
  if (hr.l1 > 0 && hr.h1 > 0) {
    const gainFrom1mLow = (((s.p - hr.l1) / hr.l1) * 100).toFixed(1);
    rangeTxt += `｜近1月區間 ${hr.l1}~${hr.h1} (距1M低點 +${gainFrom1mLow}%)`;
  }
  if (hr.dd3 !== undefined) {
    rangeTxt += `｜距3M高點 ${hr.dd3}%`;
  }
  bullets.push(`📊 位階：${rangeTxt}`);

  // 2. 官方已公告 ETF 換股（最關鍵催化！僅限仍在有效調倉期內）
  const twToday = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const erList = (s.er || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
  if (erList.length > 0) {
    const tags = erList.map(
      (r) => `${r.etf} 正式公告【${r.act === "del" ? "刪除剔除" : "新納入買進"}】(${r.start}~${r.end})`
    );
    bullets.push(`📢 官方 ETF 換股：${tags.join("；")}`);
  }

  // 3. 四大主動式 ETF 動作
  const activeMoves = [];
  for (const f of idx.active_etf_moves || []) {
    for (const a of f.added || []) {
      if (String(a.c || a.code) === code) activeMoves.push(`${f.code} 新進/加碼`);
    }
    for (const d of f.trimmed || f.deleted || []) {
      if (String(d.c || d.code) === code) activeMoves.push(`${f.code} 減碼/調節`);
    }
  }
  if (activeMoves.length > 0) {
    bullets.push(`🎯 主動式 ETF 動作：${activeMoves.join("、")}`);
  } else if (s.etf) {
    bullets.push(`🎯 主動式 ETF 鎖碼：共 ${s.etf} 檔核心持有`);
  }

  // 4. 三大法人與融資
  if (s.fl !== undefined || s.tl !== undefined) {
    const fmt = (v) => `${v > 0 ? "+" : ""}${Number(v || 0).toLocaleString()}張`;
    bullets.push(
      `🏦 法人籌碼：外資 ${fmt(s.fl)}｜投信 ${fmt(s.tl)}${s.ct ? ` (${s.ct})` : ""}${
        s.md !== undefined ? `｜融資 ${fmt(s.md)}` : ""
      }`
    );
  }

  // 5. TDCC 集保大戶
  if (s.w && s.w.w4 !== undefined) {
    const d4 = s.w.d4 >= 0 ? `+${s.w.d4}%` : `${s.w.d4}%`;
    const dh = s.w.dh >= 0 ? `+${s.w.dh}人` : `${s.w.dh}人`;
    bullets.push(`🐋 集保大戶(${s.w.d || ""})：400張大戶 ${s.w.w4}% (週變動 ${d4})｜股東人數 ${dh} (${s.w.v || ""})`);
  }

  // 6. 基本面營收與估值
  const fundParts = [];
  if (s.yoy !== undefined && s.yoy !== null) fundParts.push(`月營收年增 YoY ${s.yoy >= 0 ? "+" : ""}${s.yoy}%`);
  if (s.pe > 0) fundParts.push(`PE ${s.pe} 倍`);
  if (s.yd > 0) fundParts.push(`殖利率 ${s.yd}%`);
  if (fundParts.length > 0) {
    bullets.push(`💰 基本面：${fundParts.join("｜")}`);
  }

  // 7. 技術結構與量能
  if (s.ta) {
    const taTxt = [s.ta.tr, s.ta.kc, s.ta.kp].filter(Boolean).join("｜");
    if (taTxt) bullets.push(`📐 技術結構：${taTxt}`);
  }

  return bullets;
}

/**
 * 呼叫 Gemini Interactions API 進行 2~3 秒極速歸因（若無金鑰或逾時則回傳 null 走純數據降級卡）
 */
async function summarizeWhyWithGemini(code, name, industry, direction, evidenceLines, newsItems) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;

  const dirWord = direction === "down" ? "下跌／修正" : direction === "up" ? "上漲／強勢" : "近期股價波動";
  const newsText = newsItems.length
    ? newsItems.map((n, i) => `${i + 1}. [${n.date || "近期"} ${n.source}] ${n.title}`).join("\n")
    : "（近 30 天無顯著單一個股新聞頭條，請重點從籌碼、ETF換股、族群輪動與營收面歸納）";

  const sysPrompt =
    "你是外資台股首席個股歸因分析師。請根據提供的【內部真實籌碼/換股/營收數據】與【近30天新聞標題】，" +
    "用繁體中文精準回答使用者「這檔股票近期為何上漲或下跌」。" +
    "嚴禁捏造未提供的數字！請控制在 220 字以內，固定分成 4 行短重點（不要用 Markdown # 標題或 ** 星號）：\n" +
    "🎯 一句話主因：...\n" +
    "📰 消息題材面：...\n" +
    "🏦 籌碼與換股：...\n" +
    "📊 基本面與後續觀察：...";

  const userPrompt =
    `查詢標的：${code} ${name}（產業：${industry || "台股"}｜詢問焦點：${dirWord}原因）\n\n` +
    `=== 魔球內部量化籌碼與基本面鐵證 ===\n${evidenceLines.join("\n")}\n\n` +
    `=== 近 30 天即時財經新聞標題 ===\n${newsText}`;

  const models = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite"];
  for (const model of models) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const resp = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          input: userPrompt,
          system_instruction: sysPrompt,
          store: false,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!resp.ok) continue;
      const data = await resp.json();
      let text = data.output_text || "";
      if (!text) {
        const parts = [];
        for (const st of data.steps || []) {
          if (st.type === "model_output") {
            for (const c of st.content || []) {
              if (c.type === "text" && c.text) parts.push(c.text);
            }
          }
        }
        for (const out of data.outputs || []) {
          if (out.type === "text" && out.text) parts.push(out.text);
        }
        text = parts.join("\n").trim();
      }
      if (text) {
        return text.replace(/\*\*/g, "").trim();
      }
    } catch (_) {
      clearTimeout(t);
    }
  }
  return null;
}

/**
 * 建立「🕵️ 個股漲跌歸因偵探」Flex Message
 */
async function buildWhyMoverFlex(intent, idx, quickReply) {
  const { code, name, stock: s, direction } = intent;
  const evidenceLines = collectInternalEvidence(code, s, idx);
  const newsItems = await fetchRecentStockNews(code, name);
  const aiSummary = await summarizeWhyWithGemini(code, name, s.ind, direction, evidenceLines, newsItems);

  const isUp = (s.c || 0) >= 0;
  const headerBg = direction === "down" ? "#064E3B" : "#1E1B4B";
  const bodyContents = [];

  if (aiSummary) {
    bodyContents.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#EEF2FF",
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: [
        { type: "text", text: "🧠 AI 籌碼 × 新聞交叉歸因結論", size: "xs", weight: "bold", color: "#3730A3" },
        { type: "text", text: aiSummary, size: "xs", color: "#1E293B", wrap: true, margin: "xs", lineSpacing: "4px" },
      ],
    });
  }

  // 內部籌碼與換股證據
  bodyContents.push({
    type: "box",
    layout: "vertical",
    margin: aiSummary ? "md" : "none",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    paddingAll: "9px",
    contents: [
      { type: "text", text: "🏦 內部籌碼・ETF換股・營收證據", size: "xs", weight: "bold", color: "#0F172A" },
      {
        type: "text",
        text: evidenceLines.slice(0, 6).join("\n"),
        size: "xxs",
        color: "#334155",
        wrap: true,
        margin: "xs",
        lineSpacing: "3px",
      },
    ],
  });

  // 近期新聞頭條
  const newsLines = newsItems.length
    ? newsItems.slice(0, 5).map((n) => `• ${n.date ? `[${n.date}] ` : ""}${n.title}`).join("\n")
    : "• 近 30 天無顯著單一新聞，股價主要由上述籌碼／族群輪動驅動";

  bodyContents.push({
    type: "box",
    layout: "vertical",
    margin: "sm",
    backgroundColor: "#FFFBEB",
    cornerRadius: "8px",
    paddingAll: "9px",
    contents: [
      { type: "text", text: "📰 近 30 天即時財經新聞催化", size: "xs", weight: "bold", color: "#92400E" },
      { type: "text", text: newsLines, size: "xxs", color: "#451A03", wrap: true, margin: "xs", lineSpacing: "3px" },
    ],
  });

  return {
    type: "flex",
    altText: `🕵️ ${code} ${name} 近期漲跌歸因診斷`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: headerBg,
        paddingAll: "13px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `🕵️ ${name} (${code})`, color: "#F8FAFC", weight: "bold", size: "md", flex: 4 },
              {
                type: "text",
                text: `${s.p} (${isUp ? "+" : ""}${s.c}%)`,
                color: isUp ? "#FCA5A5" : "#6EE7B7",
                weight: "bold",
                size: "sm",
                align: "end",
                flex: 3,
              },
            ],
          },
          {
            type: "text",
            text: `${s.ind || "台股"} ｜ 即時新聞 × ETF換股 × 大戶籌碼歸因`,
            color: "#CBD5E1",
            size: "xxs",
            margin: "xs",
          },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: bodyContents },
      footer: {
        type: "box",
        layout: "horizontal",
        spacing: "sm",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#2563EB",
            height: "sm",
            flex: 1,
            action: { type: "message", label: "📊 完整診股卡", text: code },
          },
          {
            type: "button",
            style: "secondary",
            height: "sm",
            flex: 1,
            action: { type: "message", label: "🏦 持有 ETF", text: `${code} ETF` },
          },
        ],
      },
    },
  };
}

async function analyzeStockWhyMoverData(code, s, idx, direction = "auto") {
  const evidenceLines = collectInternalEvidence(code, s, idx);
  const newsItems = await fetchRecentStockNews(code, s.n);
  const dir = direction === "auto" ? ((s.c || 0) < -1 ? "down" : "up") : direction;
  const aiSummary = await summarizeWhyWithGemini(code, s.n, s.ind, dir, evidenceLines, newsItems);
  return {
    ok: true,
    code,
    name: s.n,
    ai_summary: aiSummary || "",
    evidence: evidenceLines,
    news: newsItems.slice(0, 6),
  };
}

module.exports = { parseWhyMoverIntent, buildWhyMoverFlex, fetchRecentStockNews, analyzeStockWhyMoverData };
