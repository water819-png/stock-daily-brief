/**
 * guru-alchemist.js — 🎙️ 總裁私人專屬「文章／YouTube 論壇 AI 煉金爐 ＋ 魔球籌碼驗屍官 ＋ 名家勝率追蹤庫」
 * ---------------------------------------------------------------------------------------------------------
 * 100% 僅供總裁私人戰情室 (/boss) 與總裁專線 LINE 使用（與對外客戶端完全物理隔離）：
 *   1. 支援直接丟入【財經新聞／2027 展望文章網址】或【YouTube 論壇／大師演講影片網址】（亦支援直接貼文字稿）。
 *   2. YouTube 影片直接透過 Gemini v1beta Interactions 原生 Video URI 解析（免抓字幕、不被機房 IP 擋），
 *      自動濃縮：講者／機構、2027 總經與產業 3 大核心預判、以及明示或暗示點名的台股／美股標的。
 *   3. ⚡ 魔球 HQ 籌碼驗屍官：自動調取我們資料庫的「現價位階、PE/營收YoY、集保千張/400張大戶週增減、
 *      外資投信買賣、四大主動式 ETF 持倉、官方換股」逐檔打臉或認證（真金共識 vs 低檔吃貨 vs 大戶倒貨防接刀）。
 *   4. 📚 自動建檔至 Firebase Firestore `guru_tracks` 集合，記錄點名當下基準價，動態計算各專家後續實戰勝率與報酬率！
 */

const crypto = require("crypto");
const { isFirebaseConfigured, fsPatch, fsList, fsDelete } = require("./member-auth");

const GURU_COL = "guru_tracks";

function getTwTodayIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function getTwNowStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
}

function extractFirstUrl(text) {
  const m = String(text || "").match(/https?:\/\/[^\s<>"'）】]+/i);
  return m ? m[0].replace(/[.,;!?，。；！？]+$/, "") : "";
}

function parseYoutubeId(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (!u) return "";
  const patterns = [
    /(?:youtube\.com\/watch\?[^\s]*?[?&]v=)([A-Za-z0-9_-]{11})/i,
    /(?:youtu\.be\/)([A-Za-z0-9_-]{11})/i,
    /(?:youtube\.com\/(?:live|shorts|embed)\/)([A-Za-z0-9_-]{11})/i,
  ];
  for (const re of patterns) {
    const m = u.match(re);
    if (m && m[1]) return m[1];
  }
  return "";
}

async function fetchYoutubeMeta(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const out = { title: "", author: "", description: "", canonicalUrl: watchUrl };

  // 1. 極速 oEmbed 取頻道與標題
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2200);
    const r = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0" } }
    );
    clearTimeout(t);
    if (r.ok) {
      const d = await r.json();
      out.title = String(d.title || "").trim();
      out.author = String(d.author_name || "").trim();
    }
  } catch (_) {}

  // 2. 順手取 Watch Page 內嵌之 shortDescription 供備援與補充時間軸文字
  try {
    const ctrl2 = new AbortController();
    const t2 = setTimeout(() => ctrl2.abort(), 3000);
    const r2 = await fetch(watchUrl, {
      signal: ctrl2.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7",
      },
    });
    clearTimeout(t2);
    if (r2.ok) {
      const html = await r2.text();
      const mDesc = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
      if (mDesc && mDesc[1]) {
        try {
          out.description = JSON.parse(`"${mDesc[1]}"`).slice(0, 3500);
        } catch (_) {
          out.description = mDesc[1].replace(/\\n/g, "\n").slice(0, 3500);
        }
      }
      if (!out.title) {
        const mTit = html.match(/<title>([^<]+)<\/title>/i);
        if (mTit) out.title = mTit[1].replace(/\s*-\s*YouTube$/i, "").trim();
      }
    }
  } catch (_) {}

  return out;
}

function cleanHtmlToText(html) {
  let s = String(html || "");
  const titleMatch =
    s.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    s.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    s.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
    s.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const siteMatch = s.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i);

  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(?:nav|footer|header|aside|svg|form)[\s\S]*?<\/(?:nav|footer|header|aside|svg|form)>/gi, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    title: titleMatch ? titleMatch[1].trim() : "",
    siteName: siteMatch ? siteMatch[1].trim() : "",
    description: descMatch ? descMatch[1].trim() : "",
    bodyText: s.slice(0, 13000),
  };
}

