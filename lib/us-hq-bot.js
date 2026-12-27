const fs = require("fs");
const path = require("path");

let _cachedUsIndex = null;
let _cachedUsMtime = 0;

function loadUsIndex() {
  const indexPath = path.join(process.cwd(), "data", "us_line_bot_index.json");
  if (!fs.existsSync(indexPath)) return null;
  const stat = fs.statSync(indexPath);
  if (_cachedUsIndex && _cachedUsMtime === stat.mtimeMs) {
    return _cachedUsIndex;
  }
  const raw = fs.readFileSync(indexPath, "utf-8");
  _cachedUsIndex = JSON.parse(raw);
  _cachedUsMtime = stat.mtimeMs;
  return _cachedUsIndex;
}

const RESERVED_TW_COMMANDS = new Set([
  "CB", "CBAS", "IPO", "KD", "MACD", "HELP", "MENU", "UID", "MYID", "ESB",
  "ETF", "TOP3", "TOP5", "MA60", "BUFFETT",
]);

function isUsTickerQuery(qUpper) {
  if (!qUpper || RESERVED_TW_COMMANDS.has(qUpper)) return false;
  return /^[A-Z]{1,5}(\.[A-Z])?$/.test(qUpper);
}

function parseUsVsIntent(qUpper) {
  if (!qUpper) return null;
  const m = qUpper.match(/^([A-Z]{1,5}(?:\.[A-Z])?)\s*(?:VS\.?|PK|對決|比|\/)\s*([A-Z]{1,5}(?:\.[A-Z])?)$/);
  if (!m) return null;
  const a = m[1];
  const b = m[2];
  if (a === b || RESERVED_TW_COMMANDS.has(a) || RESERVED_TW_COMMANDS.has(b)) return null;
  return { symA: a, symB: b };
}

function fmtSigned(v, digits = 2) {
  const n = Number(v || 0);
  const s = n.toFixed(digits);
  return n >= 0 ? `+${s}` : s;
}

function fmtNum(v, digits = 2) {
  const n = Number(v || 0);
  return isNaN(n) ? "--" : n.toFixed(digits);
}

async function fetchLiveUsYahooQuote(symbol) {
  const yfSym = symbol.includes(".") && !symbol.endsWith(".NYB")
    ? symbol.replace(".", "-")
    : symbol;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSym)}?range=5d&interval=1d&includePrePost=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2600);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "application/json",
      },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const result = data?.chart?.result?.[0];
    if (!result) return null;
    const meta = result.meta || {};
    const q = result.indicators?.quote?.[0] || {};
    const closes = (q.close || []).filter((x) => x != null);
    const highs = (q.high || []).filter((x) => x != null);
    const lows = (q.low || []).filter((x) => x != null);
    const vols = (q.volume || []).filter((x) => x != null);

    const regPrice = Number(meta.regularMarketPrice || closes[closes.length - 1] || 0);
    if (!regPrice || isNaN(regPrice)) return null;

    let prevClose = Number(meta.chartPreviousClose || meta.previousClose || 0);
    if (closes.length >= 2) {
      const cPrev = Number(closes[closes.length - 2]);
      if (Math.abs(regPrice - cPrev) > 1e-6) prevClose = cPrev;
      else if (closes.length >= 3) prevClose = Number(closes[closes.length - 3]);
    }
    const chgPct = prevClose > 0 ? ((regPrice - prevClose) / prevClose) * 100 : 0;

    // 盤前 / 盤後價偵測
    const extPrice = Number(meta.postMarketPrice || meta.preMarketPrice || 0);
    const extChgPct = Number(meta.postMarketChangePercent || meta.preMarketChangePercent || 0);
    const extLabel = meta.postMarketPrice ? "盤後" : (meta.preMarketPrice ? "盤前" : "");

    return {
      symbol: symbol.toUpperCase(),
      shortName: meta.shortName || meta.longName || symbol.toUpperCase(),
      exchange: meta.fullExchangeName || meta.exchangeName || "US",
      price: regPrice,
      prevClose,
      chgPct,
      dayHigh: Number(meta.regularMarketDayHigh || highs[highs.length - 1] || regPrice),
      dayLow: Number(meta.regularMarketDayLow || lows[lows.length - 1] || regPrice),
      high52w: Number(meta.fiftyTwoWeekHigh || 0),
      low52w: Number(meta.fiftyTwoWeekLow || 0),
      volumeM: vols.length ? Number(vols[vols.length - 1]) / 1e6 : (Number(meta.regularMarketVolume || 0) / 1e6),
      extPrice: extPrice > 0 ? extPrice : 0,
      extChgPct,
      extLabel,
      marketState: meta.marketState || "REGULAR",
    };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function _kvRow(label, value, valColor = "#0F172A", bold = true) {
  return {
    type: "box",
    layout: "horizontal",
    margin: "xs",
    contents: [
      { type: "text", text: label, size: "xs", color: "#64748B", flex: 4, adjustMode: "shrink-to-fit" },
      { type: "text", text: String(value || "--"), size: "xs", color: valColor, weight: bold ? "bold" : "regular", align: "end", flex: 6, wrap: true },
    ],
  };
}

