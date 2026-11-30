const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

let _cachedIndex = null;
let _cachedMtime = 0;

function loadIndex() {
  const indexPath = path.join(process.cwd(), "data", "line_bot_index.json");
  const stat = fs.statSync(indexPath);
  if (_cachedIndex && _cachedMtime === stat.mtimeMs) {
    return _cachedIndex;
  }
  const raw = fs.readFileSync(indexPath, "utf-8");
  _cachedIndex = JSON.parse(raw);
  _cachedMtime = stat.mtimeMs;
  return _cachedIndex;
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    if (typeof req.body === "string") return resolve(req.body);
    if (Buffer.isBuffer(req.body)) return resolve(req.body.toString("utf-8"));
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function verifySignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const hash = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf-8")
    .digest("base64");
  const a = Buffer.from(hash);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function fetchLiveYahooQuote(code, market) {
  const suffix = String(market || "").includes("櫃") ? ".TWO" : ".TW";
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code + suffix)}?range=1d&interval=5m`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta || !meta.regularMarketPrice) return null;
    const price = Number(meta.regularMarketPrice);
    const prev = Number(meta.chartPreviousClose || meta.previousClose || price);
    const chgPct = prev > 0 ? ((price - prev) / prev) * 100 : 0;
    return {
      price: Math.round(price * 100) / 100,
      chgPct: Math.round(chgPct * 100) / 100,
      isLive: true,
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function quickReplyItems() {
  return {
    items: [
      { type: "action", action: { type: "message", label: "📊 今日大盤", text: "大盤" } },
      { type: "action", action: { type: "message", label: "🏆 總部 TOP3", text: "TOP3" } },
      { type: "action", action: { type: "message", label: "🐴 黑馬雷達", text: "黑馬" } },
      { type: "action", action: { type: "message", label: "🔍 台積電 2330", text: "2330" } },
      { type: "action", action: { type: "message", label: "🔍 鴻海 2317", text: "2317" } },
    ],
  };
}

function fmtSigned(val, unit = "") {
  const n = Number(val || 0);
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toLocaleString("en-US")}${unit}`;
}