async function fetchWebArticleText(url) {
  let extracted = { title: "", siteName: "", description: "", bodyText: "" };
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5500);
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      },
    });
    clearTimeout(t);
    if (resp.ok) {
      const buf = Buffer.from(await resp.arrayBuffer());
      let html = buf.toString("utf-8");
      if (/charset=["']?(?:big5|cp950)/i.test(html.slice(0, 1500))) {
        try {
          html = new TextDecoder("big5").decode(buf);
        } catch (_) {}
      }
      extracted = cleanHtmlToText(html);
    }
  } catch (_) {}

  // 若遇到純前端渲染 SPA 活動頁（如 TVBS 2027 活動專頁內文過短），自動透過 Jina Reader 補抓渲染後文字
  if ((extracted.bodyText || "").length < 350) {
    try {
      const ctrl2 = new AbortController();
      const t2 = setTimeout(() => ctrl2.abort(), 5500);
      const r2 = await fetch(`https://r.jina.ai/${url}`, {
        signal: ctrl2.signal,
        headers: { Accept: "text/plain" },
      });
      clearTimeout(t2);
      if (r2.ok) {
        const jTxt = (await r2.text()).trim();
        if (jTxt.length > (extracted.bodyText || "").length) {
          extracted.bodyText = jTxt.slice(0, 13000);
        }
      }
    } catch (_) {}
  }

  return extracted;
}

function extractInteractionText(data) {
  if (!data) return "";
  if (data.output_text) return String(data.output_text).trim();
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
  return parts.join("\n").trim();
}

function parseJsonObject(raw) {
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch (_) {}
    }
  }
  return null;
}

const ALCHEMIST_SYS_PROMPT = `你是「魔球投研總部」的首席財經論壇與名家觀點萃取分析師。
你的任務是從輸入的【財經文章／論壇報導／YouTube 演講影片】中，精準萃取出講者對 2027 市場的核心預判，以及所有明示或暗示點名的台股與美股標的。

請「只輸出純 JSON」（不要加 \`\`\`json 標記，不要任何前言後語），結構如下：
{
  "speaker": "講者或機構名稱（如：謝金河、谷月涵、富邦投顧陳奕光、國泰世華林啟超；若多位講者可列主要1~2位，未知填媒體名）",
  "outlet": "媒體或 YouTube 頻道名稱（15字內）",
  "title": "26字內精準主題標題",
  "horizon": "2027 年度展望 / Q1 波段 / 產業論壇",
  "key_theses": [
    "總經與大盤核心預判（45字內）",
    "最看好的 2027 核心產業賽道與催化邏輯（45字內）",
    "講者提醒的風險、轉折時點或避開領域（45字內）"
  ],
  "hot_themes": ["產業熱詞1", "產業熱詞2", "產業熱詞3"],
  "picks": [
    {
      "market": "TW 或 US",
      "code": "台股填4碼代號如 2330（若只知中文股名可留空字串），美股填英文代號如 NVDA",
      "name": "股票名稱（如 台積電、奇鋐、輝達）",
      "stance": "bull 或 bear（講者看好填 bull，看空或示警填 bear）",
      "reason": "24字內濃縮講者點名該股的具體理由"
    }
  ]
}
注意：
1. picks 最多列 10 檔最具代表性的個股；若影片或文章只談產業賽道未直接點名個股，請依其點名的台灣核心細分產業填入最具代表性的 2~4 檔龍頭股並在 reason 標註「(產業代表股)」。
2. 嚴禁編造影片或文章完全沒提到的無關產業。`;

async function callGeminiAlchemist({ apiKey, inputPayload, timeoutMs = 23000, models }) {
  const tryModels = models || ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.5-flash-lite"];
  let lastErr = "";
  for (const model of tryModels) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          input: inputPayload,
          system_instruction: ALCHEMIST_SYS_PROMPT,
          store: false,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        lastErr = `${model} HTTP ${resp.status}`;
        continue;
      }
      const data = await resp.json();
      const txt = extractInteractionText(data);
      const parsed = parseJsonObject(txt);
      if (parsed && (parsed.title || (parsed.key_theses || []).length)) {
        parsed._model = model;
        return { ok: true, data: parsed };
      }
      lastErr = `${model} JSON 解析失敗`;
    } catch (e) {
      clearTimeout(timer);
      lastErr = `${model}: ${e.message}`;
    }
  }
  return { ok: false, error: lastErr || "Gemini 解析逾時" };
}

/**
 * 將 AI 萃取出的個股清單與魔球台股 2,168 檔 / 美股 80 檔資料庫對齊，並執行「⚡ 魔球籌碼驗屍官」交叉審計！
 */