function buildUsStockFlex(sym, s, live, updatedAt, quickReply) {
  // 情境 A：不在 80 檔核心池內 ➔ 乾淨的「🇺🇸 美股即時報價卡」
  if (!s) {
    const px = live.price;
    const chg = live.chgPct;
    const isUp = chg >= 0;
    const chgCol = isUp ? "#16A34A" : "#DC2626";
    const hdrBg = isUp ? "#064E3B" : "#7F1D1D";

    const bodyItems = [
      _kvRow("當日高低", `$${fmtNum(live.dayLow)} ～ $${fmtNum(live.dayHigh)}`),
      _kvRow("昨收價", `$${fmtNum(live.prevClose)}`),
      _kvRow("52 週高低", live.high52w > 0 ? `$${fmtNum(live.low52w)} ～ $${fmtNum(live.high52w)}` : "--"),
      _kvRow("當日成交量", live.volumeM > 0 ? `${fmtNum(live.volumeM, 2)}M 股` : "--"),
    ];
    if (live.extPrice > 0 && live.extLabel) {
      bodyItems.push(_kvRow(`⚡ ${live.extLabel}報價`, `$${fmtNum(live.extPrice)} (${fmtSigned(live.extChgPct, 2)}%)`, "#0369A1"));
    }

    return {
      type: "flex",
      altText: `🇺🇸 ${sym} $${fmtNum(px)} (${fmtSigned(chg)}%) 美股即時報價`,
      quickReply,
      contents: {
        type: "bubble",
        size: "mega",
        header: {
          type: "box",
          layout: "vertical",
          backgroundColor: hdrBg,
          paddingAll: "14px",
          contents: [
            { type: "text", text: `🇺🇸 ${sym} ｜ ${live.exchange}`, color: "#FDE68A", weight: "bold", size: "xs" },
            { type: "text", text: live.shortName || sym, color: "#FFFFFF", weight: "bold", size: "md", margin: "xs", wrap: true },
            {
              type: "box",
              layout: "baseline",
              margin: "sm",
              contents: [
                { type: "text", text: `$${fmtNum(px)}`, color: "#FFFFFF", weight: "bold", size: "xxl", flex: 0 },
                { type: "text", text: `  ${fmtSigned(chg, 2)}%`, color: isUp ? "#6EE7B7" : "#FCA5A5", weight: "bold", size: "md", flex: 0 },
              ],
            },
          ],
        },
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "14px",
          contents: [
            ...bodyItems,
            { type: "separator", margin: "md" },
            {
              type: "text",
              text: "ℹ️ 此標的為全美股即時 Yahoo 報價（未列入 80 檔核心深度估值池）。輸入「美股大盤」或「美股擊球」看核心美股戰情！",
              size: "xxs",
              color: "#64748B",
              margin: "sm",
              wrap: true,
            },
          ],
        },
      },
    };
  }

  // 情境 B：在 80 檔美股 HQ 核心池內 ➔ 完整華爾街深度診股卡
  const px = live ? live.price : Number(s.px || 0);
  const chg = live ? live.chgPct : Number(s.chg || 0);
  const isUp = chg >= 0;
  const hdrBg = s.gp ? "#065F46" : (s.vt === "expensive" ? "#7F1D1D" : "#0F172A");

  const bodyContents = [];

  if (s.gp) {
    bodyContents.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#ECFDF5",
      borderColor: "#10B981",
      borderWidth: "1px",
      cornerRadius: "8px",
      paddingAll: "8px",
      margin: "none",
      contents: [
        { type: "text", text: `💎 黃金擊球買進區 ｜ 建議分批 ${s.buy}`, size: "xs", weight: "bold", color: "#065F46", wrap: true },
      ],
    });
  }

  if (live && live.extPrice > 0 && live.extLabel) {
    bodyContents.push(_kvRow(`⚡ ${live.extLabel}即時`, `$${fmtNum(live.extPrice)} (${fmtSigned(live.extChgPct, 2)}%)`, "#0369A1"));
  }

  bodyContents.push(
    { type: "text", text: "🎯 3 維度估值定價", weight: "bold", size: "xs", color: "#0F172A", margin: "md" },
    _kvRow("估值位階", s.vb || "--", s.vt === "cheap" ? "#059669" : (s.vt === "expensive" ? "#DC2626" : "#D97706")),
    _kvRow("Forward P/E ｜ PEG", `${s.fpe}x ｜ PEG ${s.peg}`),
    _kvRow("🟢 便宜價區間", s.chp || "--", "#059669"),
    _kvRow("🟡 合理價區間", s.fair || "--", "#B45309"),
    _kvRow("🔴 昂貴警戒價", s.exp || "--", "#DC2626"),
    _kvRow("華爾街目標價", `$${s.wt} (${fmtSigned(s.wu, 1)}%)`, "#1D4ED8"),
    _kvRow("操作參考區間", `買 ${s.buy} ｜ 守 ${s.sl}`),
    { type: "separator", margin: "md" },
    { type: "text", text: "📊 技術面・回檔・量價結構", weight: "bold", size: "xs", color: "#0F172A", margin: "md" },
    _kvRow("50MA / 200MA", `$${s.m50} (${fmtSigned(s.d50, 1)}%) / $${s.m200} (${fmtSigned(s.d200, 1)}%)`),
    _kvRow("近1M / 3M 高點回檔", `${fmtSigned(s.dd1, 1)}% ｜ ${fmtSigned(s.dd3, 1)}%`, Number(s.dd3) <= -15 ? "#059669" : "#334155"),
    _kvRow("14日 RSI ｜ 量比", `RSI ${s.rsi} ｜ ${s.vsb || `RVOL ${s.rv}x`}`),
    { type: "separator", margin: "md" },
    { type: "text", text: "🛡️ 治理・內部人與催化劑", weight: "bold", size: "xs", color: "#0F172A", margin: "md" },
    _kvRow("⚖️ 訴訟審查", s.leg?.b || "🟢 訴訟安全", s.leg?.lv === "danger" ? "#DC2626" : "#059669"),
    _kvRow("👤 SEC Form 4", s.ins?.b || "⚪ 正常", s.ins?.lv === "danger" ? "#DC2626" : (s.ins?.lv === "buying" ? "#059669" : "#475569")),
  );

  if (s.dh) {
    bodyContents.push(_kvRow("🐎 黑馬 2.0 評分", `${s.dh.sc} 分 ｜ ${s.dh.tg}`, "#BE123C"));
  }
  if (s.cat) {
    bodyContents.push({
      type: "text",
      text: `💡 ${s.cat}`,
      size: "xxs",
      color: "#334155",
      margin: "sm",
      wrap: true,
    });
  }

  // 🇹🇼 對應台股供應鏈夥伴可直接點擊跳查台股！
  const footerContents = [];
  const twList = Array.isArray(s.tw) ? s.tw.slice(0, 4) : [];
  if (twList.length > 0) {
    footerContents.push({
      type: "text",
      text: "🇹🇼 對應台股供應鏈夥伴（點擊直接開台股診股卡）",
      size: "xxs",
      weight: "bold",
      color: "#0369A1",
      margin: "none",
    });
    const rowBtns = twList.map((t) => ({
      type: "button",
      style: "secondary",
      height: "sm",
      flex: 1,
      action: { type: "message", label: `${t.c} ${t.n}`.slice(0, 12), text: t.c },
    }));
    // 每列最多放 2 顆按鈕
    for (let i = 0; i < rowBtns.length; i += 2) {
      footerContents.push({
        type: "box",
        layout: "horizontal",
        spacing: "xs",
        margin: "xs",
        contents: rowBtns.slice(i, i + 2),
      });
    }
  }
  footerContents.push({
    type: "text",
    text: `🇺🇸 US Stock Agent HQ ｜ 索引 ${updatedAt || "--"}${live ? " ｜ Yahoo 即時價" : ""}`,
    size: "xxs",
    color: "#94A3B8",
    align: "center",
    margin: "sm",
  });

  return {
    type: "flex",
    altText: `🇺🇸 ${sym} ${s.n} $${fmtNum(px)} (${fmtSigned(chg)}%)｜${s.vb}`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: hdrBg,
        paddingAll: "14px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `🇺🇸 ${sym}`, color: "#38BDF8", weight: "bold", size: "lg", flex: 4 },
              { type: "text", text: s.dy > 0 ? `殖利率 ${s.dy}%` : `市值 $${s.mcap}B`, color: "#FDE68A", weight: "bold", size: "xs", align: "end", flex: 6 },
            ],
          },
          { type: "text", text: s.n, color: "#FFFFFF", weight: "bold", size: "md", margin: "xs", wrap: true },
          { type: "text", text: s.sec || "", color: "#CBD5E1", size: "xxs", margin: "xs", wrap: true },
          {
            type: "box",
            layout: "baseline",
            margin: "sm",
            contents: [
              { type: "text", text: `$${fmtNum(px)}`, color: "#FFFFFF", weight: "bold", size: "xxl", flex: 0 },
              { type: "text", text: `  ${fmtSigned(chg, 2)}%`, color: isUp ? "#6EE7B7" : "#FCA5A5", weight: "bold", size: "md", flex: 0 },
            ],
          },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "13px", contents: bodyContents },
      footer: { type: "box", layout: "vertical", paddingAll: "10px", contents: footerContents },
    },
  };
}