function buildStockFlex(code, s, live, tradeDate) {
  const price = live ? live.price : s.p;
  const chg = live ? live.chgPct : s.c;
  const priceLabel = live ? "⚡ 即時報價" : `📅 收盤 (${tradeDate})`;
  const chgColor = chg > 0 ? "#DC2626" : chg < 0 ? "#16A34A" : "#475569";
  const headerBg =
    s.st >= 4.5 ? "#0F172A" : s.st >= 3.5 ? "#1E3A5F" : "#334155";

  const stars = s.st > 0 ? `${"★".repeat(Math.round(s.st))} ${s.st.toFixed(1)}星 (${s.sc}分)` : "ETF / 追蹤標的";

  const bodyContents = [
    // Price Row
    {
      type: "box",
      layout: "baseline",
      contents: [
        { type: "text", text: `${price} 元`, size: "xxl", weight: "bold", color: chgColor, flex: 0 },
        { type: "text", text: ` (${fmtSigned(chg, "%")})`, size: "md", weight: "bold", color: chgColor, margin: "sm", flex: 0 },
        { type: "text", text: priceLabel, size: "xxs", color: "#64748B", align: "end" },
      ],
    },
  ];

  // Valuation & Fundamentals
  if (s.pe || s.yd || s.yoy) {
    bodyContents.push({
      type: "text",
      text: `PE ${s.pe || "--"}x ｜ 殖利率 ${s.yd || "--"}% ｜ 月營收 YoY ${fmtSigned(s.yoy, "%")}`,
      size: "xs",
      color: "#475569",
      margin: "sm",
      wrap: true,
    });
  }

  // Buy zone / Target / Stop Loss
  if (s.bl > 0 && s.tp > 0) {
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: "🎯 總部實戰價位與估值尺規",
      size: "xs",
      weight: "bold",
      color: "#1E40AF",
      margin: "md",
    });
    bodyContents.push({
      type: "box",
      layout: "vertical",
      margin: "sm",
      spacing: "xs",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: "建議買進區間", size: "xs", color: "#64748B", flex: 4 },
            { type: "text", text: `${s.bl} ~ ${s.bh} 元`, size: "xs", weight: "bold", color: "#059669", align: "end", flex: 6 },
          ],
        },
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: "波段目標價", size: "xs", color: "#64748B", flex: 4 },
            { type: "text", text: `${s.tp} 元 (${fmtSigned(s.up, "%")})`, size: "xs", weight: "bold", color: "#B45309", align: "end", flex: 6 },
          ],
        },
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: "結構防守停損", size: "xs", color: "#64748B", flex: 4 },
            { type: "text", text: `${s.sl} 元`, size: "xs", weight: "bold", color: "#DC2626", align: "end", flex: 6 },
          ],
        },
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: "便宜/合理/昂貴", size: "xs", color: "#64748B", flex: 4 },
            { type: "text", text: `${s.cp} / ${s.fp} / ${s.ep}`, size: "xs", color: "#334155", align: "end", flex: 6 },
          ],
        },
      ],
    });
    if (s.bs) {
      bodyContents.push({
        type: "text",
        text: `狀態：${s.bs}`,
        size: "xs",
        weight: "bold",
        color: "#0F172A",
        margin: "sm",
        wrap: true,
      });
    }
  }

  // Technical Analysis (if cached)
  if (s.ta) {
    const taLines = [];
    if (s.ta.tr) taLines.push(`趨勢：${s.ta.tr}`);
    if (s.ta.kc) taLines.push(`關鍵K：${s.ta.kc}`);
    else if (s.ta.df) taLines.push(`關鍵K防守：${s.ta.df} 元`);
    if (s.ta.mc) taLines.push(`MACD：${s.ta.mc}`);
    if (s.ta.ma) taLines.push(`均線：${s.ta.ma}`);
    if (taLines.length > 0) {
      bodyContents.push({ type: "separator", margin: "md" });
      bodyContents.push({
        type: "text",
        text: `📈 技術結構 (技術分 ${s.ta.sc ?? "--"}/100)`,
        size: "xs",
        weight: "bold",
        color: "#7C3AED",
        margin: "md",
      });
      bodyContents.push({
        type: "text",
        text: taLines.join("\n"),
        size: "xs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    }
  }

  // Chips (Institutional + Margin + Active ETF)
  if (s.fl !== undefined || s.tl !== undefined || s.md !== undefined || s.etf) {
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: "🏦 三大法人與融資籌碼",
      size: "xs",
      weight: "bold",
      color: "#0369A1",
      margin: "md",
    });
    const chipLines = [];
    if (s.fl !== undefined || s.tl !== undefined) {
      chipLines.push(`外資 ${fmtSigned(s.fl, "張")} ｜ 投信 ${fmtSigned(s.tl, "張")}`);
    }
    if (s.ct) chipLines.push(`籌碼燈號：${s.ct}`);
    if (s.md !== undefined) {
      chipLines.push(`融資單日：${fmtSigned(s.md, "張")}${s.ma_tag ? ` (${s.ma_tag})` : ""}`);
    }
    if (s.etf) chipLines.push(`主動式 ETF 鎖碼：${s.etf} 檔核心持有`);
    bodyContents.push({
      type: "text",
      text: chipLines.join("\n"),
      size: "xs",
      color: "#334155",
      margin: "xs",
      wrap: true,
    });
  }

  return {
    type: "flex",
    altText: `${s.n}(${code}) ${price}元 (${fmtSigned(chg, "%")})｜${stars}`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: headerBg,
        paddingAll: "14px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${s.n} (${code})`, color: "#FFFFFF", size: "lg", weight: "bold", flex: 7 },
              { type: "text", text: s.m || "上市", color: "#93C5FD", size: "xs", align: "end", gravity: "center", flex: 3 },
            ],
          },
          {
            type: "text",
            text: `${stars}${s.ind ? ` ｜ ${s.ind}` : ""}`,
            color: "#FDE68A",
            size: "xs",
            margin: "xs",
            wrap: true,
          },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        contents: bodyContents,
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "魔球 AI 投研總部 ｜ 數據僅供教學研究，非投資建議",
            size: "xxs",
            color: "#94A3B8",
            align: "center",
          },
        ],
      },
    },
  };
}