function auditPicksWithMagicBall(rawPicks, idx, usIdx) {
  const twStocks = (idx && idx.stocks) || {};
  const nameToCode = (idx && idx.name_to_code) || {};
  const usStocks = (usIdx && usIdx.stocks) || {};
  const twToday = getTwTodayIso();

  // 主動式 ETF 最新加減碼快查表
  const activeMoveMap = {};
  for (const f of (idx && idx.active_etf_moves) || []) {
    for (const a of f.added || []) {
      const c = String(a.c || a.code || "");
      if (c) (activeMoveMap[c] = activeMoveMap[c] || []).push(`${f.code}加碼`);
    }
    for (const d of f.trimmed || f.deleted || []) {
      const c = String(d.c || d.code || "");
      if (c) (activeMoveMap[c] = activeMoveMap[c] || []).push(`${f.code}減碼`);
    }
  }

  const audited = [];
  const seenKey = new Set();

  for (const p of rawPicks || []) {
    let market = String(p.market || "TW").toUpperCase() === "US" ? "US" : "TW";
    let code = String(p.code || "").trim().toUpperCase();
    let name = String(p.name || "").trim();
    const stance = String(p.stance || "bull").toLowerCase() === "bear" ? "bear" : "bull";
    const reason = String(p.reason || "論壇重點提及").trim().slice(0, 40);

    // 自動校正台股代號與股名
    if (market === "TW") {
      if (!twStocks[code] && name) {
        if (nameToCode[name]) code = nameToCode[name];
        else {
          const hit = Object.keys(nameToCode).find((n) => n.length >= 2 && (n === name || name.includes(n) || n.includes(name)));
          if (hit) code = nameToCode[hit];
        }
      }
      if (!twStocks[code] && /^[A-Z]{1,5}$/.test(code) && usStocks[code]) {
        market = "US";
      }
    }

    if (market === "TW" && twStocks[code]) {
      if (seenKey.has(`TW:${code}`)) continue;
      seenKey.add(`TW:${code}`);
      const s = twStocks[code];
      name = s.n || name || code;
      const w = s.w || {};
      const d10 = typeof w.d10 === "number" ? w.d10 : null;
      const d4 = typeof w.d4 === "number" ? w.d4 : null;
      const whaleDelta = d10 !== null ? d10 : d4;
      const fl = Number(s.fl || 0);
      const tl = Number(s.tl || 0);
      const md = Number(s.md || 0);
      const dd3 = s.hr && typeof s.hr.dd3 === "number" ? s.hr.dd3 : 0;
      const activeReb = (s.er || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
      const actMoves = activeMoveMap[code] || [];

      // ⚡ 籌碼驗屍官判定邏輯
      const whaleBuying = whaleDelta !== null && whaleDelta >= 0.15;
      const whaleDumping = whaleDelta !== null && whaleDelta <= -0.45;
      const instBuying = tl > 50 || fl + tl > 300;
      const instDumping = fl + tl < -500 && tl <= 0;
      const retailCatchingKnife = md > 300 && fl + tl < -300;
      const hasEtfTailwind = (s.etf || 0) >= 2 || actMoves.some((m) => m.includes("加碼")) || activeReb.some((r) => r.act === "add");

      let verdict = "⚖️ 籌碼中性觀察";
      let verdictCode = "neutral";
      if (stance === "bull") {
        if (whaleDumping || retailCatchingKnife || (instDumping && !whaleBuying)) {
          verdict = "🚨 籌碼打臉・大戶倒貨防接刀";
          verdictCode = "warning";
        } else if ((whaleBuying || instBuying || hasEtfTailwind) && dd3 <= -12) {
          verdict = "💎 低檔吃貨・言行合一可埋伏";
          verdictCode = "gem";
        } else if (whaleBuying || (instBuying && hasEtfTailwind) || (tl > 100 && (whaleDelta || 0) >= 0)) {
          verdict = "✅ 籌碼認證・主力真金共識";
          verdictCode = "verified";
        }
      } else {
        if (whaleDumping || instDumping) {
          verdict = "✅ 避雷印證・大戶確實撤退中";
          verdictCode = "verified";
        } else if (whaleBuying || instBuying) {
          verdict = "🤔 逆風吃貨・專家看空但大戶買";
          verdictCode = "neutral";
        }
      }

      const chipEvidence = [];
      if (d10 !== null) chipEvidence.push(`千張大戶 ${d10 >= 0 ? "+" : ""}${d10}%`);
      else if (d4 !== null) chipEvidence.push(`400張大戶 ${d4 >= 0 ? "+" : ""}${d4}%`);
      chipEvidence.push(`外資 ${fl >= 0 ? "+" : ""}${fl.toLocaleString()}張 / 投信 ${tl >= 0 ? "+" : ""}${tl.toLocaleString()}張`);
      if (s.etf) chipEvidence.push(`主動ETF ${s.etf}檔持有`);
      if (actMoves.length) chipEvidence.push(actMoves.join("、"));
      if (activeReb.length) {
        chipEvidence.push(activeReb.map((r) => `${r.etf}${r.act === "del" ? "刪除" : "納入"}`).join("、"));
      }

      audited.push({
        market: "TW",
        code,
        name,
        industry: s.ind || "",
        stance,
        reason,
        entry_price: Number(s.p || 0),
        chg_pct: Number(s.c || 0),
        pe: s.pe || null,
        yoy: s.yoy ?? null,
        dd3_pct: dd3,
        buy_zone: s.bs || s.vz || "",
        whale_d10: d10,
        whale_d4: d4,
        foreign_lots: fl,
        trust_lots: tl,
        margin_diff: md,
        active_etf_count: s.etf || 0,
        verdict,
        verdict_code: verdictCode,
        chip_summary: chipEvidence.join(" ｜ "),
      });
    } else if (market === "US" || /^[A-Z]{1,5}$/.test(code)) {
      const sym = code || name.toUpperCase();
      if (!sym || seenKey.has(`US:${sym}`)) continue;
      seenKey.add(`US:${sym}`);
      const u = usStocks[sym] || {};
      const price = Number(u.p || 0);
      const vt = String(u.vt || "");
      let verdict = "🇺🇸 美股觀察標的";
      let verdictCode = "neutral";
      if (u.gp || vt === "cheap") {
        verdict = "💎 美股黃金擊球便宜區";
        verdictCode = "gem";
      } else if (vt === "expensive" || vt === "bubble") {
        verdict = "⚠️ 美股估值偏高勿追高";
        verdictCode = "warning";
      } else if (price > 0) {
        verdict = "✅ 美股核心追蹤池";
        verdictCode = "verified";
      }
      audited.push({
        market: "US",
        code: sym,
        name: u.n || name || sym,
        industry: u.sec || "美股",
        stance,
        reason,
        entry_price: price,
        chg_pct: Number(u.c || 0),
        pe: u.fpe || null,
        yoy: null,
        dd3_pct: u.dd3 || 0,
        buy_zone: u.bz || "",
        verdict,
        verdict_code: verdictCode,
        chip_summary: price > 0 ? `現價 $${price} (${u.c >= 0 ? "+" : ""}${u.c || 0}%) ｜ Forward PE ${u.fpe || "--"}x` : "非80檔核心池（僅記錄觀點）",
      });
    }
  }

  return audited;
}

/**
 * 主入口：輸入網址 (YouTube / 新聞論壇文章) 或純文字稿 ➔ AI 濃縮 ＋ 魔球籌碼驗屍官 ＋ 自動建檔追蹤勝率
 */
async function extractAndVerifySource({ url = "", rawText = "", idx, usIdx, saveTrack = true }) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return { ok: false, error: "Vercel 環境變數尚未設定 GEMINI_API_KEY" };
  }

  const targetUrl = extractFirstUrl(url) || extractFirstUrl(rawText) || String(url || "").trim();
  const ytId = parseYoutubeId(targetUrl);
  const sourceType = ytId ? "youtube" : targetUrl ? "article" : "text";

  let aiRes = { ok: false, error: "" };
  let fallbackTitle = "";
  let fallbackOutlet = "";

  if (sourceType === "youtube") {
    const ytMeta = await fetchYoutubeMeta(ytId);
    fallbackTitle = ytMeta.title;
    fallbackOutlet = ytMeta.author || "YouTube 財經頻道";

    const ytPrompt =
      `請直接觀看並聆聽這部 YouTube 財經演講／論壇影片，萃取出講者的 2027 核心觀點與點名的台美股標的。\n` +
      `影片標題參考：${ytMeta.title || "未知"}\n` +
      `頻道名稱參考：${ytMeta.author || "YouTube"}\n` +
      (ytMeta.description ? `影片資訊欄補充：\n${ytMeta.description.slice(0, 1500)}\n` : "") +
      (rawText && rawText !== targetUrl ? `總裁補充備註：${rawText}\n` : "");

    // 1. 優先使用 Gemini v1beta Interactions 原生直讀 YouTube Video URI！
    aiRes = await callGeminiAlchemist({
      apiKey,
      inputPayload: [
        { type: "text", text: ytPrompt },
        { type: "video", uri: ytMeta.canonicalUrl },
      ],
      timeoutMs: 24000,
      models: ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.5-flash-lite"],
    });

    // 2. 若該影片為未結束直播或年齡限制導致 Video URI 被拒，自動降級用標題＋資訊欄時間軸解析，永不崩潰
    if (!aiRes.ok && (ytMeta.title || ytMeta.description)) {
      aiRes = await callGeminiAlchemist({
        apiKey,
        inputPayload: `以下為 YouTube 財經影片之標題與完整說明欄摘要，請萃取講者核心觀點與提及個股：\n標題：${ytMeta.title}\n頻道：${ytMeta.author}\n說明欄：\n${ytMeta.description}`,
        timeoutMs: 12000,
      });
    }
  } else if (sourceType === "article") {
    const art = await fetchWebArticleText(targetUrl);
    fallbackTitle = art.title;
    fallbackOutlet = art.siteName || (new URL(targetUrl).hostname.replace(/^www\./, ""));
    if (!art.bodyText && !art.title && !rawText) {
      return { ok: false, error: "該網站阻擋外部讀取（建議複製內文貼入文字框直接煉金）" };
    }
    const articlePrompt =
      `來源網址：${targetUrl}\n` +
      `媒體名稱：${fallbackOutlet}\n` +
      `文章標題：${art.title}\n` +
      `摘要描述：${art.description}\n` +
      (rawText && rawText !== targetUrl ? `總裁補充文字：\n${rawText.slice(0, 4000)}\n` : "") +
      `文章正文：\n${art.bodyText}`;

    aiRes = await callGeminiAlchemist({
      apiKey,
      inputPayload: articlePrompt,
      timeoutMs: 16000,
      models: ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen"],
    });
  } else {
    if (!rawText || rawText.trim().length < 15) {
      return { ok: false, error: "請貼上文章網址、YouTube 影片網址，或至少 15 字以上的論壇重點文字" };
    }
    aiRes = await callGeminiAlchemist({
      apiKey,
      inputPayload: `以下為總裁貼入的財經論壇／名家觀點筆記，請萃取核心觀點與提及個股：\n${rawText.slice(0, 12000)}`,
      timeoutMs: 15000,
    });
  }

  if (!aiRes.ok || !aiRes.data) {
    return { ok: false, error: `AI 萃取失敗（${aiRes.error || "請確認網址為公開頁面或公開 YouTube 影片"}）` };
  }

  const d = aiRes.data;
  const auditedPicks = auditPicksWithMagicBall(d.picks || [], idx, usIdx);
  const trackDate = (idx && idx.trade_date) || getTwTodayIso();
  const idSeed = targetUrl || `${d.speaker || ""}_${d.title || ""}_${trackDate}`;
  const trackId = "gt_" + crypto.createHash("sha1").update(idSeed).digest("hex").slice(0, 14);

  const result = {
    ok: true,
    track_id: trackId,
    source_type: sourceType,
    url: targetUrl,
    recorded_date: trackDate,
    recorded_at: getTwNowStr(),
    speaker: String(d.speaker || fallbackOutlet || "財經名家").trim(),
    outlet: String(d.outlet || fallbackOutlet || "財經論壇").trim(),
    title: String(d.title || fallbackTitle || "2027 市場與產業觀點摘要").trim(),
    horizon: String(d.horizon || "2027 展望").trim(),
    key_theses: (d.key_theses || []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 4),
    hot_themes: (d.hot_themes || []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6),
    picks: auditedPicks,
    model: d._model || "",
    saved_to_firebase: false,
  };

  if (saveTrack && isFirebaseConfigured()) {
    try {
      const compactPicks = auditedPicks.map((p) => ({
        market: p.market,
        code: p.code,
        name: p.name,
        stance: p.stance,
        reason: p.reason,
        entry_price: p.entry_price,
        verdict: p.verdict,
        verdict_code: p.verdict_code,
      }));
      await fsPatch(GURU_COL, trackId, {
        track_id: trackId,
        source_type: result.source_type,
        url: result.url,
        recorded_date: result.recorded_date,
        recorded_at: result.recorded_at,
        speaker: result.speaker,
        outlet: result.outlet,
        title: result.title,
        horizon: result.horizon,
        theses_json: JSON.stringify(result.key_theses),
        themes_json: JSON.stringify(result.hot_themes),
        picks_json: JSON.stringify(compactPicks),
      });
      result.saved_to_firebase = true;
    } catch (e) {
      console.warn("saveGuruTrack warning:", e.message);
    }
  }

  return result;
}