function buildUsMarketFlex(usIdx, quickReply) {
  const stab = usIdx.stabilization || {};
  const rot = usIdx.rotation || {};
  const indices = usIdx.indices || [];
  const sectors = (usIdx.sectors_11 || []).slice().sort((a, b) => Number(b.chg || 0) - Number(a.chg || 0));
  const camps = usIdx.camps || [];

  // Card 1：四大指數 + 總經流動性 + 止穩信號燈
  const idxRows = indices.map((it) => {
    const isInv = ["^VIX", "DX-Y.NYB", "^TNX"].includes(it.sym);
    const isUp = Number(it.chg || 0) >= 0;
    const col = isInv ? (isUp ? "#DC2626" : "#059669") : (isUp ? "#059669" : "#DC2626");
    const pxStr = it.sym === "^TNX" ? `${fmtNum(it.px)}%` : (isInv ? `${fmtNum(it.px)}` : `$${fmtNum(it.px)}`);
    return _kvRow(it.disp || it.sym, `${pxStr} (${fmtSigned(it.chg, 2)}%)`, col);
  });

  const sigRows = (stab.sigs || []).map((sg) => {
    const lCol = sg.l === "green" ? "#059669" : (sg.l === "red" ? "#DC2626" : "#D97706");
    return _kvRow(sg.n, sg.b, lCol);
  });

  const card1 = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#0F172A",
      paddingAll: "14px",
      contents: [
        { type: "text", text: "🇺🇸 美股大盤與宏觀止穩燈 (1/2)", color: "#38BDF8", weight: "bold", size: "md" },
        { type: "text", text: `${rot.badge || ""} ｜ 建議水位 ${rot.exp || "--"}`, color: "#FDE68A", size: "xs", weight: "bold", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "13px",
      contents: [
        { type: "text", text: `🚦 ${stab.badge || "宏觀止穩觀察"}`, weight: "bold", size: "xs", color: stab.g >= 3 ? "#059669" : (stab.g === 2 ? "#D97706" : "#DC2626"), wrap: true },
        ...sigRows,
        { type: "separator", margin: "md" },
        { type: "text", text: "📊 四大指數 ＆ 流動性指標", weight: "bold", size: "xs", color: "#0F172A", margin: "md" },
        ...idxRows,
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: [
        { type: "text", text: `💡 ${stab.guide || rot.head || ""}`, size: "xxs", color: "#334155", wrap: true },
      ],
    },
  };

  // Card 2：11 大板塊資金輪動 ＋ 8 大供應鏈陣營共振
  const topSec = sectors.slice(0, 4).map((x) => _kvRow(`🟢 ${x.sym} ${x.n.split(" ")[0]}`, `${fmtSigned(x.chg, 2)}%`, "#059669"));
  const botSec = sectors.slice(-3).reverse().map((x) => _kvRow(`🔴 ${x.sym} ${x.n.split(" ")[0]}`, `${fmtSigned(x.chg, 2)}%`, "#DC2626"));
  const campRows = camps.slice(0, 6).map((c) => _kvRow(c.t, `${fmtSigned(c.chg, 2)}% ｜ 3M:${fmtSigned(c.dd3, 0)}%`, Number(c.chg) >= 0 ? "#059669" : "#DC2626"));

  const card2 = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#1E1B4B",
      paddingAll: "14px",
      contents: [
        { type: "text", text: "🔄 11大板塊 ＆ 8大陣營共振 (2/2)", color: "#C4B5FD", weight: "bold", size: "md" },
        { type: "text", text: `更新時間：${usIdx.updated_at || "--"}`, color: "#CBD5E1", size: "xxs", margin: "xs" },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "🌊 11 大板塊領漲 vs 領跌", weight: "bold", size: "xs", color: "#0F172A" },
        ...topSec,
        ...botSec,
        { type: "separator", margin: "md" },
        { type: "text", text: "🏭 8 大供應鏈陣營（單日｜3M回檔）", weight: "bold", size: "xs", color: "#0F172A", margin: "md" },
        ...campRows,
      ],
    },
    footer: {
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      paddingAll: "10px",
      contents: [
        { type: "button", style: "primary", color: "#059669", height: "sm", action: { type: "message", label: "💎 美股擊球", text: "美股擊球" } },
        { type: "button", style: "secondary", height: "sm", action: { type: "message", label: "🐋 美股巨鯨", text: "美股巨鯨" } },
      ],
    },
  };

  return {
    type: "flex",
    altText: `🇺🇸 美股大盤戰情｜${rot.badge || ""}｜水位 ${rot.exp || ""}`,
    quickReply,
    contents: { type: "carousel", contents: [card1, card2] },
  };
}