function buildTop3Flex(idx) {
  const picks = idx.top3 || [];
  if (!picks.length) {
    return { type: "text", text: "今日尚未產出 HQ 總部 TOP 3 案例，請於盤後更新後再查詢。", quickReply: quickReplyItems() };
  }
  const rows = picks.map((p, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "md",
    paddingAll: "10px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    action: { type: "message", label: `${p.name}(${p.code})`, text: String(p.code) },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${i + 1}. ${p.name} (${p.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 5 },
          { type: "text", text: `${p.close} (${fmtSigned(p.chg, "%")})`, weight: "bold", size: "xs", color: p.chg >= 0 ? "#DC2626" : "#16A34A", align: "end", gravity: "center", flex: 5 },
        ],
      },
      {
        type: "text",
        text: `進場：${p.entry || "--"} ｜ 目標：${p.target || "--"} ｜ 停損：${p.stop || "--"}`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      },
      ...(p.tech_score
        ? [{ type: "text", text: `技術分 ${p.tech_score}/100${p.defense ? ` ｜ 關鍵K防守 ${p.defense}元` : ""}`, size: "xxs", color: "#7C3AED", margin: "xs" }]
        : []),
    ],
  }));

  return {
    type: "flex",
    altText: `魔球 HQ 總部精選 TOP 3 (${idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `🏆 HQ 總部精選 TOP 3`, color: "#FDE68A", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選代號可看完整診股卡`, color: "#CBD5E1", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "魔球 AI 投研總部 ｜ 量化教學觀察案例，非投資建議",
            size: "xxs",
            color: "#94A3B8",
            align: "center",
          },
        ],
      },
    },
  };
}

function buildMarketFlex(idx) {
  const m = idx.market || {};
  const taiex = m.taiex || {};
  const inst = m.inst || {};
  const lines = [
    taiex.close ? `加權指數：${taiex.close} (${taiex.change || ""})` : null,
    taiex.volume ? `成交值：${taiex.volume}` : null,
    inst.foreign ? `外資：${inst.foreign} ｜ 投信：${inst.trust || "--"}` : null,
    m.cash_level ? `建議現金水位：${m.cash_level}` : null,
    m.summary ? `\n${m.summary}` : null,
  ].filter(Boolean);

  return {
    type: "flex",
    altText: `魔球大盤戰情 (${m.date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E3A8A",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `📊 魔球大盤戰情 (${m.date || idx.trade_date})`, color: "#FFFFFF", weight: "bold", size: "md" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        contents: [
          { type: "text", text: lines.join("\n") || "尚無最新大盤快訊", size: "xs", color: "#1E293B", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#1E40AF",
            height: "sm",
            action: { type: "uri", label: "📄 開啟完整 VIP 盤後戰略報告", uri: m.report_url || "https://stock-daily-brief.vercel.app/" },
          },
        ],
      },
    },
  };
}

function buildDarkHorseFlex(idx) {
  const list = idx.dark_horses || [];
  if (!list.length) {
    return { type: "text", text: "目前尚無黑馬雷達快取資料，請先於中控台更新黑馬雷達 2.0。", quickReply: quickReplyItems() };
  }
  const rows = list.slice(0, 5).map((x, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "10px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    action: { type: "message", label: `${x.name}(${x.code})`, text: String(x.code) },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${i + 1}. ${x.name} (${x.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 5 },
          { type: "text", text: `${x.close} (${fmtSigned(x.chg, "%")})`, weight: "bold", size: "xs", color: x.chg >= 0 ? "#DC2626" : "#16A34A", align: "end", gravity: "center", flex: 5 },
        ],
      },
      {
        type: "text",
        text: `黑馬分 ${x.score || "--"}${x.tech_score ? ` ｜ 技術分 ${x.tech_score}/100` : ""}${x.tag ? ` ｜ ${x.tag}` : ""}`,
        size: "xxs",
        color: "#7C3AED",
        weight: "bold",
        margin: "xs",
        wrap: true,
      },
      ...(x.buy_zone || x.stop_loss
        ? [{
            type: "text",
            text: `買點：${x.buy_zone || "--"} ｜ 停損：${x.stop_loss || "--"}`,
            size: "xxs",
            color: "#334155",
            margin: "xs",
            wrap: true,
          }]
        : []),
    ],
  }));

  return {
    type: "flex",
    altText: `🐴 黑馬雷達 2.0 潛伏焦點 (${idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#3B0764",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🐴 黑馬雷達 2.0 潛伏焦點", color: "#F5D0FE", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選任一列直接看診股卡`, color: "#E9D5FF", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "魔球 AI 投研總部 ｜ 量化教學觀察案例，非投資建議",
            size: "xxs",
            color: "#94A3B8",
            align: "center",
          },
        ],
      },
    },
  };
}