/**
 * 讀取所有已歸檔的名家觀點，並用今日最新收盤價即時計算「累計報酬率％」與「神準 vs 冥燈勝率榜」
 */
async function listGuruTracksWithLivePerf(idx, usIdx, limit = 40) {
  if (!isFirebaseConfigured()) {
    return { ok: true, firebase_ready: false, tracks: [], leaderboard: [] };
  }
  const twStocks = (idx && idx.stocks) || {};
  const usStocks = (usIdx && usIdx.stocks) || {};

  let docs = [];
  try {
    docs = await fsList(GURU_COL, 80);
  } catch (e) {
    return { ok: false, error: e.message, tracks: [], leaderboard: [] };
  }

  docs.sort((a, b) => String(b.recorded_at || "").localeCompare(String(a.recorded_at || "")));

  const speakerStats = {};
  const tracks = docs.slice(0, limit).map((doc) => {
    let theses = [];
    let themes = [];
    let rawPicks = [];
    try { theses = JSON.parse(doc.theses_json || "[]"); } catch (_) {}
    try { themes = JSON.parse(doc.themes_json || "[]"); } catch (_) {}
    try { rawPicks = JSON.parse(doc.picks_json || "[]"); } catch (_) {}

    let winCnt = 0;
    let validCnt = 0;
    let sumAlpha = 0;

    const enrichedPicks = rawPicks.map((p) => {
      const curObj = p.market === "US" ? usStocks[p.code] : twStocks[p.code];
      const curPrice = Number((curObj && curObj.p) || 0);
      const entryPrice = Number(p.entry_price || 0);
      let retPct = null;
      let isWin = null;
      if (entryPrice > 0 && curPrice > 0) {
        const rawRet = ((curPrice - entryPrice) / entryPrice) * 100;
        retPct = Math.round(rawRet * 100) / 100;
        const directionalRet = p.stance === "bear" ? -retPct : retPct;
        if (Math.abs(directionalRet) >= 0.01) {
          validCnt++;
          sumAlpha += directionalRet;
          isWin = directionalRet > 0;
          if (isWin) winCnt++;
        }
      }
      return {
        ...p,
        cur_price: curPrice,
        ret_pct: retPct,
        is_win: isWin,
      };
    });

    const spk = String(doc.speaker || "未知講者").trim();
    if (!speakerStats[spk]) {
      speakerStats[spk] = { speaker: spk, outlet: doc.outlet || "", track_count: 0, pick_count: 0, win_count: 0, sum_ret: 0 };
    }
    speakerStats[spk].track_count++;
    speakerStats[spk].pick_count += validCnt;
    speakerStats[spk].win_count += winCnt;
    speakerStats[spk].sum_ret += sumAlpha;

    return {
      track_id: doc.track_id || doc._id,
      source_type: doc.source_type || "article",
      url: doc.url || "",
      recorded_date: doc.recorded_date || "",
      recorded_at: doc.recorded_at || "",
      speaker: spk,
      outlet: doc.outlet || "",
      title: doc.title || "",
      horizon: doc.horizon || "",
      key_theses: theses,
      hot_themes: themes,
      picks: enrichedPicks,
      valid_picks: validCnt,
      win_picks: winCnt,
      avg_ret_pct: validCnt > 0 ? Math.round((sumAlpha / validCnt) * 100) / 100 : null,
    };
  });

  const leaderboard = Object.values(speakerStats)
    .map((s) => ({
      speaker: s.speaker,
      outlet: s.outlet,
      track_count: s.track_count,
      pick_count: s.pick_count,
      win_rate: s.pick_count > 0 ? Math.round((s.win_count / s.pick_count) * 1000) / 10 : null,
      avg_ret_pct: s.pick_count > 0 ? Math.round((s.sum_ret / s.pick_count) * 100) / 100 : 0,
    }))
    .sort((a, b) => (b.avg_ret_pct || 0) - (a.avg_ret_pct || 0));

  return { ok: true, firebase_ready: true, tracks, leaderboard };
}