function buildUsGoldenPitchFlex(usIdx, quickReply) {
  const stocks = usIdx.stocks || {};
  const list = Object.entries(stocks)
    .filter(([, s]) => (s.gp || s.vt === "cheap") && s.leg?.lv !== "danger" && s.ins?.lv !== "danger")
    .sort((a, b) => Number(a[1].dd3 || 0) - Number(b[1].dd3 || 0))
    .slice(0, 14);

  const makePage = (slice, pageIdx, totalPages) => {
    const rows = slice.map(([sym, s], i) => ({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: s.gp ? "#ECFDF5" : "#F8FAFC",
      cornerRadius: "8px",
      action: { type: "message", label: sym, text: sym },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${s.gp ? "💎" : "🟢"} ${sym} ${s.n.split(" ")[0]}`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
            { type: "text", text: `$${fmtNum(s.px)} (${fmtSigned(s.chg, 1)}%)`, weight: "bold", size: "xs", color: Number(s.chg) >= 0 ? "#059669" : "#DC2626", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
          ],
        },
        {
          type: "text",
          text: `買進區 ${s.buy} ｜ 3M回檔 ${fmtSigned(s.dd3, 1)}% ｜ 目標 $${s.wt}`,
          size: "xxs",
          color: "#475569",
          margin: "xs",
          wrap: true,
        },
      ],
    }));

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#065F46",
        paddingAll: "13px",
        contents: [
          { type: "text", text: `💎 美股黃金擊球／便宜價 (${pageIdx}/${totalPages})`, color: "#6EE7B7", weight: "bold", size: "md" },
          { type: "text", text: "已剔除訴訟/跳船紅燈・依近3月打折深度排序・點任一列開診股卡", color: "#D1FAE5", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows.length ? rows : [{ type: "text", text: "目前無符合便宜價標的", size: "xs", color: "#64748B" }] },
    };
  };

  const page1 = list.slice(0, 7);
  const page2 = list.slice(7, 14);
  const bubbles = page2.length ? [makePage(page1, 1, 2), makePage(page2, 2, 2)] : [makePage(page1, 1, 1)];

  return {
    type: "flex",
    altText: `💎 美股黃金擊球與便宜價精選（共 ${list.length} 檔｜點擊直開美股診股卡）`,
    quickReply,
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildUsWhalesFlex(usIdx, quickReply) {
  const whales = usIdx.whales || [];
  const bubbles = whales.slice(0, 5).map((w) => {
    const holdRows = (w.top || []).map((h, i) => ({
      type: "box",
      layout: "horizontal",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "7px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "6px",
      action: h.s ? { type: "message", label: h.s, text: h.s } : undefined,
      contents: [
        { type: "text", text: h.s || "--", weight: "bold", size: "xs", color: "#1D4ED8", flex: 3 },
        { type: "text", text: h.a || "--", size: "xxs", color: "#334155", flex: 7, wrap: true },
      ],
    }));

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#3B0764",
        paddingAll: "13px",
        contents: [
          { type: "text", text: `🐋 ${w.n}`, color: "#FDE68A", weight: "bold", size: "md", wrap: true },
          { type: "text", text: w.style || "華爾街聰明錢 13F 追蹤", color: "#E9D5FF", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          { type: "text", text: `📌 ${w.move || "持續監控最新 13F 調倉"}`, size: "xs", color: "#0F172A", weight: "bold", wrap: true, margin: "none" },
          { type: "separator", margin: "sm" },
          { type: "text", text: "核心持股（點擊代號直開美股診股卡）", size: "xxs", color: "#64748B", margin: "sm" },
          ...holdRows,
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: "🐋 華爾街 5 大巨鯨 13F 最新動向（左右滑動查看）",
    quickReply,
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildUsEarningsFlex(usIdx, quickReply) {
  const list = (usIdx.earnings || []).slice(0, 10);
  const rows = list.map((e, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "8px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    action: e.s ? { type: "message", label: e.s, text: e.s } : undefined,
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${e.s} ${e.n}`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
          { type: "text", text: `${e.d} ${e.tm}`, weight: "bold", size: "xxs", color: "#0369A1", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
        ],
      },
      { type: "text", text: `${e.st} ｜ ${e.w}`, size: "xxs", color: "#475569", margin: "xs", wrap: true },
    ],
  }));

  return {
    type: "flex",
    altText: `📅 美股近期重點財報行事曆（共 ${list.length} 檔）`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E3A8A",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "📅 美股重點財報週雷達", color: "#FFFFFF", weight: "bold", size: "md" },
          { type: "text", text: "BMO 盤前 / AMC 盤後・點擊任一標的直開美股診股卡", color: "#BFDBFE", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows.length ? rows : [{ type: "text", text: "近期無重大財報資料", size: "xs", color: "#64748B" }] },
    },
  };
}