async function replyLine(replyToken, messages, accessToken) {
  const resp = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    console.error("LINE reply error:", resp.status, errText);
  }
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({ ok: true, bot: "MagicBall AI LINE Bot", status: "ready" });
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const secret = (process.env.LINE_CHANNEL_SECRET || "").trim();
  const accessToken = (process.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();

  let rawBody = "";
  try {
    rawBody = await readRawBody(req);
  } catch (e) {
    return res.status(400).json({ error: "Invalid body" });
  }

  const signature = req.headers["x-line-signature"];
  if (secret && !verifySignature(rawBody, signature, secret)) {
    return res.status(401).json({ error: "Invalid signature" });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch (e) {
    return res.status(400).json({ error: "Invalid JSON" });
  }

  const events = payload.events || [];
  if (!events.length) {
    // LINE Webhook Verify 按鈕會送空陣列，直接回 200 OK
    return res.status(200).json({ ok: true, verified: true });
  }

  const idx = loadIndex();

  for (const ev of events) {
    if (ev.type !== "message" || ev.message?.type !== "text" || !ev.replyToken) {
      continue;
    }
    const q = String(ev.message.text || "").trim();
    const qUpper = q.toUpperCase();
    let msgObj;

    if (["大盤", "盤勢", "市場", "行情"].includes(q)) {
      msgObj = buildMarketFlex(idx);
    } else if (["TOP3", "TOP 3", "精選", "推薦"].includes(qUpper)) {
      msgObj = buildTop3Flex(idx);
    } else if (["黑馬", "雷達", "關鍵K"].includes(qUpper)) {
      msgObj = buildDarkHorseFlex(idx);
    } else {
      // 嘗試比對代號（4~6碼英數字）或股票名稱
      const codeMatch = qUpper.match(/^([0-9]{4,6}[A-Z]?)$/);
      let code = codeMatch ? codeMatch[1] : idx.name_to_code?.[q];
      if (!code && q.length >= 2) {
        const hitName = Object.keys(idx.name_to_code || {}).find((n) => n.includes(q));
        if (hitName) code = idx.name_to_code[hitName];
      }

      if (code && idx.stocks?.[code]) {
        const s = idx.stocks[code];
        const live = await fetchLiveYahooQuote(code, s.m);
        msgObj = buildStockFlex(code, s, live, idx.trade_date);
      } else {
        msgObj = {
          type: "text",
          text:
            `🤖 魔球 AI 投研秘書已待命！（資料庫收錄 ${idx.stock_count} 檔，基準日 ${idx.trade_date}）\n\n` +
            `📌 請直接輸入：\n` +
            `• 股票代號或名稱（例如：2317、奇鋐、00878）\n` +
            `• 大盤 ➔ 今日大盤與現金水位\n` +
            `• TOP3 ➔ 總部精選 TOP 3 案例\n` +
            `• 黑馬 ➔ 黑馬雷達 2.0 焦點股`,
          quickReply: quickReplyItems(),
        };
      }
    }

    if (accessToken) {
      await replyLine(ev.replyToken, [msgObj], accessToken);
    }
  }

  return res.status(200).json({ ok: true });
};

module.exports.config = {
  api: {
    bodyParser: false,
  },
};