async function removeGuruTrack(trackId) {
  if (!trackId || !isFirebaseConfigured()) return { ok: false, error: "缺少 trackId 或 Firebase 未啟用" };
  await fsDelete(GURU_COL, String(trackId).trim());
  return { ok: true };
}

/**
 * 總裁專線 LINE Flex Carousel：第 1 張「AI 濃縮論壇觀點」＋ 第 2 張「魔球籌碼驗屍官逐檔對照」
 */
function buildGuruAlchemyFlex(res, quickReply) {
  if (!res || !res.ok) {
    return {
      type: "text",
      text: `⚠️ 論壇／影片煉金失敗：${(res && res.error) || "未知錯誤"}`,
      ...(quickReply ? { quickReply } : {}),
    };
  }

  const srcBadge = res.source_type === "youtube" ? "🎬 YouTube 演講直讀" : "📰 財經論壇文章萃取";
  const thesesRows = (res.key_theses.length ? res.key_theses : ["已萃取重點產業趨勢"]).map((t, i) => ({
    type: "text",
    text: `${i + 1}. ${t}`,
    size: "xs",
    color: "#1E293B",
    margin: i === 0 ? "xs" : "sm",
    wrap: true,
  }));

  const themeLine = res.hot_themes.length ? `🔥 點名賽道：${res.hot_themes.join("・")}` : "🔥 2027 趨勢追蹤";

  const bubble1 = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#311042",
      paddingAll: "14px",
      contents: [
        { type: "text", text: `${srcBadge}｜${res.outlet || "名家觀點"}`, color: "#F5D0FE", size: "xxs", weight: "bold" },
        { type: "text", text: `🎙️ ${res.speaker}：${res.title}`, color: "#FFFFFF", size: "sm", weight: "bold", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "13px",
      spacing: "xs",
      contents: [
        { type: "text", text: themeLine, size: "xs", weight: "bold", color: "#7C3AED", wrap: true },
        { type: "separator", margin: "sm" },
        ...thesesRows,
        { type: "separator", margin: "md" },
        {
          type: "text",
          text: res.saved_to_firebase
            ? `✅ 已自動存入【名家勝率追蹤庫】（基準日 ${res.recorded_date}，共記錄 ${res.picks.length} 檔標的，輸入「名家勝率」可隨時驗收績效！）`
            : `📌 基準日 ${res.recorded_date}（共辨識 ${res.picks.length} 檔標的，請往右滑看籌碼驗屍結果 👉）`,
          size: "xxs",
          color: "#047857",
          margin: "sm",
          wrap: true,
        },
      ],
    },
  };

  const bubbles = [bubble1];

  if (res.picks && res.picks.length) {
    const pickBoxes = res.picks.slice(0, 7).map((p, idx) => {
      const vColor =
        p.verdict_code === "verified"
          ? "#047857"
          : p.verdict_code === "gem"
          ? "#1D4ED8"
          : p.verdict_code === "warning"
          ? "#DC2626"
          : "#475569";
      const bg =
        p.verdict_code === "warning" ? "#FEF2F2" : p.verdict_code === "verified" ? "#ECFDF5" : "#F8FAFC";
      const priceTxt = p.entry_price > 0 ? `${p.market === "US" ? "$" : ""}${p.entry_price}` : "--";
      return {
        type: "box",
        layout: "vertical",
        margin: idx === 0 ? "none" : "sm",
        paddingAll: "8px",
        backgroundColor: bg,
        cornerRadius: "7px",
        action: { type: "message", label: `${p.code}`, text: String(p.code) },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: `${p.stance === "bear" ? "🔻看空" : "🔺看好"} ${p.name}(${p.code})`,
                size: "xs",
                weight: "bold",
                color: "#0F172A",
                flex: 6,
                wrap: true,
              },
              {
                type: "text",
                text: `基準 ${priceTxt}`,
                size: "xxs",
                weight: "bold",
                color: "#334155",
                align: "end",
                flex: 4,
              },
            ],
          },
          { type: "text", text: `觀點：${p.reason || "重點提及"}`, size: "xxs", color: "#475569", margin: "xs", wrap: true },
          { type: "text", text: p.verdict, size: "xxs", weight: "bold", color: vColor, margin: "xs", wrap: true },
          { type: "text", text: p.chip_summary || "尚無籌碼明細", size: "xxs", color: "#334155", margin: "xs", wrap: true },
        ],
      };
    });

    bubbles.push({
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "⚖️ 魔球 HQ 籌碼驗屍官・言行合一對照", color: "#FBBF24", size: "sm", weight: "bold" },
          { type: "text", text: "點選任一檔直接調閱完整買點／大戶診股卡", color: "#CBD5E1", size: "xxs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: pickBoxes,
      },
    });
  }

  return {
    type: "flex",
    altText: `🎙️ ${res.speaker}｜${res.title}（魔球籌碼驗屍完成）`,
    ...(quickReply ? { quickReply } : {}),
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildGuruLeaderboardFlex(perfRes, quickReply) {
  if (!perfRes || !perfRes.tracks || !perfRes.tracks.length) {
    return {
      type: "text",
      text:
        "📚 目前【2027 名家觀點＆勝率驗證庫】尚無建檔紀錄！\n\n" +
        "💡 您只要直接把任何一篇「財經論壇文章網址」或「YouTube 演講影片網址」貼進本總裁專線（或 /boss 戰情室），系統就會自動在 10 秒內濃縮重點、用大戶籌碼驗真假，並記下當日基準股價開始幫您追蹤誰是神準大師、誰是反指標冥燈！",
      ...(quickReply ? { quickReply } : {}),
    };
  }

  const lbRows = (perfRes.leaderboard || []).slice(0, 6).map((s, i) => {
    const ret = Number(s.avg_ret_pct || 0);
    const badge = ret >= 3 ? "🏆神準" : ret <= -3 ? "🕯️冥燈" : "⚖️觀察";
    const c = ret > 0 ? "#DC2626" : ret < 0 ? "#16A34A" : "#475569";
    const wrTxt = s.win_rate !== null ? `勝率 ${s.win_rate}%` : "剛建檔待開盤";
    return {
      type: "box",
      layout: "horizontal",
      margin: i === 0 ? "xs" : "sm",
      contents: [
        { type: "text", text: `${badge} ${s.speaker} (${s.pick_count || 0}檔)`, size: "xs", weight: "bold", color: "#0F172A", flex: 6, wrap: true },
        { type: "text", text: `${wrTxt}｜均 ${ret >= 0 ? "+" : ""}${ret}%`, size: "xxs", weight: "bold", color: c, align: "end", flex: 4 },
      ],
    };
  });

  const recentRows = perfRes.tracks.slice(0, 4).map((t) => {
    const picksTxt = (t.picks || [])
      .slice(0, 4)
      .map((p) => {
        const rStr = p.ret_pct !== null ? `(${p.ret_pct >= 0 ? "+" : ""}${p.ret_pct}%)` : "(剛建檔)";
        return `${p.name}${rStr}`;
      })
      .join("、") || "純總經觀點";
    return {
      type: "box",
      layout: "vertical",
      margin: "sm",
      paddingAll: "8px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "6px",
      contents: [
        { type: "text", text: `[${t.recorded_date}] 🎙️ ${t.speaker}｜${t.title}`, size: "xs", weight: "bold", color: "#1E293B", wrap: true },
        { type: "text", text: `追蹤標的：${picksTxt}`, size: "xxs", color: "#475569", margin: "xs", wrap: true },
      ],
    };
  });

  return {
    type: "flex",
    altText: "🏆 2027 名家觀點追蹤庫 ＆ 神準 vs 冥燈實測榜",
    ...(quickReply ? { quickReply } : {}),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#311042",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🏆 名家觀點庫・神準 vs 冥燈實測榜", color: "#FDE68A", size: "md", weight: "bold" },
          { type: "text", text: `累計歸檔 ${perfRes.tracks.length} 場論壇／影音 ｜ 依建檔基準價動態驗算`, color: "#E9D5FF", size: "xxs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "📊 講者／機構實戰績效排行", size: "xs", weight: "bold", color: "#7C3AED" },
          ...lbRows,
          { type: "separator", margin: "md" },
          { type: "text", text: "🕒 最近歸檔論壇與影片追蹤", size: "xs", weight: "bold", color: "#0369A1", margin: "md" },
          ...recentRows,
        ],
      },
    },
  };
}