function buildUsInsidersFlex(usIdx, quickReply) {
  const list = (usIdx.insiders || []).slice(0, 10);
  const rows = list.map((ins, i) => {
    const bg = ins.lv === "danger" ? "#FEF2F2" : (ins.lv === "buying" ? "#ECFDF5" : "#F8FAFC");
    const col = ins.lv === "danger" ? "#DC2626" : (ins.lv === "buying" ? "#059669" : "#B45309");
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: bg,
      cornerRadius: "8px",
      action: ins.s ? { type: "message", label: ins.s, text: ins.s } : undefined,
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `👤 ${ins.s}`, weight: "bold", size: "xs", color: "#0F172A", flex: 3 },
            { type: "text", text: ins.b || "", weight: "bold", size: "xxs", color: col, align: "end", flex: 7, adjustMode: "shrink-to-fit" },
          ],
        },
        { type: "text", text: ins.t || ins.d || "", size: "xxs", color: "#475569", margin: "xs", wrap: true },
      ],
    };
  });

  return {
    type: "flex",
    altText: `👤 SEC Form 4 美股內部人買賣警訊（共 ${list.length} 檔）`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#7C2D12",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "👤 SEC Form 4 內部人高管動向", color: "#FDE68A", weight: "bold", size: "md" },
          { type: "text", text: "區分 10b5-1 例行排程 vs 異常拋售／高管自掏腰包加碼", color: "#FED7AA", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows.length ? rows : [{ type: "text", text: "目前無內部人異常警訊", size: "xs", color: "#64748B" }] },
    },
  };
}

function buildUsSqueezeFlex(usIdx, quickReply) {
  const sq = usIdx.squeeze || {};
  const list = (sq.list || []).slice(0, 8);
  const rows = list.map((x, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "8px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    action: { type: "message", label: x.s, text: x.s },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${x.s} $${fmtNum(x.px)} (${fmtSigned(x.chg, 1)}%)`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
          { type: "text", text: x.b || "", weight: "bold", size: "xxs", color: "#BE123C", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
        ],
      },
      { type: "text", text: `空單佔比 ${x.sp}% ｜ 回補 ${x.dtc} 天 ｜ 量比 ${x.rv}x`, size: "xxs", color: "#475569", margin: "xs" },
    ],
  }));

  return {
    type: "flex",
    altText: `🎯 美股期權恐慌與高空單軋空雷達｜${sq.reg || ""}`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#881337",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🎯 美股期權恐慌 ＆ 軋空雷達", color: "#FDA4AF", weight: "bold", size: "md" },
          { type: "text", text: `${sq.reg || ""} ｜ VIX ${sq.vix || "--"} ｜ PCR ${sq.pcr || "--"}`, color: "#FFE4E6", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "11px",
        contents: [
          { type: "text", text: `💡 ${sq.adv || ""}`, size: "xxs", color: "#334155", wrap: true, margin: "none" },
          { type: "separator", margin: "sm" },
          ...rows,
        ],
      },
    },
  };
}