function buildInstOutlookFlex(outlook, quickReply) {
  const themes = (outlook && outlook.top_themes) || [];
  if (!themes.length) {
    return {
      type: "text",
      text: "🔭 機構 2027 展望熱詞雷達尚未產出本週快取，將於週末雲端排程自動巡邏更新。",
      ...(quickReply ? { quickReply } : {}),
    };
  }

  const rows = themes.slice(0, 7).map((t, i) => {
    const repTxt = (t.leaders || [])
      .slice(0, 3)
      .map((s) => `${s.name}(${s.code})`)
      .join("、");
    const c = t.chip_alignment_code === "bull" ? "#047857" : t.chip_alignment_code === "warn" ? "#DC2626" : "#1D4ED8";
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "6px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `#${i + 1} ${t.theme}`, size: "xs", weight: "bold", color: "#0F172A", flex: 6, wrap: true },
            { type: "text", text: `熱度 ${t.mentions} 篇`, size: "xxs", weight: "bold", color: "#7C3AED", align: "end", flex: 4 },
          ],
        },
        { type: "text", text: `${t.chip_alignment || "⚖️ 籌碼觀察"} ｜ 點名機構：${(t.institutions || []).join("、") || "綜合財經媒體"}`, size: "xxs", weight: "bold", color: c, margin: "xs", wrap: true },
        ...(repTxt ? [{ type: "text", text: `代表股：${repTxt}`, size: "xxs", color: "#475569", margin: "xs", wrap: true }] : []),
      ],
    };
  });

  return {
    type: "flex",
    altText: `🔭 機構 2027 展望熱詞 ＆ 籌碼言行合一雷達 (${outlook.updated_at || ""})`,
    ...(quickReply ? { quickReply } : {}),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E1B4B",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🔭 機構 2027 展望熱詞 ＆ 籌碼雷達", color: "#FDE68A", size: "md", weight: "bold" },
          { type: "text", text: `巡邏更新：${outlook.updated_at || "--"}（共掃描 ${outlook.article_count || 0} 篇金控／外資展望）`, color: "#C7D2FE", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

module.exports = {
  extractFirstUrl,
  parseYoutubeId,
  extractAndVerifySource,
  listGuruTracksWithLivePerf,
  removeGuruTrack,
  buildGuruAlchemyFlex,
  buildGuruLeaderboardFlex,
  buildInstOutlookFlex,
};