function buildUsPatternRadarFlex(usIdx, quickReply) {
  const pr = usIdx.pattern_radar || {};
  const list = (pr.signals || []).slice(0, 8);
  if (!list.length) {
    return {
      type: "text",
      text: "📐 目前美股 AI 形態雷達尚無最新命中圖卡（請待收盤自動掃描或於本機執行 us_pattern_radar.py 後同步）。",
      quickReply,
    };
  }

  const bubbles = list.map((s) => {
    const isBull = s.direction === "bull";
    const ver = encodeURIComponent(pr.date || usIdx.updated_at || "1");
    return {
      type: "bubble",
      size: "mega",
      hero: {
        type: "image",
        url: `${s.chart_url}?v=${ver}`,
        size: "full",
        aspectRatio: "16:9",
        aspectMode: "cover",
        action: { type: "message", label: `查 ${s.symbol}`, text: String(s.symbol) },
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `🇺🇸 ${s.symbol} ${String(s.name || "").split(" ")[0]}`, weight: "bold", size: "md", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
              { type: "text", text: `${s.status || ""}｜${s.score}分`, weight: "bold", size: "xs", color: isBull ? "#059669" : "#DC2626", align: "end", flex: 4 },
            ],
          },
          { type: "text", text: `${s.pattern_name} ｜ $${fmtNum(s.price)} (${fmtSigned(s.chg_pct, 2)}%)`, weight: "bold", size: "xs", color: "#1D4ED8", margin: "xs", wrap: true },
          _kvRow("關鍵線 / 防守位", `$${fmtNum(s.key_level)} / $${fmtNum(s.defense)}`),
          _kvRow("參考目標 / 量比", `$${fmtNum(s.target)} ｜ RVOL ${fmtNum(s.rvol, 2)}x`),
          { type: "text", text: `💡 ${s.summary || ""}`, size: "xxs", color: "#475569", margin: "sm", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "button", style: "primary", color: isBull ? "#059669" : "#DC2626", height: "sm", action: { type: "message", label: `🔍 開啟 ${s.symbol} 3D估值診股卡`, text: String(s.symbol) } },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `📐 美股 AI 經典形態 K 線圖卡（共 ${list.length} 檔｜點擊直開美股診股卡）`,
    quickReply,
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildUsPkFlex(symA, sA, liveA, symB, sB, liveB, usIdx, quickReply) {
  const pxA = liveA ? liveA.price : Number(sA?.px || 0);
  const pxB = liveB ? liveB.price : Number(sB?.px || 0);
  const chgA = liveA ? liveA.chgPct : Number(sA?.chg || 0);
  const chgB = liveB ? liveB.chgPct : Number(sB?.chg || 0);

  const DEFENSIVE_SET = new Set(["MO", "PM", "KO", "WMT", "COST", "LLY", "UNH", "ABBV", "NEE", "BRK.B", "CB", "JPM", "V", "XOM", "OXY"]);
  const isDefA = DEFENSIVE_SET.has(symA);
  const isDefB = DEFENSIVE_SET.has(symB);
  const isCrossStyle = (isDefA !== isDefB);
  const modeTag = isCrossStyle
    ? "⚠️ 跨屬性配置對比（成長科技 vs 防禦護城河）"
    : "⚔️ 同屬性實戰對決（二選一／汰弱留強）";

  const makePkRow = (label, valA, valB, winSide = "") => ({
    type: "box",
    layout: "horizontal",
    margin: "xs",
    paddingAll: "5px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "6px",
    contents: [
      { type: "text", text: String(valA), size: "xxs", weight: winSide === "A" ? "bold" : "regular", color: winSide === "A" ? "#059669" : "#334155", flex: 4, align: "center", wrap: true },
      { type: "text", text: label, size: "xxs", weight: "bold", color: "#64748B", flex: 3, align: "center", adjustMode: "shrink-to-fit" },
      { type: "text", text: String(valB), size: "xxs", weight: winSide === "B" ? "bold" : "regular", color: winSide === "B" ? "#059669" : "#334155", flex: 4, align: "center", wrap: true },
    ],
  });

  const rows = [
    makePkRow("現價 / 漲跌", `$${fmtNum(pxA)}\n(${fmtSigned(chgA, 2)}%)`, `$${fmtNum(pxB)}\n(${fmtSigned(chgB, 2)}%)`, chgA > chgB ? "A" : (chgB > chgA ? "B" : "")),
  ];

  let scoreA = 0;
  let scoreB = 0;
  const bothCore = Boolean(sA && sB);

  if (bothCore) {
    const tierRank = { cheap: 3, fair: 2, expensive: 1 };
    const trA = tierRank[sA.vt] || 2;
    const trB = tierRank[sB.vt] || 2;
    const vWin = trA > trB ? "A" : (trB > trA ? "B" : "");
    if (vWin === "A") scoreA += 2; else if (vWin === "B") scoreB += 2;
    rows.push(makePkRow("估值位階", sA.gp ? "💎黃金擊球" : (sA.vt === "cheap" ? "🟢便宜價" : (sA.vt === "expensive" ? "🔴昂貴價" : "🟡合理價")), sB.gp ? "💎黃金擊球" : (sB.vt === "cheap" ? "🟢便宜價" : (sB.vt === "expensive" ? "🔴昂貴價" : "🟡合理價")), vWin));

    const fpeA = Number(sA.fpe || 0), fpeB = Number(sB.fpe || 0);
    const pegA = Number(sA.peg || 9), pegB = Number(sB.peg || 9);
    const pWin = (pegA > 0 && pegB > 0) ? (pegA < pegB ? "A" : (pegB < pegA ? "B" : "")) : "";
    if (pWin === "A") scoreA += 1; else if (pWin === "B") scoreB += 1;
    rows.push(makePkRow("PE / PEG", `${fpeA}x / ${sA.peg}`, `${fpeB}x / ${sB.peg}`, pWin));

    const wuA = Number(sA.wu || 0), wuB = Number(sB.wu || 0);
    const wWin = wuA > wuB ? "A" : (wuB > wuA ? "B" : "");
    if (wWin === "A") scoreA += 2; else if (wWin === "B") scoreB += 2;
    rows.push(makePkRow("目標空間", `$${sA.wt}\n(${fmtSigned(wuA, 1)}%)`, `$${sB.wt}\n(${fmtSigned(wuB, 1)}%)`, wWin));

    const ddA = Number(sA.dd3 || 0), ddB = Number(sB.dd3 || 0);
    const dWin = ddA < ddB ? "A" : (ddB < ddA ? "B" : "");
    if (dWin === "A") scoreA += 1; else if (dWin === "B") scoreB += 1;
    rows.push(makePkRow("3M高點回檔", `${fmtSigned(ddA, 1)}%`, `${fmtSigned(ddB, 1)}%`, dWin));

    rows.push(makePkRow("200MA / RSI", `${fmtSigned(sA.d200, 1)}% / ${sA.rsi}`, `${fmtSigned(sB.d200, 1)}% / ${sB.rsi}`, ""));
    rows.push(makePkRow("量比 RVOL", `${fmtNum(sA.rv, 2)}x`, `${fmtNum(sB.rv, 2)}x`, Number(sA.rv) > Number(sB.rv) ? "A" : (Number(sB.rv) > Number(sA.rv) ? "B" : "")));

    const safeA = sA.leg?.lv !== "danger" && sA.ins?.lv !== "danger";
    const safeB = sB.leg?.lv !== "danger" && sB.ins?.lv !== "danger";
    if (safeA) scoreA += 1;
    if (safeB) scoreB += 1;
    rows.push(makePkRow("訴訟/Form4", safeA ? "🟢安全" : "🔴警戒", safeB ? "🟢安全" : "🔴警戒", safeA && !safeB ? "A" : (safeB && !safeA ? "B" : "")));
  } else {
    rows.push(makePkRow("52週高點", liveA?.high52w ? `$${fmtNum(liveA.high52w)}` : "--", liveB?.high52w ? `$${fmtNum(liveB.high52w)}` : "--", ""));
    rows.push(makePkRow("成交量", liveA?.volumeM ? `${fmtNum(liveA.volumeM, 2)}M` : "--", liveB?.volumeM ? `${fmtNum(liveB.volumeM, 2)}M` : "--", ""));
  }

  let verdictTxt = "";
  if (!bothCore) {
    verdictTxt = "ℹ️ 其中一檔未在 80 檔核心估值池，僅列出即時量價對比；點擊下方按鈕可看個別完整卡片。";
  } else if (isCrossStyle) {
    verdictTxt = `⚖️ 兩檔分屬「成長科技」與「防禦護城河」，適合依大盤止穩燈號搭配配置（非二選一替代關係）。`;
  } else if (scoreA > scoreB) {
    verdictTxt = `🏆 同賽道綜合性價比勝出：${symA}（${scoreA} vs ${scoreB}）｜ 建議買進區 ${sA.buy}，防線 ${sA.sl}`;
  } else if (scoreB > scoreA) {
    verdictTxt = `🏆 同賽道綜合性價比勝出：${symB}（${scoreB} vs ${scoreA}）｜ 建議買進區 ${sB.buy}，防線 ${sB.sl}`;
  } else {
    verdictTxt = `🤝 兩檔綜合評分勢均力敵（${scoreA} vs ${scoreB}），可依個人偏好或分批各配一半！`;
  }

  return {
    type: "flex",
    altText: `⚖️ 美股雙雄 PK 對決：${symA} vs ${symB}`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "13px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `🇺🇸 ${symA}`, color: "#38BDF8", weight: "bold", size: "lg", flex: 4, align: "center" },
              { type: "text", text: "VS", color: "#FBBF24", weight: "bold", size: "md", flex: 2, align: "center", gravity: "center" },
              { type: "text", text: `🇺🇸 ${symB}`, color: "#A78BFA", weight: "bold", size: "lg", flex: 4, align: "center" },
            ],
          },
          { type: "text", text: modeTag, color: "#CBD5E1", size: "xxs", align: "center", margin: "xs", wrap: true },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "11px",
        contents: [
          ...rows,
          { type: "separator", margin: "sm" },
          { type: "text", text: verdictTxt, size: "xs", weight: "bold", color: "#0F172A", margin: "sm", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "horizontal",
        spacing: "xs",
        paddingAll: "9px",
        contents: [
          { type: "button", style: "primary", color: "#0284C7", height: "sm", action: { type: "message", label: `🔍 看 ${symA}`, text: symA } },
          { type: "button", style: "primary", color: "#7C3AED", height: "sm", action: { type: "message", label: `🔍 看 ${symB}`, text: symB } },
        ],
      },
    },
  };
}

function buildUsResonanceFlex(usIdx, quickReply) {
  const list = (usIdx.resonance || []).slice(0, 8);
  if (!list.length) {
    return {
      type: "text",
      text: "🎯 目前無同時命中 2 項以上雷達之美股共振標的，可輸入「美股擊球」查看便宜價清單。",
      quickReply,
    };
  }
  const rows = list.map((x, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "8px",
    backgroundColor: x.cnt >= 3 ? "#ECFDF5" : "#F8FAFC",
    cornerRadius: "8px",
    action: { type: "message", label: x.s, text: x.s },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `🎯 ${x.s} ${String(x.n || "").split(" ")[0]} (${x.cnt}重共振)`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
          { type: "text", text: `$${fmtNum(x.px)} (${fmtSigned(x.chg, 1)}%)`, weight: "bold", size: "xs", color: Number(x.chg) >= 0 ? "#059669" : "#DC2626", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
        ],
      },
      { type: "text", text: (x.hits || []).join(" ｜ "), size: "xxs", color: "#047857", weight: "bold", margin: "xs", wrap: true },
      { type: "text", text: `買進區 ${x.buy} ｜ 目標 $${x.wt} (${fmtSigned(x.wu, 1)}%)`, size: "xxs", color: "#475569", margin: "xs", wrap: true },
    ],
  }));

  return {
    type: "flex",
    altText: `🎯 美股多維共振精選（共 ${list.length} 檔｜點擊直開美股診股卡）`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#064E3B",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🎯 美股多維共振精選（極致降噪）", color: "#6EE7B7", weight: "bold", size: "md" },
          { type: "text", text: "黃金擊球 × 黑馬2.0 × AI形態 × 機構放量 × 3M打折（點任一列開卡）", color: "#D1FAE5", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
    },
  };
}

function buildUsSympathyFlex(usIdx, quickReply) {
  const symp = usIdx.sympathy || {};
  const list = (symp.items || []).slice(0, 6);
  if (!list.length) {
    return {
      type: "text",
      text: "⚡ 昨夜美股 80 檔核心池波動平穩，無顯著劇震異動標的。",
      quickReply,
    };
  }
  const bubbles = list.map((x) => {
    const isUp = x.dir === "up";
    const hdrBg = isUp ? "#065F46" : "#7F1D1D";
    const twBtns = (x.tw || []).slice(0, 4).map((t) => ({
      type: "button",
      style: "secondary",
      height: "sm",
      flex: 1,
      action: { type: "message", label: `${t.c} ${t.n}`.slice(0, 12), text: t.c },
    }));
    const footerRows = [];
    for (let i = 0; i < twBtns.length; i += 2) {
      footerRows.push({ type: "box", layout: "horizontal", spacing: "xs", margin: i === 0 ? "none" : "xs", contents: twBtns.slice(i, i + 2) });
    }
    footerRows.push({
      type: "button",
      style: "primary",
      color: isUp ? "#059669" : "#DC2626",
      height: "sm",
      margin: "xs",
      action: { type: "message", label: `🔍 開啟 ${x.s} 美股診股卡`, text: x.s },
    });

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: hdrBg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: `${x.tag} ｜ 🇺🇸 ${x.s}`, color: "#FDE68A", weight: "bold", size: "xs" },
          { type: "text", text: `${x.n}  $${fmtNum(x.px)} (${fmtSigned(x.chg, 2)}%)`, color: "#FFFFFF", weight: "bold", size: "md", margin: "xs", wrap: true },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          _kvRow("20日量比 RVOL", `${fmtNum(x.rv, 2)}x`),
          _kvRow("同陣營美股同業", x.peers || "--", "#334155", false),
          { type: "separator", margin: "sm" },
          { type: "text", text: "🇹🇼 台股開盤必看連動夥伴（點擊直接開台股診股卡）", size: "xxs", weight: "bold", color: "#0369A1", margin: "sm", wrap: true },
        ],
      },
      footer: { type: "box", layout: "vertical", paddingAll: "10px", contents: footerRows },
    };
  });

  return {
    type: "flex",
    altText: `⚡ 美股龍頭劇震 ➔ 台股連動快篩（共 ${list.length} 檔｜左右滑動查看）`,
    quickReply,
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildUsWinrateFlex(usIdx, quickReply) {
  const wr = usIdx.winrate || {};
  const list = wr.summary || [];
  if (!list.length) {
    return {
      type: "text",
      text: "🏆 美股勝率記分板剛啟動，尚無足夠歷史結算紀錄。",
      quickReply,
    };
  }
  const rows = list.map((s, i) => {
    const liveStr = s.live?.n ? `即時勝率 ${s.live.wr}% (均 ${fmtSigned(s.live.avg, 2)}%)` : "累積中";
    const d5Str = s.d5?.n ? `5日 ${s.d5.wr}% (${fmtSigned(s.d5.avg, 1)}%)` : "5日 累積中";
    const d20Str = s.d20?.n ? `20日 ${s.d20.wr}% (${fmtSigned(s.d20.avg, 1)}%)` : "20日 累積中";
    const recStr = (s.recent || []).map((r) => `${r.s}(${fmtSigned(r.r, 1)}%)`).join("、") || "--";
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "9px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: s.label, weight: "bold", size: "xs", color: "#0F172A", flex: 6 },
            { type: "text", text: `追蹤 ${s.total} 筆`, size: "xxs", color: "#64748B", align: "end", flex: 4 },
          ],
        },
        { type: "text", text: `📊 ${liveStr}`, size: "xxs", weight: "bold", color: "#0369A1", margin: "xs" },
        { type: "text", text: `⏱️ ${d5Str} ｜ ${d20Str}`, size: "xxs", color: "#475569", margin: "xs" },
        { type: "text", text: `近期追蹤：${recStr}`, size: "xxs", color: "#64748B", margin: "xs", wrap: true },
      ],
    };
  });

  return {
    type: "flex",
    altText: `🏆 美股 HQ 四大策略推薦勝率記分板（累積 ${wr.total_entries || 0} 筆）`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E1B4B",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🏆 美股 HQ 推薦勝率記分板", color: "#FDE68A", weight: "bold", size: "md" },
          { type: "text", text: `自動記帳追蹤 5/10/20 日真實績效｜共 ${wr.total_entries || 0} 筆｜${wr.updated_at || "--"}`, color: "#C4B5FD", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
    },
  };
}

module.exports = {
  loadUsIndex,
  isUsTickerQuery,
  parseUsVsIntent,
  fetchLiveUsYahooQuote,
  buildUsStockFlex,
  buildUsMarketFlex,
  buildUsGoldenPitchFlex,
  buildUsWhalesFlex,
  buildUsEarningsFlex,
  buildUsInsidersFlex,
  buildUsSqueezeFlex,
  buildUsPatternRadarFlex,
  buildUsPkFlex,
  buildUsResonanceFlex,
  buildUsSympathyFlex,
  buildUsWinrateFlex,
};
