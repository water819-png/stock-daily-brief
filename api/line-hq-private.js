const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  parseEtfIntent,
  parseStockEtfHolderIntent,
  fetchEtfHoldings,
  fetchEtfDividends,
  fetchStockEtfHolders,
  buildEtfHoldingsFlex,
  buildEtfDividendFlex,
  buildStockEtfHoldersFlex,
  buildEtfQuickButtonsRow,
} = require("../lib/etf-info");
const {
  parseRoleInput,
  grantRole,
  revokeRole,
  listMembers,
  createLicense,
  buildMemberListFlex,
} = require("../lib/member-auth");
const {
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
} = require("../lib/us-hq-bot");
const { buildUsTwLinkageFlex } = require("../lib/us-tw-linkage");
const { parseWhyMoverIntent, buildWhyMoverFlex } = require("../lib/stock-why-mover");
const { getStockSblInsiderLines, buildSblSqueezeFlex, buildInsiderFlex } = require("../lib/sbl-insider-bot");
const {
  extractFirstUrl,
  extractAndVerifySource,
  listGuruTracksWithLivePerf,
  buildGuruAlchemyFlex,
  buildGuruLeaderboardFlex,
  buildInstOutlookFlex,
} = require("../lib/guru-alchemist");

function loadInstOutlook() {
  try {
    const p = path.join(process.cwd(), "data", "institutional_outlook.json");
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  return { top_themes: [] };
}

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
  const mStr = String(market || "");
  const suffixes = mStr.includes("櫃") ? [".TWO", ".TW"] : [".TW", ".TWO"];
  for (const suffix of suffixes) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code + suffix)}?range=1d&interval=5m`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const meta = data?.chart?.result?.[0]?.meta;
      if (!meta || !meta.regularMarketPrice) continue;
      const price = Number(meta.regularMarketPrice);
      const prev = Number(meta.chartPreviousClose || meta.previousClose || price);
      const chgPct = prev > 0 ? ((price - prev) / prev) * 100 : 0;
      return {
        price: Math.round(price * 100) / 100,
        chgPct: Math.round(chgPct * 100) / 100,
        dayHigh: meta.regularMarketDayHigh ? Math.round(Number(meta.regularMarketDayHigh) * 100) / 100 : null,
        dayLow: meta.regularMarketDayLow ? Math.round(Number(meta.regularMarketDayLow) * 100) / 100 : null,
        volLots: meta.regularMarketVolume ? Math.round(Number(meta.regularMarketVolume) / 1000) : null,
        shortName: meta.shortName || meta.longName || "",
        marketLabel: suffix === ".TWO" ? "上櫃" : "上市",
        isLive: true,
      };
    } catch (_) {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function quickReplyItems() {
  return {
    items: [
      { type: "action", action: { type: "message", label: "🌅 今日早報", text: "早報" } },
      { type: "action", action: { type: "message", label: "📊 大盤戰情", text: "大盤" } },
      { type: "action", action: { type: "message", label: "🌊 資金流向", text: "資金流向" } },
      { type: "action", action: { type: "message", label: "🎯 主動ETF", text: "主動ETF" } },
      { type: "action", action: { type: "message", label: "🐋 大戶籌碼", text: "大戶籌碼" } },
      { type: "action", action: { type: "message", label: "🔥 營收爆發", text: "營收爆發" } },
      { type: "action", action: { type: "message", label: "📅 近期焦點", text: "近期焦點" } },
      { type: "action", action: { type: "message", label: "🏆 總部 TOP5", text: "TOP5" } },
      { type: "action", action: { type: "message", label: "🐴 黑馬雷達", text: "黑馬" } },
      { type: "action", action: { type: "message", label: "🧈 吃豆腐前哨", text: "吃豆腐" } },
      { type: "action", action: { type: "message", label: "💎 CB雷達", text: "CB" } },
      { type: "action", action: { type: "message", label: "🎯 CBAS", text: "CBAS" } },
      { type: "action", action: { type: "message", label: "⚡ 快勢背離", text: "背離" } },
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
  const headerBg = s.st >= 4.5 ? "#0F172A" : s.st >= 3.5 ? "#1E3A5F" : "#334155";
  const stars = s.st > 0 ? `${"★".repeat(Math.round(s.st))} ${s.st.toFixed(1)}星 (${s.sc}分)` : "ETF / 追蹤標的";

  const bodyContents = [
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

  if (s.pe || s.yd || s.yoy) {
    bodyContents.push({
      type: "text",
      text: `PE ${s.pe || "--"}x ｜ 殖利率 ${s.yd || "--"}% ｜ 月營收 YoY ${fmtSigned(s.yoy, "%")}`,
      size: "xs",
      color: "#475569",
      margin: "sm",
      wrap: true,
    });
  } else if (live && (live.dayHigh || live.volLots)) {
    bodyContents.push({
      type: "text",
      text: `當日高/低：${live.dayHigh || "--"} / ${live.dayLow || "--"} 元 ｜ 成交量：${(live.volLots || 0).toLocaleString("en-US")} 張`,
      size: "xs",
      color: "#475569",
      margin: "sm",
      wrap: true,
    });
  }

  // 若該股正處於官方「處置中（關禁閉）」或「注意股」，於價位區正上方亮出醒目橫幅
  const paInfo = loadPunishAttention().by_code?.[code];
  if (paInfo && paInfo.badge) {
    const isPun = paInfo.type === "punish";
    bodyContents.push({
      type: "box",
      layout: "vertical",
      backgroundColor: isPun ? "#FEF2F2" : "#FFFBEB",
      borderColor: isPun ? "#EF4444" : "#F59E0B",
      borderWidth: "1px",
      cornerRadius: "8px",
      paddingAll: "7px",
      margin: "md",
      action: { type: "message", label: "查看處置雷達", text: "處置股" },
      contents: [
        { type: "text", text: paInfo.badge, size: "xs", weight: "bold", color: isPun ? "#B91C1C" : "#B45309", wrap: true },
      ],
    });
  }

  // 若處於官方正式公告 ETF 換股調倉窗口，於價位區正上方顯示醒目橫幅（到期自動隱藏）
  const twTodayIso = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const activeReb = (s.er || []).filter((x) => !x.end_iso || twTodayIso <= x.end_iso);
  if (activeReb.length > 0) {
    for (const rb of activeReb) {
      const isDel = rb.act === "del";
      const dayNote = rb.days > 1 ? `分 ${rb.days} 日${isDel ? "出清" : "調倉"}` : "單日調倉";
      bodyContents.push({
        type: "box",
        layout: "vertical",
        margin: "md",
        paddingAll: "9px",
        backgroundColor: isDel ? "#FEF2F2" : "#EFF6FF",
        borderColor: isDel ? "#FCA5A5" : "#93C5FD",
        borderWidth: "1px",
        cornerRadius: "8px",
        contents: [
          {
            type: "text",
            text: isDel
              ? `🚨 官方換股賣壓警戒：${rb.etf} 正式剔除`
              : `📣 官方換股買盤中：${rb.etf} 正式納入`,
            size: "xs",
            weight: "bold",
            color: isDel ? "#B91C1C" : "#1D4ED8",
            wrap: true,
          },
          {
            type: "text",
            text: `調倉期 ${rb.start}～${rb.end}（${dayNote}）｜到期自動消失`,
            size: "xxs",
            color: isDel ? "#991B1B" : "#1E40AF",
            margin: "xs",
            wrap: true,
          },
        ],
      });
    }
  }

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

  if (s.ta || s.kd || (s.fm && s.fm.length)) {
    const taLines = [];
    if (s.ta?.tr) taLines.push(`趨勢：${s.ta.tr}`);
    if (s.ta?.kc) taLines.push(`關鍵K：${s.ta.kc}`);
    else if (s.ta?.df) taLines.push(`關鍵K防守：${s.ta.df} 元`);
    if (s.ta?.mc) taLines.push(`MACD：${s.ta.mc}`);
    if (s.kd && s.kd.k !== undefined) taLines.push(`KD(9,3,3)：K ${s.kd.k} / D ${s.kd.d}`);
    if (s.ta?.ma) taLines.push(`均線：${s.ta.ma}`);
    if (taLines.length > 0 || (s.fm && s.fm.length)) {
      bodyContents.push({ type: "separator", margin: "md" });
      bodyContents.push({
        type: "text",
        text: `📈 實戰技術結構 (技術分 ${s.ta?.sc ?? "--"}/100)`,
        size: "xs",
        weight: "bold",
        color: "#7C3AED",
        margin: "md",
      });
      if (s.fm && s.fm.length) {
        const isBearFm = s.fm.some((t) => t.includes("🚨") || t.includes("💀") || t.includes("頂背離") || t.includes("死亡交叉"));
        bodyContents.push({
          type: "box",
          layout: "vertical",
          margin: "xs",
          paddingAll: "7px",
          backgroundColor: isBearFm ? "#FEF2F2" : "#ECFDF5",
          borderColor: isBearFm ? "#FCA5A5" : "#6EE7B7",
          borderWidth: "1px",
          cornerRadius: "6px",
          contents: [
            {
              type: "text",
              text: `⚡ 快勢盤訊號：${s.fm.join("\n")}`,
              size: "xxs",
              weight: "bold",
              color: isBearFm ? "#B91C1C" : "#047857",
              wrap: true,
            },
          ],
        });
      }
      if (s.ta && s.ta.kp) {
        taLines.push(`🕯️ K線力量：${s.ta.kp}`);
      }
      if (taLines.length > 0) {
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
  }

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
    for (const extraLine of getStockSblInsiderLines(code)) {
      chipLines.push(extraLine);
    }
    bodyContents.push({
      type: "text",
      text: chipLines.join("\n"),
      size: "xs",
      color: "#334155",
      margin: "xs",
      wrap: true,
    });
  }

  if (s.w && s.w.w4 !== undefined) {
    const w = s.w;
    const dStr = w.d && w.d.length === 8 ? `${w.d.slice(4, 6)}/${w.d.slice(6, 8)}` : "";
    const wLines = [];
    const d4Str = w.d4 !== null && w.d4 !== undefined ? ` (週 ${w.d4 > 0 ? "+" : ""}${w.d4}%)` : "";
    const d10Str = w.d10 !== null && w.d10 !== undefined ? ` (週 ${w.d10 > 0 ? "+" : ""}${w.d10}%)` : "";
    const dhStr = w.dh !== null && w.dh !== undefined ? ` (週 ${w.dh > 0 ? "+" : ""}${Number(w.dh).toLocaleString("en-US")})` : "";
    wLines.push(`400張大戶：${w.w4}%${d4Str}`);
    wLines.push(`千張大戶：${w.w10}%${d10Str}`);
    wLines.push(`總股東人數：${Number(w.h || 0).toLocaleString("en-US")} 人${dhStr}`);
    if (w.r10 !== undefined) wLines.push(`散戶(1~10張)：${w.r10}%`);
    if (w.v) wLines.push(`籌碼診斷：${w.v}`);
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: `🐋 TDCC 集保大戶籌碼 (${dStr || "最新週報"})`,
      size: "xs",
      weight: "bold",
      color: "#0284C7",
      margin: "md",
    });
    bodyContents.push({
      type: "text",
      text: wLines.join("\n"),
      size: "xs",
      color: "#334155",
      margin: "xs",
      wrap: true,
    });
  }

  return {
    type: "flex",
    altText: `👑 HQ 專線｜${s.n}(${code}) ${price}元 (${fmtSigned(chg, "%")})｜${stars}`,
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
        contents: (() => {
          const etfRow = buildEtfQuickButtonsRow(code);
          if (etfRow) return [...bodyContents, etfRow];
          // 個股診股卡底部附上「💡 漲跌原因」＋「🏦 持有 ETF」雙快捷按鈕
          if (/^[1-9][0-9]{3,5}$/.test(String(code || ""))) {
            return [
              ...bodyContents,
              {
                type: "box",
                layout: "horizontal",
                spacing: "sm",
                margin: "md",
                contents: [
                  {
                    type: "button",
                    style: "primary",
                    color: "#4F46E5",
                    height: "sm",
                    flex: 1,
                    action: { type: "message", label: "💡 漲跌原因", text: `${code} 漲跌原因` },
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
            ];
          }
          return bodyContents;
        })(),
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "👑 魔球 HQ 總裁私人專線（內部實戰版）", size: "xxs", color: "#94A3B8", align: "center" },
        ],
      },
    },
  };
}

function buildTop3Flex(idx) {
  const picks = (idx.top3 || []).slice(0, 5);
  if (!picks.length) {
    return { type: "text", text: "今日尚未產出 HQ 總部 TOP 5，請於盤後更新。", quickReply: quickReplyItems() };
  }
  const rows = picks.map((p, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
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
    altText: `🏆 HQ 總部實戰 TOP ${picks.length} (${idx.trade_date})`,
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
          { type: "text", text: `🏆 HQ 總部精選 TOP ${picks.length} (實戰版)`, color: "#FDE68A", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選任一列直開診股卡`, color: "#CBD5E1", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildMarketFlex(idx) {
  const m = idx.market || {};
  const taiex = m.taiex || {};
  const inst = m.inst || {};
  const br = m.breadth || {};
  const breadthLine = br.total
    ? `🌡️ 盤面溫度：上漲 ${br.up} ｜ 平盤 ${br.flat} ｜ 下跌 ${br.down}（漲停 ${br.limit_up} / 跌停 ${br.limit_down}）`
    : null;
  const lines = [
    taiex.close ? `加權指數：${taiex.close} (${taiex.change || ""})` : null,
    taiex.volume ? `成交值：${taiex.volume}` : null,
    breadthLine,
    inst.foreign ? `外資：${inst.foreign} ｜ 投信：${inst.trust || "--"}` : null,
    m.cash_level ? `🎯 總部建議現金水位：${m.cash_level}` : null,
    m.summary ? `\n${m.summary}` : null,
  ].filter(Boolean);

  return {
    type: "flex",
    altText: `📊 HQ 大盤戰情 (${m.date || idx.trade_date})`,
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
          { type: "text", text: `📊 HQ 大盤戰情 (${m.date || idx.trade_date})`, color: "#FFFFFF", weight: "bold", size: "md" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        contents: [
          ...buildActiveMajorEventBannerNodes(),
          ...buildActiveBellwetherBannerNodes(),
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
    return { type: "text", text: "目前尚無黑馬雷達快取資料。", quickReply: quickReplyItems() };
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
        ? [{ type: "text", text: `買點：${x.buy_zone || "--"} ｜ 停損：${x.stop_loss || "--"}`, size: "xxs", color: "#334155", margin: "xs", wrap: true }]
        : []),
    ],
  }));

  return {
    type: "flex",
    altText: `🐴 黑馬雷達 2.0 (${idx.trade_date})`,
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
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選任一列直開診股卡`, color: "#E9D5FF", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildCbFlex(idx) {
  const list = idx.cb_top || [];
  if (!list.length) return { type: "text", text: "尚無 CB 雷達快取資料。", quickReply: quickReplyItems() };
  const rows = list.map((x, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "10px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    action: { type: "message", label: `${x.stock_name}(${x.stock_code})`, text: String(x.stock_code) },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${i + 1}. ${x.cb_name} (${x.cb_code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 6 },
          { type: "text", text: `${x.cb_price} 元`, weight: "bold", size: "sm", color: "#0891B2", align: "end", flex: 4 },
        ],
      },
      {
        type: "text",
        text: `成交 ${x.cb_lots} 張 ｜ 母股 ${x.stock_name}(${x.stock_code}) ${fmtSigned(x.stock_chg_pct, "%")} ｜ 雷達分 ${x.radar_score}`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      },
    ],
  }));

  return {
    type: "flex",
    altText: `💎 CB 黃金攻守區 100~118元 (${idx.cb_date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0E7490",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "💎 CB 黃金攻守區 (100~118元)", color: "#ECFEFF", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.cb_date || idx.trade_date} ｜ 點選可查母股診股卡`, color: "#A5F3FC", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildEsbFlex(idx) {
  const list = idx.esb_top || [];
  if (!list.length) return { type: "text", text: "尚無興櫃雷達快取資料。", quickReply: quickReplyItems() };
  const rows = list.map((x, i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "10px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "8px",
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${i + 1}. ${x.name} (${x.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 5 },
          { type: "text", text: `${x.price} (${fmtSigned(x.chg, "%")})`, weight: "bold", size: "xs", color: x.chg >= 0 ? "#DC2626" : "#16A34A", align: "end", flex: 5 },
        ],
      },
      {
        type: "text",
        text: `成交額 ${x.turnover_wan} 萬 ｜ 官方 EPS ${x.eps || "--"} 元`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
      },
    ],
  }));

  return {
    type: "flex",
    altText: `🚀 興櫃爆量強勢榜 (${idx.esb_date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#92400E",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🚀 興櫃爆量強勢榜 TOP 5", color: "#FEF3C7", weight: "bold", size: "lg" },
          { type: "text", text: `TPEx 官方行情 ｜ 基準日：${idx.esb_date || idx.trade_date}`, color: "#FDE68A", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildTofuFlex(idx, showAll = false) {
  const list = idx.tofu_top || [];
  if (!list.length) return { type: "text", text: "尚無吃豆腐前哨資料。", quickReply: quickReplyItems() };

  const makeBubble = (slice, startIdx, titleText, subText, includeExpandBtn = false) => {
    const rows = slice.map((x, i) => ({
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
            { type: "text", text: `${startIdx + i + 1}. ${x.name} (${x.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 5 },
            { type: "text", text: `${x.close} (${fmtSigned(x.chg, "%")})`, weight: "bold", size: "xs", color: x.chg >= 0 ? "#DC2626" : "#16A34A", align: "end", gravity: "center", flex: 5 },
          ],
        },
        {
          type: "text",
          text: `股本 ${x.cap_yi}億 ｜ 預估息 ${x.yield_pct}% ｜ 鎖定 ${x.etfs}`,
          size: "xxs",
          color: "#B45309",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
        {
          type: "text",
          text: `勝率評級：${x.win_badge}`,
          size: "xxs",
          color: "#334155",
          margin: "xs",
        },
      ],
    }));

    const bubble = {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#78350F",
        paddingAll: "14px",
        contents: [
          { type: "text", text: titleText, color: "#FEF3C7", weight: "bold", size: "md" },
          { type: "text", text: subText, color: "#FDE68A", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    };

    if (includeExpandBtn && list.length > 5) {
      bubble.footer = {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#B45309",
            height: "sm",
            action: { type: "message", label: `📋 展開完整 ${list.length} 檔吃豆腐前哨池`, text: "吃豆腐20" },
          },
        ],
      };
    }
    return bubble;
  };

  if (!showAll) {
    return {
      type: "flex",
      altText: `🧈 被動巨獸 ETF 吃豆腐前哨 TOP 5 (${idx.trade_date})`,
      quickReply: quickReplyItems(),
      contents: makeBubble(
        list.slice(0, 5),
        0,
        "🧈 被動巨獸 ETF 吃豆腐前哨 TOP 5",
        "被動巨獸換股前哨監控 ｜ 點選開診股卡",
        true
      ),
    };
  }

  // 完整 20 檔：分成 4 張左右滑動 Carousel（每張 5 檔，手機閱讀最舒適！）
  const bubbles = [];
  for (let start = 0; start < list.length; start += 5) {
    const end = Math.min(start + 5, list.length);
    bubbles.push(
      makeBubble(
        list.slice(start, end),
        start,
        `🧈 ETF 吃豆腐前哨 #${start + 1}～#${end} (共${list.length}檔)`,
        "左右滑動瀏覽全部 20 檔 ｜ 點選任一列直開診股卡",
        false
      )
    );
  }
  return {
    type: "flex",
    altText: `🧈 被動巨獸 ETF 吃豆腐前哨完整 ${list.length} 檔 (${idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function isTwIntradayHours() {
  const now = new Date();
  const twMs = now.getTime() + 8 * 3600 * 1000;
  const tw = new Date(twMs);
  const day = tw.getUTCDay(); // 1..5 Mon..Fri
  const mins = tw.getUTCHours() * 60 + tw.getUTCMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 && mins <= 13 * 60 + 35;
}

const INTRADAY_THEME_BASKETS = [
  { theme: "💡 CPO 矽光子／光通訊", stocks: [{ code: "6442", name: "光聖", m: "上市" }, { code: "3363", name: "上詮", m: "上櫃" }, { code: "4979", name: "華星光", m: "上櫃" }] },
  { theme: "🛰️ 低軌衛星／太空資料", stocks: [{ code: "2313", name: "華通", m: "上市" }, { code: "3491", name: "昇達科", m: "上櫃" }, { code: "3105", name: "穩懋", m: "上櫃" }] },
  { theme: "🔥 AI 伺服器與液冷散熱", stocks: [{ code: "3017", name: "奇鋐", m: "上市" }, { code: "3324", name: "雙鴻", m: "上櫃" }, { code: "6669", name: "緯穎", m: "上市" }] },
  { theme: "🧱 銅箔／玻纖布與載板", stocks: [{ code: "1802", name: "台玻", m: "上市" }, { code: "8358", name: "金居", m: "上櫃" }, { code: "3037", name: "欣興", m: "上市" }] },
  { theme: "🔬 探針卡／IC 測試介面", stocks: [{ code: "6223", name: "旺矽", m: "上櫃" }, { code: "6515", name: "穎崴", m: "上市" }, { code: "6510", name: "精測", m: "上櫃" }] },
  { theme: "🤖 機器人／自動化設備", stocks: [{ code: "4576", name: "大銀微", m: "上市" }, { code: "2464", name: "盟立", m: "上市" }, { code: "2049", name: "上銀", m: "上市" }] },
  { theme: "💾 記憶體與模組族群", stocks: [{ code: "8299", name: "群聯", m: "上櫃" }, { code: "3006", name: "晶豪科", m: "上市" }, { code: "3260", name: "威剛", m: "上櫃" }] },
  { theme: "⚙️ CoWoS／半導體設備", stocks: [{ code: "3131", name: "弘塑", m: "上櫃" }, { code: "3583", name: "辛耘", m: "上市" }, { code: "6187", name: "萬潤", m: "上櫃" }] },
  { theme: "🟢 PCB／CCL 銅箔基板", stocks: [{ code: "2383", name: "台光電", m: "上市" }, { code: "6274", name: "台燿", m: "上櫃" }, { code: "2368", name: "金像電", m: "上市" }] },
  { theme: "🧠 IC 設計／ASIC 矽智財", stocks: [{ code: "2454", name: "聯發科", m: "上市" }, { code: "3443", name: "創意", m: "上市" }, { code: "3661", name: "世芯-KY", m: "上市" }] },
  { theme: "🔌 重電／電力儲能", stocks: [{ code: "1519", name: "華城", m: "上市" }, { code: "1503", name: "士電", m: "上市" }, { code: "1513", name: "中興電", m: "上市" }] },
  { theme: "🚢 航運／貨櫃與航空", stocks: [{ code: "2603", name: "長榮", m: "上市" }, { code: "2609", name: "陽明", m: "上市" }, { code: "2618", name: "長榮航", m: "上市" }] },
  { theme: "🏦 金融／金控護盤", stocks: [{ code: "2881", name: "富邦金", m: "上市" }, { code: "2882", name: "國泰金", m: "上市" }, { code: "2891", name: "中信金", m: "上市" }] },
  { theme: "🏗️ 營建資產族群", stocks: [{ code: "2548", name: "華固", m: "上市" }, { code: "2597", name: "潤弘", m: "上市" }, { code: "2542", name: "興富發", m: "上市" }] },
  { theme: "🛡️ 資安／軟體雲端", stocks: [{ code: "6690", name: "安碁資訊", m: "上櫃" }, { code: "6752", name: "叡揚", m: "上櫃" }, { code: "5203", name: "訊連", m: "上市" }] },
  { theme: "🖥️ 工業電腦／邊緣AI", stocks: [{ code: "2395", name: "研華", m: "上市" }, { code: "6414", name: "樺漢", m: "上市" }, { code: "3088", name: "艾訊", m: "上櫃" }] },
  { theme: "🧬 生技醫療／新藥", stocks: [{ code: "6446", name: "藥華藥", m: "上市" }, { code: "4105", name: "東洋", m: "上櫃" }, { code: "1795", name: "美時", m: "上市" }] },
  { theme: "📡 網通／Wi-Fi 7", stocks: [{ code: "2345", name: "智邦", m: "上市" }, { code: "6285", name: "啟碁", m: "上市" }, { code: "5388", name: "中磊", m: "上市" }] },
];

async function buildMoneyFlowFlex(idx, forceIntraday = false) {
  const runLive = forceIntraday || isTwIntradayHours();
  if (runLive) {
    const scoreBasket = async (b) => {
      const qs = await Promise.all(
        b.stocks.map(async (st) => {
          const live = await fetchLiveYahooQuote(st.code, st.m);
          const p = live ? live.price : 0;
          const vl = live && live.volLots ? live.volLots : 0;
          const turnoverYi = p > 0 && vl > 0 ? (p * vl * 1000) / 1e8 : 0;
          return { ...st, chg: live ? live.chgPct : 0, price: p, turnoverYi, ok: Boolean(live) };
        })
      );
      const valid = qs.filter((x) => x.ok);
      const avg = valid.length ? Math.round((valid.reduce((a, x) => a + x.chg, 0) / valid.length) * 100) / 100 : 0;
      const totalTurnoverYi = Math.round(qs.reduce((a, x) => a + x.turnoverYi, 0) * 10) / 10;
      return { theme: b.theme, avg_chg: avg, turnover_yi: totalTurnoverYi, stocks: qs.sort((a, b2) => b2.chg - a.chg) };
    };
    const mid = Math.ceil(INTRADAY_THEME_BASKETS.length / 2);
    const s1 = await Promise.all(INTRADAY_THEME_BASKETS.slice(0, mid).map(scoreBasket));
    const s2 = await Promise.all(INTRADAY_THEME_BASKETS.slice(mid).map(scoreBasket));
    const scored = [...s1, ...s2];
    scored.sort((a, b) => b.avg_chg - a.avg_chg);

    const fmtValYi = (v) => (v >= 1 ? `${v.toFixed(1)}億` : v > 0 ? `${Math.round(v * 10000)}萬` : "--");

    const makeLiveRows = (list, isCold = false) =>
      list.map((th, i) => ({
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "sm",
        paddingAll: "10px",
        backgroundColor: "#F8FAFC",
        cornerRadius: "8px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: th.theme, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
              {
                type: "text",
                text: `${fmtSigned(th.avg_chg, "%")} ｜ ${fmtValYi(th.turnover_yi)}`,
                weight: "bold",
                size: "xxs",
                color: th.avg_chg >= 0 ? "#DC2626" : "#16A34A",
                align: "end",
                flex: 4,
                adjustMode: "shrink-to-fit",
              },
            ],
          },
          {
            type: "box",
            layout: "horizontal",
            margin: "xs",
            spacing: "xs",
            contents: (isCold ? [...th.stocks].reverse() : th.stocks).map((st) => ({
              type: "box",
              layout: "vertical",
              backgroundColor: st.chg >= 3 ? "#FEE2E2" : (st.chg <= -1.5 ? "#DCFCE7" : "#E2E8F0"),
              cornerRadius: "6px",
              paddingAll: "5px",
              action: { type: "message", label: st.name, text: st.code },
              contents: [
                { type: "text", text: st.name, size: "xxs", weight: "bold", color: "#0F172A", align: "center" },
                { type: "text", text: fmtSigned(st.chg, "%"), size: "xxs", weight: "bold", color: st.chg >= 0 ? "#DC2626" : "#16A34A", align: "center" },
              ],
            })),
          },
        ],
      }));

    const liveInBubble = {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0C4A6E",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "⚡ 盤中即時・資金流入 TOP 5", color: "#E0F2FE", weight: "bold", size: "lg" },
          { type: "text", text: "即時掃描 18 大族群 (含領頭成交值) ｜ 右滑看流出", color: "#7DD3FC", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: makeLiveRows(scored.slice(0, 5), false) },
    };

    const liveOutBubble = {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#14532D",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "❄️ 盤中即時・資金流出 TOP 4", color: "#DCFCE7", weight: "bold", size: "lg" },
          { type: "text", text: "18 大族群漲幅墊底／翻黑 (含成交值) ｜ 點個股看防守", color: "#86EFAC", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: makeLiveRows([...scored].reverse().slice(0, 4), true) },
    };

    return {
      type: "flex",
      altText: "⚡ 盤中即時資金流入與流出族群",
      quickReply: quickReplyItems(),
      contents: { type: "carousel", contents: [liveInBubble, liveOutBubble] },
    };
  }

  // 盤後模式：2 張輪播（卡片1：資金流入最強主流；卡片2：資金流出最弱勢撤退族群）
  const themes = idx.hot_themes || [];
  if (!themes.length) {
    return buildMoneyFlowFlex(idx, true);
  }
  const rows = themes.slice(0, 5).map((th, i) => {
    const pills = (th.stocks || []).slice(0, 3).map((st) => ({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEE2E2",
      cornerRadius: "6px",
      paddingAll: "5px",
      action: { type: "message", label: st.name, text: st.code },
      contents: [
        { type: "text", text: st.name, size: "xxs", weight: "bold", color: "#0F172A", align: "center" },
        { type: "text", text: st.chg || st.code, size: "xxs", weight: "bold", color: "#DC2626", align: "center" },
      ],
    }));
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "10px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: th.theme, weight: "bold", size: "xs", color: "#0F172A", flex: 7, wrap: true },
            { type: "text", text: `均 ${fmtSigned(th.avg_chg, "%")} (${th.limit_up}漲停)`, weight: "bold", size: "xxs", color: "#DC2626", align: "end", gravity: "center", flex: 5 },
          ],
        },
        ...(pills.length ? [{ type: "box", layout: "horizontal", margin: "xs", spacing: "xs", contents: pills }] : []),
      ],
    };
  });

  const inflowBubble = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#0C4A6E",
      paddingAll: "14px",
      contents: [
        { type: "text", text: "🌊 資金流入・盤面最強主流", color: "#E0F2FE", weight: "bold", size: "lg" },
        { type: "text", text: `基準日：${idx.hot_themes_date || idx.trade_date} ｜ 右滑看資金流出族群`, color: "#7DD3FC", size: "xxs", margin: "xs" },
      ],
    },
    body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: [
        {
          type: "button",
          style: "primary",
          color: "#0284C7",
          height: "sm",
          action: { type: "message", label: "⚡ 立即掃描盤中即時資金流向", text: "盤中資金流向" },
        },
      ],
    },
  };

  const coldThemes = idx.cold_themes || [];
  if (!coldThemes.length) {
    return {
      type: "flex",
      altText: `🌊 資金流向最強主流族群 (${idx.hot_themes_date || idx.trade_date})`,
      quickReply: quickReplyItems(),
      contents: inflowBubble,
    };
  }

  const coldRows = coldThemes.slice(0, 4).map((th, i) => {
    const pills = (th.stocks || []).slice(0, 3).map((st) => ({
      type: "box",
      layout: "vertical",
      backgroundColor: "#DCFCE7",
      cornerRadius: "6px",
      paddingAll: "5px",
      action: { type: "message", label: st.name, text: st.code },
      contents: [
        { type: "text", text: st.name, size: "xxs", weight: "bold", color: "#0F172A", align: "center" },
        { type: "text", text: st.chg || st.code, size: "xxs", weight: "bold", color: "#15803D", align: "center" },
      ],
    }));
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "10px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `📉 ${th.theme}`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, wrap: true },
            { type: "text", text: `均 ${fmtSigned(th.avg_chg, "%")} (${th.down_cnt}檔跌>2%)`, weight: "bold", size: "xxs", color: "#15803D", align: "end", gravity: "center", flex: 6 },
          ],
        },
        ...(pills.length ? [{ type: "box", layout: "horizontal", margin: "xs", spacing: "xs", contents: pills }] : []),
      ],
    };
  });

  const outflowBubble = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#14532D",
      paddingAll: "14px",
      contents: [
        { type: "text", text: "❄️ 資金流出・盤面弱勢撤退族群", color: "#DCFCE7", weight: "bold", size: "lg" },
        { type: "text", text: `基準日：${idx.trade_date} ｜ 避開提款區・點個股查防守`, color: "#86EFAC", size: "xxs", margin: "xs" },
      ],
    },
    body: { type: "box", layout: "vertical", paddingAll: "12px", contents: coldRows },
  };

  return {
    type: "flex",
    altText: `🌊 資金流入 ＆ ❄️ 資金流出族群 (${idx.hot_themes_date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: [inflowBubble, outflowBubble] },
  };
}

function buildActiveEtfFlex(idx) {
  const funds = idx.active_etf_moves || [];
  if (!funds.length) return { type: "text", text: "尚無四大主動式 ETF 調倉快取資料。", quickReply: quickReplyItems() };

  const makeStockRow = (arr, bgColor, textColor) => {
    const chunks = [];
    for (let i = 0; i < arr.length; i += 3) {
      chunks.push({
        type: "box",
        layout: "horizontal",
        margin: "xs",
        spacing: "xs",
        contents: arr.slice(i, i + 3).map((st) => ({
          type: "box",
          layout: "vertical",
          backgroundColor: bgColor,
          cornerRadius: "6px",
          paddingAll: "6px",
          action: { type: "message", label: `${st.name}(${st.code})`, text: String(st.code) },
          contents: [
            { type: "text", text: st.name, size: "xxs", weight: "bold", color: textColor, align: "center" },
            { type: "text", text: String(st.code), size: "xxs", color: "#64748B", align: "center" },
          ],
        })),
      });
    }
    return chunks;
  };

  const bubbles = funds.map((f) => {
    const body = [
      {
        type: "text",
        text: `規模 ${f.aum_yi}億 ｜ 持股 ${f.stock_wt}% ｜ 銀彈 ${f.cash_label}`,
        size: "xxs",
        color: "#475569",
        wrap: true,
      },
    ];

    if (f.new_adds && f.new_adds.length) {
      body.push({ type: "separator", margin: "md" });
      body.push({ type: "text", text: "🆕 新建倉（點選查即時）", size: "xs", weight: "bold", color: "#DC2626", margin: "sm" });
      body.push(...makeStockRow(f.new_adds, "#FEE2E2", "#991B1B"));
    }
    if (f.inc && f.inc.length) {
      body.push({ type: "separator", margin: "md" });
      body.push({ type: "text", text: "📈 主動加碼（點選查即時）", size: "xs", weight: "bold", color: "#059669", margin: "sm" });
      body.push(...makeStockRow(f.inc, "#DCFCE7", "#065F46"));
    }
    const sells = [...(f.liq || []).map((x) => `清倉:${x.name}`), ...(f.dec || []).map((x) => `減碼:${x.name}`)];
    if (sells.length) {
      body.push({ type: "separator", margin: "md" });
      body.push({ type: "text", text: `📉 調節：${sells.join("、")}`, size: "xxs", color: "#64748B", margin: "sm", wrap: true });
    }
    if ((!f.new_adds || !f.new_adds.length) && (!f.inc || !f.inc.length) && !sells.length) {
      body.push({ type: "text", text: "當日持股無顯著增減異動。", size: "xs", color: "#64748B", margin: "md" });
    }

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E1B4B",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `🎯 ${f.code} ${f.name}`, color: "#E0E7FF", weight: "bold", size: "md" },
          { type: "text", text: `基準日：${f.date || idx.trade_date} ｜ 左右滑動看 4 大主動 ETF`, color: "#A5B4FC", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: body },
    };
  });

  return {
    type: "flex",
    altText: `🎯 四大主動式 ETF 最新買賣明細 (${idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function buildRevenueGemsFlex(idx, showAll = false) {
  const list = (idx.revenue_gems || []).slice(0, 20);
  if (!list.length) return { type: "text", text: "尚無異常亮眼營收快取資料，請先於中控台更新系統 9。", quickReply: quickReplyItems() };

  const renderRows = (slice, startIdx) =>
    slice.map((g, i) => ({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "xs",
      paddingAll: showAll ? "8px" : "10px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      action: { type: "message", label: `${g.name}(${g.code})`, text: String(g.code) },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${startIdx + i + 1}. ${g.name} (${g.code})`, weight: "bold", size: showAll ? "xs" : "sm", color: "#0F172A", flex: 6 },
            { type: "text", text: g.badge || "🔥 爆發", weight: "bold", size: "xxs", color: "#DC2626", align: "end", gravity: "center", flex: 4 },
          ],
        },
        {
          type: "text",
          text: `MoM ${fmtSigned(g.mom, "%")} ｜ YoY ${fmtSigned(g.yoy, "%")} ｜ 單月 ${g.rev_yi}億`,
          size: "xxs",
          color: "#059669",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
        {
          type: "text",
          text: `PE ${g.pe > 0 ? g.pe + "x" : "--"} ｜ ${g.ind || ""}${g.is_new ? " ｜ 🆕 剛公布" : ""}`,
          size: "xxs",
          color: "#475569",
          margin: "xs",
        },
      ],
    }));

  if (showAll && list.length > 5) {
    const bgColors = ["#991B1B", "#7F1D1D", "#9A3412", "#7C2D12"];
    const bubbles = [];
    for (let start = 0; start < list.length; start += 5) {
      const chunk = list.slice(start, start + 5);
      const end = start + chunk.length;
      const pageNo = Math.floor(start / 5) + 1;
      const totalPages = Math.ceil(list.length / 5);
      bubbles.push({
        type: "bubble",
        size: "mega",
        header: {
          type: "box",
          layout: "vertical",
          backgroundColor: bgColors[(pageNo - 1) % bgColors.length],
          paddingAll: "14px",
          contents: [
            { type: "text", text: `🔥 營收爆發全榜 #${start + 1}～#${end} (${pageNo}/${totalPages})`, color: "#FEE2E2", weight: "bold", size: "md" },
            { type: "text", text: `月份：${idx.revenue_month || "--"} (已排除營建｜共 ${list.length} 檔) ｜ 點選開診股卡`, color: "#FECACA", size: "xxs", margin: "xs" },
          ],
        },
        body: { type: "box", layout: "vertical", paddingAll: "12px", contents: renderRows(chunk, start) },
      });
    }
    return {
      type: "flex",
      altText: `🔥 異常亮眼營收爆發完整 ${list.length} 檔 (${idx.revenue_month || idx.trade_date})`,
      quickReply: quickReplyItems(),
      contents: { type: "carousel", contents: bubbles },
    };
  }

  const showSlice = showAll ? list : list.slice(0, 6);
  const bodyItems = renderRows(showSlice, 0);
  if (!showAll && list.length > 6) {
    bodyItems.push({
      type: "button",
      style: "secondary",
      height: "sm",
      margin: "md",
      action: { type: "message", label: `📋 展開全部 ${list.length} 檔營收爆發`, text: "營收爆發20" },
    });
  }

  return {
    type: "flex",
    altText: `🔥 異常亮眼營收爆發榜 (${idx.revenue_month || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#991B1B",
        paddingAll: "14px",
        contents: [
          { type: "text", text: idx.revenue_has_new_today ? "🔥 今日剛公布・異常亮眼營收" : "🔥 實業異常亮眼營收爆發榜", color: "#FEE2E2", weight: "bold", size: "md" },
          { type: "text", text: `月份：${idx.revenue_month || "--"} (已排除營建｜共 ${list.length} 檔) ｜ 點選開診股卡`, color: "#FECACA", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: bodyItems },
    },
  };
}

function buildBuffettFlex(idx, showAll = false) {
  const list = (idx.buffett_picks || []).slice(0, 20);
  if (!list.length) {
    return {
      type: "text",
      text: "💎 尚無巴菲特價值護城河選股快取，請先於 HQ 更新系統 9 財報庫並重新打包索引。",
      quickReply: quickReplyItems(),
    };
  }

  const renderRows = (slice, startIdx) =>
    slice.map((b, i) => ({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "xs",
      paddingAll: showAll ? "8px" : "10px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      action: { type: "message", label: `${b.name}(${b.code})`, text: String(b.code) },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${startIdx + i + 1}. ${b.name} (${b.code})`, weight: "bold", size: showAll ? "xs" : "sm", color: "#0F172A", flex: 6 },
            { type: "text", text: `${b.close}元 (${fmtSigned(b.chg, "%")})`, weight: "bold", size: "xxs", color: b.chg >= 0 ? "#DC2626" : "#16A34A", align: "end", gravity: "center", flex: 4 },
          ],
        },
        {
          type: "text",
          text: `ROE ${b.roe}% ｜ PE ${b.pe}x ｜ 殖利率 ${b.yd}% ｜ 評分 ${b.score}`,
          size: "xxs",
          color: "#1D4ED8",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
        {
          type: "text",
          text: `累計營收 ${fmtSigned(b.cum_yoy, "%")} ｜ 距3M高 ${b.dd}% ｜ ${b.ind || ""}`,
          size: "xxs",
          color: "#475569",
          margin: "xs",
        },
      ],
    }));

  if (showAll && list.length > 5) {
    const bgColors = ["#1E3A8A", "#1E40AF", "#172554", "#0F172A"];
    const bubbles = [];
    for (let start = 0; start < list.length; start += 5) {
      const chunk = list.slice(start, start + 5);
      const end = start + chunk.length;
      const pageNo = Math.floor(start / 5) + 1;
      const totalPages = Math.ceil(list.length / 5);
      bubbles.push({
        type: "bubble",
        size: "mega",
        header: {
          type: "box",
          layout: "vertical",
          backgroundColor: bgColors[(pageNo - 1) % bgColors.length],
          paddingAll: "14px",
          contents: [
            { type: "text", text: `💎 巴菲特護城河 #${start + 1}～#${end} (${pageNo}/${totalPages})`, color: "#FDE68A", weight: "bold", size: "md" },
            { type: "text", text: `高ROE(PB/PE) × 低PE安全邊際 × 穩健配息 ｜ 點選開診股卡`, color: "#BFDBFE", size: "xxs", margin: "xs", wrap: true },
          ],
        },
        body: { type: "box", layout: "vertical", paddingAll: "12px", contents: renderRows(chunk, start) },
      });
    }
    return {
      type: "flex",
      altText: `💎 巴菲特價值護城河選股完整 ${list.length} 檔 (${idx.trade_date})`,
      quickReply: quickReplyItems(),
      contents: { type: "carousel", contents: bubbles },
    };
  }

  const showSlice = showAll ? list : list.slice(0, 5);
  const bodyItems = renderRows(showSlice, 0);
  if (!showAll && list.length > 5) {
    bodyItems.push({
      type: "button",
      style: "secondary",
      height: "sm",
      margin: "md",
      action: { type: "message", label: `📋 展開全部 ${list.length} 檔巴菲特選股`, text: "巴菲特20" },
    });
  }

  return {
    type: "flex",
    altText: `💎 巴菲特價值護城河選股 TOP ${showSlice.length} (${idx.trade_date})`,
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
          { type: "text", text: `💎 巴菲特護城河選股 TOP ${showSlice.length}`, color: "#FDE68A", weight: "bold", size: "lg" },
          { type: "text", text: `高ROE(PB/PE) × 低PE安全邊際 × 穩健配息 ｜ 共篩出 ${list.length} 檔`, color: "#BFDBFE", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: bodyItems },
    },
  };
}

function buildCalendarFlex(idx) {
  const evs = idx.calendar_events || [];
  if (!evs.length) return { type: "text", text: "尚無近期行事曆資料。", quickReply: quickReplyItems() };
  const rows = evs.slice(0, 7).map((e, i) => ({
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
          { type: "text", text: `${e.market === "美股" ? "🇺🇸" : "🇹🇼"} ${e.date}`, weight: "bold", size: "xs", color: e.market === "美股" ? "#1D4ED8" : "#B45309", flex: 6 },
          { type: "text", text: e.tag || "", size: "xxs", weight: "bold", color: "#7C3AED", align: "end", flex: 4 },
        ],
      },
      { type: "text", text: e.title, size: "xs", color: "#0F172A", weight: "bold", margin: "xs", wrap: true },
    ],
  }));

  return {
    type: "flex",
    altText: "📅 台美股近期重大焦點行事曆",
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#312E81",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "📅 台美股近期重大焦點行事曆", color: "#E0E7FF", weight: "bold", size: "lg" },
          { type: "text", text: "台美重磅財經日程 × 央行 FOMC × 法說 × ETF換股", color: "#C7D2FE", size: "xs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildPatternRadarFlex(idx, filterMode = "all") {
  const pr = idx.pattern_radar || {};
  let list = pr.signals || [];
  if (filterMode === "volume") list = list.filter((x) => x.category === "volume");
  else if (filterMode === "ma60") list = list.filter((x) => x.category === "ma60");
  list = list.slice(0, 8);
  if (!list.length) {
    const labelMap = { volume: "日K爆量起漲／下殺出量", ma60: "60分K MA60 回測／弱轉強", all: "盤後 AI 經典形態" };
    return {
      type: "text",
      text: `📐 目前無「${labelMap[filterMode] || "盤後形態"}」命中訊號，可輸入「形態」查看全部盤後訊號。`,
      quickReply: quickReplyItems(),
    };
  }

  const bubbles = list.map((s) => {
    const isBull = s.direction === "bull";
    return {
      type: "bubble",
      size: "mega",
      hero: {
        type: "image",
        url: `${s.chart_url}?v=${encodeURIComponent(pr.date || idx.trade_date || "1")}`,
        size: "full",
        aspectRatio: "16:9",
        aspectMode: "cover",
        action: { type: "message", label: `查 ${s.code}`, text: String(s.code) },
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
              { type: "text", text: `${s.code} ${s.name}`, weight: "bold", size: "md", color: "#0F172A", flex: 5 },
              {
                type: "text",
                text: `${s.tf_label}｜${s.status}`,
                weight: "bold",
                size: "xs",
                color: isBull ? "#059669" : "#DC2626",
                align: "end",
                gravity: "center",
                flex: 5,
              },
            ],
          },
          {
            type: "text",
            text: `${s.pattern_name}（信心 ${s.score} 分）`,
            size: "xs",
            weight: "bold",
            color: isBull ? "#047857" : "#B91C1C",
            margin: "xs",
          },
          {
            type: "text",
            text: `現價 ${s.price} ｜ 頸線 ${s.neckline} ｜ 測距 ${s.target_price} ｜ 防守 ${s.stop_price}`,
            size: "xxs",
            color: "#334155",
            weight: "bold",
            margin: "sm",
            wrap: true,
          },
          {
            type: "text",
            text: `${s.station} ｜ 量比 ${s.vol_ratio}x ｜ ${s.summary}`,
            size: "xxs",
            color: "#64748B",
            margin: "xs",
            wrap: true,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: { type: "message", label: `🔍 開啟 ${s.code} ${s.name} 完整診股卡`, text: String(s.code) },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `📐 盤後 AI 經典形態雷達 (${pr.date || idx.trade_date} 命中 ${list.length} 筆)`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function buildIpoLotteryFlex(idx) {
  const ipo = idx.ipo_lottery || {};
  const active = (ipo.active_items || []).slice(0, 8);
  const sum = ipo.summary || {};
  if (!active.length) {
    return {
      type: "text",
      text: "🎟️ 目前暫無進行中或即將開放之新股公開申購資料，請於 HQ 執行更新抽籤表後再查。",
      quickReply: quickReplyItems(),
    };
  }

  const rows = active.map((x, i) => {
    const isHot = Number(x.profit_twd || 0) >= 10000;
    const isPos = Number(x.profit_twd || 0) > 0;
    const pColor = isHot ? "#DC2626" : isPos ? "#047857" : "#475569";
    const tMark = x.is_tentative ? "(暫)" : "";
    const profitTxt =
      x.market_price > 0 && x.offer_price > 0
        ? `預估紅包 ${x.profit_twd >= 0 ? "+" : ""}${Number(x.profit_twd).toLocaleString()}元 (${x.roi_pct >= 0 ? "+" : ""}${x.roi_pct}%)`
        : "待定價 / 市價更新";
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "9px",
      backgroundColor: x.status === "open" ? "#FFFBEB" : "#F8FAFC",
      borderColor: x.status === "open" ? "#F59E0B" : "#E2E8F0",
      borderWidth: "1px",
      cornerRadius: "8px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${x.code} ${x.name}`, weight: "bold", size: "sm", color: "#0F172A", flex: 5 },
            { type: "text", text: `${x.verdict || ""}`, weight: "bold", size: "xxs", color: pColor, align: "end", gravity: "center", flex: 5 },
          ],
        },
        {
          type: "text",
          text: `${x.status_label} ｜ ${x.market_type} ｜ 申購 ${x.sub_period}`,
          size: "xxs",
          color: x.status === "open" ? "#B45309" : "#475569",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
        {
          type: "text",
          text: `承銷 ${x.offer_price || "--"}${tMark} vs 市價 ${x.market_price || "--"} ｜ ${profitTxt}`,
          size: "xxs",
          color: pColor,
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
        {
          type: "text",
          text: `抽籤 ${(x.draw_date || "--").slice(5)} ｜ 撥券 ${(x.allot_date || "--").slice(5)} ｜ 承銷 ${x.total_lots || 0} 張`,
          size: "xxs",
          color: "#64748B",
          margin: "xs",
        },
      ],
    };
  });

  return {
    type: "flex",
    altText: `🎟️ 新股公開申購紅包雷達 (申購中 ${sum.open_count || 0} 檔 / 即將開放 ${sum.upcoming_count || 0} 檔)`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#92400E",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🎟️ 新股公開申購抽籤雷達", color: "#FEF3C7", weight: "bold", size: "lg" },
          {
            type: "text",
            text: `🔥 申購中 ${sum.open_count || 0} 檔 ｜ ⏳ 即將開放 ${sum.upcoming_count || 0} 檔 ｜ 🧧 紅包 ${sum.hot_red_envelope_count || 0} 檔`,
            color: "#FDE68A",
            size: "xxs",
            margin: "xs",
            wrap: true,
          },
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
            text: `資料來源：TWSE 官方公開申購公告 (${ipo.date || idx.trade_date}) ｜ 紅包價差以最新市價估算`,
            size: "xxs",
            color: "#94A3B8",
            align: "center",
            wrap: true,
          },
        ],
      },
    },
  };
}

function buildTournamentFlex(idx) {
  const t = idx.tournament || {};
  const list = t.standings || [];
  if (!list.length) return { type: "text", text: "尚無千萬模擬倉戰績資料。", quickReply: quickReplyItems() };
  const rows = list.map((s, i) => ({
    type: "box",
    layout: "horizontal",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "8px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "6px",
    contents: [
      { type: "text", text: `#${i + 1} ${s.name}`, weight: "bold", size: "xs", color: "#0F172A", flex: 5 },
      { type: "text", text: `${(s.equity / 10000).toFixed(1)}萬 (${fmtSigned(s.ret, "%")})`, weight: "bold", size: "xs", color: s.ret >= 0 ? "#DC2626" : "#16A34A", align: "end", flex: 5 },
    ],
  }));

  return {
    type: "flex",
    altText: `💰 四大分析師千萬實盤模擬倉 (${t.data_date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#064E3B",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "💰 四大分析師 1,000 萬實盤模擬倉", color: "#A7F3D0", weight: "bold", size: "md" },
          { type: "text", text: t.is_waiting_start ? "⏳ 2026-12-01 收盤正式開賽（每人1,000萬待命）" : `結算日：${t.data_date || idx.trade_date}`, color: "#6EE7B7", size: "xs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
    },
  };
}

function buildWhaleFlex(idx) {
  const ws = idx.whale_summary || {};
  const dStr = ws.date && ws.date.length === 8 ? `${ws.date.slice(0, 4)}/${ws.date.slice(4, 6)}/${ws.date.slice(6, 8)}` : idx.trade_date;
  const pStr = ws.prev_date && ws.prev_date.length === 8 ? `${ws.prev_date.slice(4, 6)}/${ws.prev_date.slice(6, 8)}` : "";

  const makeListBubble = (title, sub, bg, titleCol, items, mode = "w400") => {
    const rows = (items || []).map((x, i) => {
      const mainDiff = mode === "w1000" ? Number(x.d10 || 0) : Number(x.d4 || 0);
      const mainBadge = mode === "w1000"
        ? `千張 ${mainDiff > 0 ? "+" : ""}${mainDiff.toFixed(2)}%`
        : `${mainDiff > 0 ? "+" : ""}${mainDiff.toFixed(2)}%`;
      const detailLine = mode === "w1000"
        ? `${x.ind || "台股"} ｜ 千張 ${x.w10}% ｜ 400張 ${x.d4 > 0 ? "+" : ""}${x.d4}% ｜ 股東 ${x.dh > 0 ? "+" : ""}${Number(x.dh || 0).toLocaleString("en-US")}`
        : `${x.ind || "台股"} ｜ 400張 ${x.w4}% ｜ 千張 ${x.w10}% (${x.d10 > 0 ? "+" : ""}${x.d10}%) ｜ 股東 ${x.dh > 0 ? "+" : ""}${Number(x.dh || 0).toLocaleString("en-US")}`;
      return {
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "sm",
        paddingAll: "9px",
        backgroundColor: "#F8FAFC",
        cornerRadius: "8px",
        action: { type: "message", label: x.code, text: x.code },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${i + 1}. ${x.name} (${x.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
              { type: "text", text: mainBadge, weight: "bold", size: "sm", color: mainDiff >= 0 ? "#DC2626" : "#059669", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
            ],
          },
          {
            type: "text",
            text: detailLine,
            size: "xxs",
            color: "#475569",
            margin: "xs",
            wrap: true,
          },
        ],
      };
    });
    if (!rows.length) {
      rows.push({ type: "text", text: "尚無集保週變化資料", size: "xs", color: "#64748B" });
    }
    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "md" },
          { type: "text", text: sub, color: "#CBD5E1", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
    };
  };

  const secRows = (ws.sectors || []).slice(0, 5).map((s, i) => {
    const pills = (s.leaders || []).slice(0, 3).map((l) => ({
      type: "box",
      layout: "vertical",
      backgroundColor: l.d4 >= 0 ? "#FEE2E2" : "#DCFCE7",
      cornerRadius: "6px",
      paddingAll: "5px",
      action: { type: "message", label: l.name, text: l.code },
      contents: [
        { type: "text", text: l.name, size: "xxs", weight: "bold", color: "#0F172A", align: "center" },
        { type: "text", text: `${l.d4 > 0 ? "+" : ""}${l.d4}%`, size: "xxs", weight: "bold", color: l.d4 >= 0 ? "#DC2626" : "#15803D", align: "center" },
      ],
    }));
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
            { type: "text", text: `${s.ind} (${s.cnt}檔)`, size: "xs", weight: "bold", color: "#0F172A", flex: 6 },
            { type: "text", text: `均 ${s.d4 > 0 ? "+" : ""}${s.d4}%`, size: "xs", weight: "bold", color: s.d4 >= 0 ? "#DC2626" : "#059669", align: "end", flex: 4 },
          ],
        },
        ...(pills.length ? [{ type: "box", layout: "horizontal", margin: "xs", spacing: "xs", contents: pills }] : []),
      ],
    };
  });

  const bubbles = [
    makeListBubble("🔥 >400張大戶急增 TOP 5", `TDCC ${dStr}${pStr ? ` vs ${pStr}` : ""}｜點個股看診股卡`, "#0C4A6E", "#7DD3FC", ws.top_w400, "w400"),
    makeListBubble("🐋 千張大戶急增 TOP 5", `TDCC ${dStr}｜右上為千張大戶週增幅`, "#1E1B4B", "#C4B5FD", ws.top_w1000, "w1000"),
    makeListBubble("🚨 大戶狂倒避雷 TOP 5", `TDCC ${dStr}｜已自動排除減資/增資換股異動`, "#7F1D1D", "#FCA5A5", ws.top_dump, "w400"),
    {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#064E3B",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🌊 類股大戶增持 ＆ 領頭股", color: "#6EE7B7", weight: "bold", size: "md" },
          { type: "text", text: `TDCC ${dStr}｜點選領頭股直開診股卡`, color: "#A7F3D0", size: "xxs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "11px",
        contents: secRows.length ? secRows : [{ type: "text", text: "尚無類股大戶資料", size: "xs", color: "#64748B" }],
      },
    },
  ];

  return {
    type: "flex",
    altText: `🐋 TDCC 集保大戶籌碼異動 (${dStr})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function buildCbasFlex(idx) {
  const list = idx.cbas_top || [];
  if (!list.length) {
    return { type: "text", text: "尚無元大 CBAS 狙擊池資料。", quickReply: quickReplyItems() };
  }
  const makeCard = (title, sub, bg, items, offset) => {
    const rows = items.map((x, i) => {
      const trigStr = (x.triggers || []).join(" · ");
      const warnStr = (x.warnings || []).length ? ` ｜ ${x.warnings[0]}` : "";
      const premK = x.prem_ntd ? `${(Number(x.prem_ntd) / 1000).toFixed(1)}萬` : "--";
      return {
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "sm",
        paddingAll: "9px",
        backgroundColor: "#F8FAFC",
        cornerRadius: "8px",
        action: { type: "message", label: x.stock_code, text: x.stock_code },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${offset + i + 1}. ${x.cb_name} (${x.cb_code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
              { type: "text", text: `${x.score}分 · ${x.cb_price}元`, weight: "bold", size: "xs", color: "#B45309", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
            ],
          },
          {
            type: "text",
            text: `權利金約 ${premK} (${x.lev}x) ｜ 賣回 ${x.put_date || "--"} ｜ 母股 ${x.stock_name} ${fmtSigned(x.stock_chg, "%")}`,
            size: "xxs",
            color: "#334155",
            margin: "xs",
            wrap: true,
          },
          ...(trigStr || warnStr ? [{
            type: "text",
            text: `${trigStr}${warnStr}`,
            size: "xxs",
            weight: "bold",
            color: warnStr ? "#DC2626" : "#0369A1",
            margin: "xs",
            wrap: true,
          }] : []),
        ],
      };
    });
    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: "#FEF3C7", weight: "bold", size: "md" },
          { type: "text", text: sub, color: "#CBD5E1", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
    };
  };

  const dt = idx.cbas_date || idx.cb_date || idx.trade_date;
  const cnt = idx.cbas_pool_count || 49;
  const bubbles = [
    makeCard(`🎯 元大 CBAS 狙擊 TOP 5`, `可買池 ${cnt} 檔 (${dt}) ｜ 點選查母股診股卡`, "#1E3A8A", list.slice(0, 5), 0),
  ];
  if (list.length > 5) {
    bubbles.push(makeCard(`🎯 元大 CBAS 觀察 #6～#10`, `5維評分：性價比＋突破＋主流＋籌碼＋營收`, "#312E81", list.slice(5, 10), 5));
  }
  return {
    type: "flex",
    altText: `🎯 元大 CBAS 狙擊 TOP ${list.length} (${dt})`,
    quickReply: quickReplyItems(),
    contents: bubbles.length > 1 ? { type: "carousel", contents: bubbles } : bubbles[0],
  };
}

function buildMorningFlex(idx) {
  const mb = idx.morning_brief || {};
  if (!mb.date && !(mb.headlines || []).length) {
    return { type: "text", text: "尚無最新 VIP 開盤早報資料。", quickReply: quickReplyItems() };
  }
  const c1Body = [...buildActiveMajorEventBannerNodes()];
  if (mb.theme) {
    c1Body.push({ type: "text", text: mb.theme, size: "xs", weight: "bold", color: "#0F172A", wrap: true });
  }
  const usRows = (mb.us_rows || []).slice(0, 6);
  if (usRows.length) {
    c1Body.push({ type: "separator", margin: "md" });
    c1Body.push({ type: "text", text: "🌐 昨夜美股 ＆ 全球多空溫度計", size: "xs", weight: "bold", color: "#1E40AF", margin: "md" });
    for (const r of usRows) {
      c1Body.push({
        type: "text",
        text: `• ${r.k}：${r.v}`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    }
  }
  const heads = (mb.headlines || []).slice(0, 4);
  if (heads.length) {
    c1Body.push({ type: "separator", margin: "md" });
    c1Body.push({ type: "text", text: "📰 今日核心頭條", size: "xs", weight: "bold", color: "#B45309", margin: "md" });
    heads.forEach((h, i) => {
      c1Body.push({ type: "text", text: `${i + 1}. ${h}`, size: "xxs", color: "#334155", margin: "xs", wrap: true });
    });
  }

  const card1 = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#92400E",
      paddingAll: "13px",
      contents: [
        { type: "text", text: `🌅 VIP 開盤早報 (${mb.date || idx.trade_date})`, color: "#FEF3C7", weight: "bold", size: "md" },
        { type: "text", text: "美股收盤與今日焦點 ｜ 右滑看開盤防線與融資雷達", color: "#FDE68A", size: "xxs", margin: "xs" },
      ],
    },
    body: { type: "box", layout: "vertical", paddingAll: "12px", contents: c1Body },
  };

  const c2Body = [];
  if (mb.discipline) {
    c2Body.push({
      type: "box",
      layout: "vertical",
      paddingAll: "9px",
      backgroundColor: "#FEF3C7",
      cornerRadius: "8px",
      contents: [
        { type: "text", text: "🛡️ 今日開盤最重要紀律", size: "xs", weight: "bold", color: "#92400E" },
        { type: "text", text: mb.discipline, size: "xxs", color: "#78350F", margin: "xs", wrap: true },
      ],
    });
  }
  if (mb.margin_traps) {
    c2Body.push({
      type: "box",
      layout: "vertical",
      margin: "md",
      paddingAll: "9px",
      backgroundColor: "#FEF2F2",
      cornerRadius: "8px",
      contents: [
        { type: "text", text: "🚨 融資接刀雷區（融資大增＋法人大賣）", size: "xs", weight: "bold", color: "#B91C1C" },
        { type: "text", text: mb.margin_traps, size: "xxs", color: "#7F1D1D", margin: "xs", wrap: true },
      ],
    });
  }
  if (mb.margin_cleans) {
    c2Body.push({
      type: "box",
      layout: "vertical",
      margin: "md",
      paddingAll: "9px",
      backgroundColor: "#ECFDF5",
      cornerRadius: "8px",
      contents: [
        { type: "text", text: "💎 籌碼洗淨黃金股（融資大減＋法人承接）", size: "xs", weight: "bold", color: "#047857" },
        { type: "text", text: mb.margin_cleans, size: "xxs", color: "#065F46", margin: "xs", wrap: true },
      ],
    });
  }

  const bubbles = [card1];
  if (c2Body.length) {
    bubbles.push({
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E3A8A",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🛡️ 開盤紀律 ＆ 昨晚融資雷達", color: "#DBEAFE", weight: "bold", size: "md" },
          { type: "text", text: `總裁專線限定 (${mb.date || idx.trade_date})`, color: "#93C5FD", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: c2Body },
    });
  }

  return {
    type: "flex",
    altText: `🌅 VIP 開盤前瞻早報 (${mb.date || idx.trade_date})`,
    quickReply: quickReplyItems(),
    contents: bubbles.length > 1 ? { type: "carousel", contents: bubbles } : card1,
  };
}

function buildFastMovesFlex(idx) {
  const fm = idx.fast_moves || {};
  const dt = fm.date || idx.trade_date;
  const makeCard = (title, sub, bg, titleCol, items, isBear) => {
    const rows = (items || []).slice(0, 5).map((x, i) => ({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "9px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      action: { type: "message", label: x.code, text: x.code },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${i + 1}. ${x.name} (${x.code})`, weight: "bold", size: "sm", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
            { type: "text", text: `${x.close} (${fmtSigned(x.chg, "%")})`, weight: "bold", size: "xs", color: x.chg >= 0 ? "#DC2626" : "#059669", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
          ],
        },
        {
          type: "text",
          text: `K ${x.k} / D ${x.d} ｜ DIF ${x.dif}`,
          size: "xxs",
          color: "#475569",
          margin: "xs",
        },
        ...(x.sig ? [{
          type: "text",
          text: x.sig,
          size: "xxs",
          weight: "bold",
          color: isBear ? "#B91C1C" : "#047857",
          margin: "xs",
          wrap: true,
        }] : []),
      ],
    }));
    if (!rows.length) {
      rows.push({ type: "text", text: "今日掃描池中暫無符合標的", size: "xs", color: "#64748B" });
    }
    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "md" },
          { type: "text", text: sub, color: "#CBD5E1", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
    };
  };

  const bubbles = [
    makeCard("🌟 多方快勢：KD 波段底背離", `掃描 ${fm.scanned || 0} 檔 (${dt})｜股價破底但KD墊高`, "#065F46", "#A7F3D0", fm.kd_bull, false),
    makeCard("🔥 多方快勢：MACD 零軸上金叉", `掃描 ${fm.scanned || 0} 檔 (${dt})｜主升段加速訊號`, "#1E3A8A", "#BFDBFE", fm.macd_bull, false),
    makeCard("🚨 空方警戒：KD 波段頂背離", `掃描 ${fm.scanned || 0} 檔 (${dt})｜股價創高但KD轉弱`, "#7F1D1D", "#FECACA", fm.kd_bear, true),
    makeCard("💀 空方警戒：MACD 零軸下死叉", `掃描 ${fm.scanned || 0} 檔 (${dt})｜弱勢加速下殺防範`, "#450A0A", "#FCA5A5", fm.macd_bear, true),
  ];

  return {
    type: "flex",
    altText: `⚡ 快勢盤訊號雷達：KD 頂底背離 ＆ MACD 零軸交叉 (${dt})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

const TW50_CONSTITUENTS = [
  { code: "2330", name: "台積電", lots: 25932365 }, { code: "2454", name: "聯發科", lots: 1604924 }, { code: "2317", name: "鴻海", lots: 14075746 },
  { code: "2308", name: "台達電", lots: 2597543 }, { code: "3711", name: "日月光投控", lots: 4494535 }, { code: "2383", name: "台光電", lots: 358321 },
  { code: "2881", name: "富邦金", lots: 14007365 }, { code: "2891", name: "中信金", lots: 19675933 }, { code: "1303", name: "南亞", lots: 7930822 },
  { code: "2303", name: "聯電", lots: 12569520 }, { code: "2382", name: "廣達", lots: 4107627 }, { code: "2882", name: "國泰金", lots: 14669210 },
  { code: "2412", name: "中華電", lots: 7757447 }, { code: "2345", name: "智邦", lots: 561118 }, { code: "3017", name: "奇鋐", lots: 395449 },
  { code: "3231", name: "緯創", lots: 3429842 }, { code: "6669", name: "緯穎", lots: 584779 }, { code: "2360", name: "致茂", lots: 425246 },
  { code: "2884", name: "玉山金", lots: 17723510 }, { code: "2886", name: "兆豐金", lots: 14833378 }, { code: "2885", name: "元大金", lots: 14110832 },
  { code: "3037", name: "欣興", lots: 1644236 }, { code: "2357", name: "華碩", lots: 742760 }, { code: "2301", name: "光寶科", lots: 2276108 },
  { code: "2892", name: "第一金", lots: 14379469 }, { code: "2880", name: "華南金", lots: 14056135 }, { code: "2890", name: "永豐金", lots: 15422169 },
  { code: "2887", name: "台新新光金", lots: 25115062 }, { code: "2883", name: "凱基金", lots: 16974612 }, { code: "5880", name: "合庫金", lots: 16072960 },
  { code: "1216", name: "統一", lots: 5682015 }, { code: "2603", name: "長榮", lots: 2165043 }, { code: "3008", name: "大立光", lots: 131618 },
  { code: "3045", name: "台灣大", lots: 3763015 }, { code: "4904", name: "遠傳", lots: 3607705 }, { code: "2327", name: "國巨*", lots: 2063128 },
  { code: "2368", name: "金像電", lots: 532451 }, { code: "3653", name: "健策", lots: 147204 }, { code: "3443", name: "創意", lots: 134012 },
  { code: "2408", name: "南亞科", lots: 3450206 }, { code: "2344", name: "華邦電", lots: 4720491 }, { code: "3665", name: "貿聯-KY", lots: 199578 },
  { code: "4958", name: "臻鼎-KY", lots: 1135510 }, { code: "8046", name: "南電", lots: 646165 }, { code: "6505", name: "台塑化", lots: 9525960 },
  { code: "1301", name: "台塑", lots: 6365741 }, { code: "2395", name: "研華", lots: 869736 }, { code: "6446", name: "藥華藥", lots: 422480 },
  { code: "2379", name: "瑞昱", lots: 515513 }, { code: "3034", name: "聯詠", lots: 611511 },
];

async function fetchFastTwQuote(code, rawSymbol = null) {
  const sym = rawSymbol || `${code}.TW`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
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
      prev: Math.round(prev * 100) / 100,
      chgPts: Math.round((price - prev) * 100) / 100,
      chgPct: Math.round(chgPct * 100) / 100,
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function buildContributionFlex(idx) {
  const half = 25;
  const fetchOne = async (st) => {
    const live = await fetchFastTwQuote(st.code);
    const fb = idx.stocks?.[st.code] || {};
    const price = live ? live.price : Number(fb.p || 0);
    const chgPct = live ? live.chgPct : Number(fb.c || 0);
    const prev = live ? live.prev : (chgPct !== -100 && price > 0 ? price / (1 + chgPct / 100) : price);
    return {
      code: st.code,
      name: st.name || fb.n || st.code,
      lots: st.lots || 0,
      price,
      prev,
      chgPts: price - prev,
      chgPct: Number.isFinite(chgPct) ? chgPct : 0,
      isLive: Boolean(live),
    };
  };

  const [taiexLive, ...batch1] = await Promise.all([
    fetchFastTwQuote("^TWII", "^TWII"),
    ...TW50_CONSTITUENTS.slice(0, half).map(fetchOne),
  ]);
  const batch2 = await Promise.all(TW50_CONSTITUENTS.slice(half).map(fetchOne));
  const items = [...batch1, ...batch2];

  const mkt = idx.market || {};
  const taiexPrev = taiexLive ? taiexLive.prev : Number(mkt.index_close || 37000);
  const taiexCur = taiexLive ? taiexLive.price : taiexPrev;
  const taiexChgPts = taiexLive ? taiexLive.chgPts : 0;
  const taiexChgPct = taiexLive ? taiexLive.chgPct : 0;
  const twseMcapYi = Number(mkt.twse_mcap_yi || 1318000);

  for (const it of items) {
    const dMcapYi = (it.chgPts * it.lots * 1000) / 1e8;
    it.contrib = twseMcapYi > 0 ? Math.round(taiexPrev * (dMcapYi / twseMcapYi) * 100) / 100 : 0;
  }

  const posList = items.filter((x) => x.contrib > 0).sort((a, b) => b.contrib - a.contrib).slice(0, 10);
  const negList = items.filter((x) => x.contrib < 0).sort((a, b) => a.contrib - b.contrib).slice(0, 10);
  const posSum = Math.round(posList.reduce((a, x) => a + x.contrib, 0) * 10) / 10;
  const negSum = Math.round(negList.reduce((a, x) => a + x.contrib, 0) * 10) / 10;

  const nowTw = new Date(Date.now() + 8 * 3600 * 1000);
  const hhmm = nowTw.toISOString().slice(11, 16);
  const idxLine = taiexLive
    ? `加權 ${taiexCur.toLocaleString("en-US")} (${taiexChgPts >= 0 ? "+" : ""}${taiexChgPts.toFixed(1)}點 / ${taiexChgPct >= 0 ? "+" : ""}${taiexChgPct.toFixed(2)}%)｜${hhmm}`
    : `基準日 ${idx.trade_date || "--"}`;

  const makeContribCard = (title, sub, bg, titleCol, list, isPos) => {
    const rows = list.length
      ? list.map((it, i) => ({
          type: "box",
          layout: "horizontal",
          margin: i === 0 ? "none" : "xs",
          paddingAll: "7px",
          backgroundColor: i % 2 === 0 ? "#F8FAFC" : "#FFFFFF",
          cornerRadius: "6px",
          action: { type: "message", label: it.code, text: it.code },
          contents: [
            {
              type: "text",
              text: `${String(i + 1).padStart(2, "0")} ${it.name} (${it.code})`,
              weight: "bold",
              size: "xs",
              color: "#0F172A",
              flex: 5,
              adjustMode: "shrink-to-fit",
            },
            {
              type: "text",
              text: `${it.contrib >= 0 ? "+" : ""}${it.contrib.toFixed(2)}點 (${it.chgPct >= 0 ? "+" : ""}${it.chgPct.toFixed(1)}%)`,
              weight: "bold",
              size: "xs",
              color: isPos ? "#DC2626" : "#15803D",
              align: "end",
              flex: 5,
              adjustMode: "shrink-to-fit",
            },
          ],
        }))
      : [{ type: "text", text: isPos ? "目前無正貢獻權值股" : "目前無負貢獻權值股", size: "xs", color: "#64748B" }];

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "md", wrap: true },
          { type: "text", text: sub, color: "#E2E8F0", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "text", text: "👆 點任一檔直開實戰診股卡｜依台灣50權值即時估算", size: "xxs", color: "#64748B", align: "center", wrap: true },
        ],
      },
    };
  };

  const bubbles = [
    makeContribCard(
      `🔥 大盤正貢獻 TOP 10 (+${posSum}點)`,
      idxLine,
      "#7F1D1D",
      "#FECACA",
      posList,
      true
    ),
    makeContribCard(
      `❄️ 大盤負貢獻 TOP 10 (${negSum}點)`,
      idxLine,
      "#14532D",
      "#BBF7D0",
      negList,
      false
    ),
  ];

  return {
    type: "flex",
    altText: `🏆 大盤點數貢獻榜：正貢獻 +${posSum}點 ｜ 負貢獻 ${negSum}點`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

async function buildTw50LiveFlex(idx, sortByWeight = false) {
  const half = 25;
  const fetchOne = async (st, wIdx) => {
    const live = await fetchFastTwQuote(st.code);
    const fb = idx.stocks?.[st.code] || {};
    const price = live ? live.price : (fb.p ?? null);
    const chg = live ? live.chgPct : (fb.c ?? 0);
    return {
      code: st.code,
      name: st.name || fb.n || st.code,
      wRank: wIdx + 1,
      price,
      chg: Number.isFinite(Number(chg)) ? Number(chg) : 0,
      isLive: Boolean(live),
    };
  };

  const batch1 = await Promise.all(TW50_CONSTITUENTS.slice(0, half).map((s, i) => fetchOne(s, i)));
  const batch2 = await Promise.all(TW50_CONSTITUENTS.slice(half).map((s, i) => fetchOne(s, half + i)));
  const items = [...batch1, ...batch2];
  const liveCount = items.filter((x) => x.isLive).length;
  const upCnt = items.filter((x) => x.chg > 0).length;
  const dnCnt = items.filter((x) => x.chg < 0).length;
  const flCnt = items.length - upCnt - dnCnt;

  const useWeightOrder = sortByWeight || liveCount === 0;
  if (!useWeightOrder) {
    items.sort((a, b) => b.chg - a.chg || a.wRank - b.wRank);
  } else {
    items.sort((a, b) => a.wRank - b.wRank);
  }

  const nowTw = new Date(Date.now() + 8 * 3600 * 1000);
  const hhmm = nowTw.toISOString().slice(11, 16);
  const modeTitle = useWeightOrder ? "0050 權重排序" : "即時漲幅排序";
  const subText = `🔴 漲 ${upCnt} ｜ 🟢 跌 ${dnCnt} ｜ ⚪ 平 ${flCnt} ｜ ${liveCount > 0 ? `即時 ${hhmm}` : `收盤 ${idx.trade_date || "--"}`}`;

  const bubbles = [];
  for (let p = 0; p < 5; p++) {
    const start = p * 10;
    const chunk = items.slice(start, start + 10);
    const rows = chunk.map((it, i) => {
      const rankNum = start + i + 1;
      const pStr = it.price !== null && it.price !== undefined ? `${it.price}` : "--";
      const chgStr = `${it.chg > 0 ? "+" : ""}${it.chg.toFixed(2)}%`;
      const chgCol = it.chg > 0 ? "#DC2626" : it.chg < 0 ? "#15803D" : "#475569";
      return {
        type: "box",
        layout: "horizontal",
        margin: i === 0 ? "none" : "xs",
        paddingAll: "6px",
        backgroundColor: i % 2 === 0 ? "#F8FAFC" : "#FFFFFF",
        cornerRadius: "6px",
        action: { type: "message", label: it.code, text: it.code },
        contents: [
          {
            type: "text",
            text: `#${rankNum} ${it.code} ${it.name}`,
            weight: "bold",
            size: "xs",
            color: "#0F172A",
            flex: 6,
            adjustMode: "shrink-to-fit",
          },
          {
            type: "text",
            text: `${pStr} (${chgStr})`,
            weight: "bold",
            size: "xs",
            color: chgCol,
            align: "end",
            flex: 4,
            adjustMode: "shrink-to-fit",
          },
        ],
      };
    });

    const headerBg = !useWeightOrder
      ? (p === 0 ? "#7F1D1D" : p === 4 ? "#14532D" : "#0F172A")
      : "#1E3A8A";
    const titleCol = !useWeightOrder
      ? (p === 0 ? "#FECACA" : p === 4 ? "#BBF7D0" : "#FDE68A")
      : "#BFDBFE";

    const footerContents = [
      { type: "text", text: "👆 點任一檔直開實戰診股卡｜左右滑動看全部 50 檔", size: "xxs", color: "#64748B", align: "center", wrap: true },
    ];
    if (p === 0) {
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        margin: "sm",
        action: {
          type: "message",
          label: useWeightOrder ? "🔥 改依即時漲幅排序" : "⚖️ 改依 0050 權重排序",
          text: useWeightOrder ? "前50大" : "前50大 權重",
        },
      });
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        margin: "xs",
        action: {
          type: "message",
          label: "🏆 看大盤正／負點數貢獻榜",
          text: "貢獻榜",
        },
      });
    }

    bubbles.push({
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: headerBg,
        paddingAll: "12px",
        contents: [
          {
            type: "text",
            text: `🏆 台灣50 (${modeTitle}) #${start + 1}~#${start + chunk.length}`,
            color: titleCol,
            weight: "bold",
            size: "sm",
            wrap: true,
          },
          {
            type: "text",
            text: subText,
            color: "#E2E8F0",
            size: "xxs",
            margin: "xs",
            wrap: true,
          },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "9px", contents: rows },
      footer: { type: "box", layout: "vertical", paddingAll: "8px", contents: footerContents },
    });
  }

  return {
    type: "flex",
    altText: `🏆 0050 前50大權值即時排行（${modeTitle}｜漲${upCnt} 跌${dnCnt}）`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function loadMajorEventsBook() {
  try {
    const p = path.join(process.cwd(), "data", "major_events.json");
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  return { events: [] };
}

function buildActiveMajorEventBannerNodes() {
  const book = loadMajorEventsBook();
  const ev = (book.events || [])[0];
  if (!ev || !ev.date) return [];
  const evMs = new Date(`${ev.date}T00:00:00+08:00`).getTime();
  const nowTwMs = Date.now() + 8 * 3600 * 1000;
  // 僅近 3 天內有新重磅事件時於早報/大盤卡頂部亮出 0 消耗快捷提醒橫幅
  if (isNaN(evMs) || nowTwMs - evMs > 3.5 * 86400 * 1000) return [];
  return [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEF2F2",
      borderColor: "#EF4444",
      borderWidth: "1px",
      cornerRadius: "8px",
      paddingAll: "8px",
      margin: "none",
      action: { type: "message", label: "查看重磅事件", text: "重大事件" },
      contents: [
        {
          type: "text",
          text: `🚨 重磅事件：${ev.title}`,
          size: "xs",
          weight: "bold",
          color: "#B91C1C",
          wrap: true,
        },
        {
          type: "text",
          text: "👆 點此看影響層面與利多／利空個股（0推播消耗）",
          size: "xxs",
          color: "#DC2626",
          margin: "xs",
        },
      ],
    },
    { type: "separator", margin: "md" },
  ];
}

function loadPunishAttention() {
  try {
    const p = path.join(process.cwd(), "data", "punish_attention.json");
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  return { punish: [], releasing_soon: [], attention: [], by_code: {} };
}

function buildPunishAttentionFlex() {
  const d = loadPunishAttention();
  const punish = (d.punish || []).slice(0, 12);
  const att = (d.attention || []).slice(0, 12);

  const pRows = punish.length
    ? punish.map((x, i) => ({
        type: "box",
        layout: "horizontal",
        margin: i === 0 ? "none" : "xs",
        paddingAll: "6px",
        backgroundColor: x.releasing_soon ? "#ECFDF5" : "#FEF2F2",
        cornerRadius: "6px",
        action: { type: "message", label: x.n || x.c, text: x.c },
        contents: [
          { type: "text", text: `${x.releasing_soon ? "🔓" : "🔒"} ${x.n} (${x.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5, wrap: false },
          { type: "text", text: `${x.interval}｜${x.end}出關`, size: "xxs", weight: "bold", color: x.releasing_soon ? "#047857" : "#B91C1C", align: "end", flex: 4 },
        ],
      }))
    : [{ type: "text", text: "目前無處置中之上市櫃普通股", size: "xs", color: "#64748B", align: "center" }];

  const aRows = att.length
    ? att.map((x, i) => ({
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "xs",
        paddingAll: "6px",
        backgroundColor: "#FFFBEB",
        cornerRadius: "6px",
        action: { type: "message", label: x.n || x.c, text: x.c },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `⚠️ ${x.n} (${x.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5 },
              { type: "text", text: `${x.m}｜${x.price || "--"}`, size: "xxs", color: "#B45309", align: "end", flex: 3 },
            ],
          },
          ...(x.info ? [{ type: "text", text: x.info, size: "xxs", color: "#78350F", wrap: true, margin: "xs" }] : []),
        ],
      }))
    : [{ type: "text", text: "今日無新增注意股公告", size: "xs", color: "#64748B", align: "center" }];

  return {
    type: "flex",
    altText: `🔒 官方處置股(${d.punish_count || 0}) ＆ 注意股(${d.attention_count || 0})`,
    quickReply: quickReplyItems(),
    contents: {
      type: "carousel",
      contents: [
        {
          type: "bubble",
          size: "mega",
          header: {
            type: "box",
            layout: "vertical",
            backgroundColor: "#881337",
            paddingAll: "13px",
            contents: [
              { type: "text", text: `🔒 處置中 ＆ 🔓 即將出關 (${d.punish_count || 0}檔)`, color: "#FFE4E6", weight: "bold", size: "md" },
              { type: "text", text: `${d.date || ""}｜綠色=4日內即將解禁出關｜點股直開診股卡`, color: "#FDA4AF", size: "xxs", margin: "xs", wrap: true },
            ],
          },
          body: { type: "box", layout: "vertical", paddingAll: "10px", contents: pRows },
        },
        {
          type: "bubble",
          size: "mega",
          header: {
            type: "box",
            layout: "vertical",
            backgroundColor: "#78350F",
            paddingAll: "13px",
            contents: [
              { type: "text", text: `⚠️ 最新注意股警示 (${d.attention_count || 0}檔)`, color: "#FEF3C7", weight: "bold", size: "md" },
              { type: "text", text: `${d.date || ""}｜100% 證交所＆櫃買官方公告（前 12 檔）`, color: "#FDE68A", size: "xxs", margin: "xs", wrap: true },
            ],
          },
          body: { type: "box", layout: "vertical", paddingAll: "10px", contents: aRows },
        },
      ],
    },
  };
}

function loadBellwetherAlerts() {
  try {
    const p = path.join(process.cwd(), "data", "bellwether_alerts.json");
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  return { alerts: [] };
}

function buildActiveBellwetherBannerNodes() {
  const ba = loadBellwetherAlerts();
  const alerts = ba.alerts || [];
  if (!alerts.length) return [];
  const topNames = alerts.slice(0, 3).map((a) => `${a.name}(${a.chg >= 0 ? "+" : ""}${a.chg}%)`).join("、");
  return [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: "#FFFBEB",
      borderColor: "#F59E0B",
      borderWidth: "1px",
      cornerRadius: "8px",
      paddingAll: "8px",
      margin: "none",
      action: { type: "message", label: "查看龍頭警示", text: "龍頭警示" },
      contents: [
        { type: "text", text: `⚡ 龍頭劇震 (${alerts.length}檔)：${topNames}`, size: "xs", weight: "bold", color: "#B45309", wrap: true },
        { type: "text", text: "👆 點此看同族群補漲／避雷連動股（0推播消耗）", size: "xxs", color: "#D97706", margin: "xs" },
      ],
    },
    { type: "separator", margin: "md" },
  ];
}

function buildBellwetherAlertsFlex() {
  const ba = loadBellwetherAlerts();
  const alerts = (ba.alerts || []).slice(0, 8);
  if (!alerts.length) {
    return {
      type: "text",
      text: `⚡ 【指標龍頭劇震連動警示 (${ba.trade_date || "最新交易日"})】\n🟢 35 檔核心族群龍頭皆在正常波動區間內（未達 ±7% / 超權值 ±5% 門檻），目前無劇震連動警示。`,
      quickReply: quickReplyItems(),
    };
  }

  const rows = alerts.map((a, i) => {
    const isBull = a.direction === "bull";
    const pills = (a.peers || []).slice(0, 4).map((p) => ({
      type: "box",
      layout: "vertical",
      backgroundColor: p.chg >= 0 ? "#FEE2E2" : "#DCFCE7",
      cornerRadius: "5px",
      paddingAll: "4px",
      flex: 1,
      action: { type: "message", label: p.n, text: p.c },
      contents: [
        { type: "text", text: p.n, size: "xxs", weight: "bold", color: "#0F172A", align: "center", adjustMode: "shrink-to-fit" },
        { type: "text", text: `${p.chg >= 0 ? "+" : ""}${p.chg}%`, size: "xxs", weight: "bold", color: p.chg >= 0 ? "#DC2626" : "#15803D", align: "center" },
      ],
    }));
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: isBull ? "#FEF2F2" : "#ECFDF5",
      cornerRadius: "8px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          action: { type: "message", label: a.name, text: a.code },
          contents: [
            { type: "text", text: `${a.level} ${a.name}(${a.code})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5, wrap: false },
            { type: "text", text: `${a.chg >= 0 ? "+" : ""}${a.chg}%`, size: "xs", weight: "bold", color: isBull ? "#DC2626" : "#059669", align: "end", flex: 2 },
          ],
        },
        { type: "text", text: `${a.group}｜${a.hint}`, size: "xxs", color: "#475569", margin: "xs", wrap: true },
        ...(pills.length ? [{ type: "box", layout: "horizontal", spacing: "xs", margin: "xs", contents: pills }] : []),
      ],
    };
  });

  return {
    type: "flex",
    altText: `⚡ 指標龍頭劇震連動警示 (${ba.trade_date || ""}｜${alerts.length}檔)`,
    quickReply: quickReplyItems(),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#78350F",
        paddingAll: "13px",
        contents: [
          { type: "text", text: `⚡ 指標龍頭劇震連動警示 (${alerts.length}檔)`, color: "#FEF3C7", weight: "bold", size: "md" },
          { type: "text", text: `${ba.trade_date || ""}｜龍頭 ±7% / 超權值 ±5% ➔ 同族群補漲與避雷`, color: "#FDE68A", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [{ type: "text", text: "👆 點擊龍頭或任一連動股直開深度診股卡", size: "xxs", color: "#64748B", align: "center" }],
      },
    },
  };
}

function buildMajorEventsFlex() {
  const book = loadMajorEventsBook();
  const events = (book.events || []).slice(0, 5);
  if (!events.length) {
    return {
      type: "text",
      text: "📕 【重大事件衝擊簿】\n目前無跨族群／總經法規／核心權值級重磅警示事件（維持寧缺勿濫，早報與盤後報每次執行時皆會自動偵測建檔）。",
      quickReply: quickReplyItems(),
    };
  }

  const makeStockRows = (arr, isBull) => {
    if (!arr || !arr.length) {
      return [{ type: "text", text: "無特定單一個股", size: "xxs", color: "#64748B" }];
    }
    return arr.slice(0, 4).map((s, idx) => ({
      type: "box",
      layout: "horizontal",
      margin: idx === 0 ? "xs" : "xs",
      paddingAll: "6px",
      backgroundColor: isBull ? "#FEF2F2" : "#ECFDF5",
      cornerRadius: "6px",
      action: { type: "message", label: s.n || s.c, text: s.c },
      contents: [
        {
          type: "text",
          text: `${s.n} (${s.c})`,
          size: "xxs",
          weight: "bold",
          color: isBull ? "#B91C1C" : "#047857",
          flex: 3,
          wrap: false,
        },
        {
          type: "text",
          text: s.reason || "",
          size: "xxs",
          color: "#334155",
          flex: 5,
          wrap: true,
        },
      ],
    }));
  };

  const bubbles = events.map((ev, i) => ({
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#7F1D1D",
      paddingAll: "13px",
      contents: [
        {
          type: "text",
          text: `🚨 ${ev.title} (${i + 1}/${events.length})`,
          color: "#FEF2F2",
          weight: "bold",
          size: "sm",
          wrap: true,
        },
        {
          type: "text",
          text: `${ev.tier || "重磅事件"} ｜ ${ev.updated_at || ev.date || ""} (${ev.session || ""})`,
          color: "#FECACA",
          size: "xxs",
          margin: "xs",
          wrap: true,
        },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "11px",
      contents: [
        {
          type: "text",
          text: `🌐 ${ev.scope || ""}`,
          size: "xxs",
          weight: "bold",
          color: "#991B1B",
          wrap: true,
        },
        {
          type: "text",
          text: ev.causal_chain || "",
          size: "xs",
          color: "#1E293B",
          wrap: true,
          margin: "xs",
          lineSpacing: "3px",
        },
        { type: "separator", margin: "md" },
        {
          type: "text",
          text: `🔴 受惠／偏多留意：${ev.bull_sectors || ""}`,
          size: "xs",
          weight: "bold",
          color: "#DC2626",
          margin: "md",
          wrap: true,
        },
        ...makeStockRows(ev.bull_stocks, true),
        {
          type: "text",
          text: `🟢 受害／空方避雷：${ev.bear_sectors || ""}`,
          size: "xs",
          weight: "bold",
          color: "#059669",
          margin: "md",
          wrap: true,
        },
        ...makeStockRows(ev.bear_stocks, false),
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      paddingAll: "8px",
      contents: [
        { type: "text", text: "👆 點擊個股直開深度診股卡｜左右滑看近期重磅事件", size: "xxs", color: "#64748B", align: "center" },
      ],
    },
  }));

  return {
    type: "flex",
    altText: `📕 重大事件衝擊簿（共 ${events.length} 筆重磅事件）`,
    quickReply: quickReplyItems(),
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildResonanceCrossFlex(idx, warnFirst = false) {
  let rc = null;
  try {
    const p = path.join(process.cwd(), "data", "resonance_cross.json");
    if (fs.existsSync(p)) rc = JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  const strats = rc && rc.strategies ? rc.strategies : {};
  if (!Object.keys(strats).length) {
    return { type: "text", text: "尚無多維共振選股掃描資料，請先於 HQ 執行盤後更新。", quickReply: quickReplyItems() };
  }

  const meta = [
    { key: "strong_leader", bg: "#450A0A", col: "#FCA5A5", badgeBg: "#FEF2F2", badgeCol: "#B91C1C" },
    { key: "smart_money_dip", bg: "#0C4A6E", col: "#7DD3FC", badgeBg: "#F0F9FF", badgeCol: "#0369A1" },
    { key: "value_ignition", bg: "#3B0764", col: "#E9D5FF", badgeBg: "#FAF5FF", badgeCol: "#7E22CE" },
    { key: "tofu_unfinished", bg: "#451A03", col: "#FDE68A", badgeBg: "#FFFBEB", badgeCol: "#B45309" },
    { key: "dump_warning", bg: "#064E3B", col: "#6EE7B7", badgeBg: "#ECFDF5", badgeCol: "#047857" },
  ];
  const ordered = warnFirst ? [meta[4], ...meta.slice(0, 4)] : meta;
  const dt = rc.trade_date || "";

  const bubbles = ordered.map((m, idxCard) => {
    const st = strats[m.key] || { title: m.key, sub: "", items: [] };
    const items = (st.items || []).slice(0, 6);
    const rows = items.length
      ? items.map((x, i) => ({
          type: "box",
          layout: "vertical",
          margin: i === 0 ? "none" : "sm",
          paddingAll: "7px",
          backgroundColor: m.badgeBg,
          cornerRadius: "8px",
          action: { type: "message", label: x.n || x.c, text: x.c },
          contents: [
            {
              type: "box",
              layout: "horizontal",
              contents: [
                { type: "text", text: `#${i + 1} ${x.n} (${x.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5, wrap: false },
                { type: "text", text: x.p > 0 ? `${x.p}` : "--", size: "xs", weight: "bold", color: m.badgeCol, align: "end", flex: 2 },
              ],
            },
            {
              type: "text",
              text: (x.hits || []).slice(0, 4).join(" · ") || x.ind || "",
              size: "xxs",
              color: "#475569",
              wrap: true,
              margin: "xs",
            },
          ],
        }))
      : [{ type: "text", text: "本日無符合條件之個股", size: "xs", color: "#64748B", align: "center" }];

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: m.bg,
        paddingAll: "12px",
        contents: [
          { type: "text", text: `${st.title} (${idxCard + 1}/5)`, color: m.col, weight: "bold", size: "md", wrap: true },
          { type: "text", text: `${dt}｜${st.sub}`, color: "#CBD5E1", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "text", text: "👆 點擊任一檔直開深度診股卡｜左右滑切換 5 大戰法", size: "xxs", color: "#64748B", align: "center" },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `🎯 多維共振選股 5 大戰法 (${dt})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function buildWeeklyMomentumFlex(idx, isMonthly = false) {
  let raw = null;
  try {
    const p = path.join(process.cwd(), "data", "weekly_momentum.json");
    if (fs.existsSync(p)) raw = JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_) {}
  const wm = isMonthly ? (raw && raw.monthly) : raw;
  const labelZh = isMonthly ? "近一月" : "近一週";
  const daysZh = isMonthly ? "20交易日" : "5交易日";
  if (!wm || !(wm.top_sectors || []).length) {
    return { type: "text", text: `尚無${labelZh}族群漲勢集中／退散統計資料。`, quickReply: quickReplyItems() };
  }

  const periodStr = `${(wm.start_date || "").slice(5)} ➔ ${(wm.end_date || "").slice(5)} (${daysZh})`;
  const makeCard = (title, sub, bg, titleCol, list, isWeak) => {
    const rows = (list || []).slice(0, 6).map((sec, i) => {
      const picks = (isWeak ? sec.laggards : sec.leaders) || [];
      const pills = picks.slice(0, 3).map((x) => ({
        type: "box",
        layout: "vertical",
        backgroundColor: x.r >= 0 ? "#FEE2E2" : "#DCFCE7",
        cornerRadius: "6px",
        paddingAll: "4px",
        action: { type: "message", label: x.n, text: x.c },
        contents: [
          { type: "text", text: x.n, size: "xxs", weight: "bold", color: "#0F172A", align: "center", adjustMode: "shrink-to-fit" },
          { type: "text", text: `${x.r >= 0 ? "+" : ""}${x.r}%`, size: "xxs", weight: "bold", color: x.r >= 0 ? "#DC2626" : "#15803D", align: "center" },
        ],
      }));
      return {
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "sm",
        paddingAll: "8px",
        backgroundColor: "#F8FAFC",
        cornerRadius: "8px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${i + 1}. ${sec.sector} (${sec.count}檔)`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
              { type: "text", text: `均 ${sec.avg_ret5 >= 0 ? "+" : ""}${sec.avg_ret5}%`, weight: "bold", size: "xs", color: sec.avg_ret5 >= 0 ? "#DC2626" : "#15803D", align: "end", flex: 4 },
            ],
          },
          { type: "text", text: `上漲比 ${sec.up_ratio}% ｜ ${sec.heat_tag} (新聞${sec.news_hits})`, size: "xxs", color: "#475569", margin: "xs" },
          ...(pills.length ? [{ type: "box", layout: "horizontal", margin: "xs", spacing: "xs", contents: pills }] : []),
        ],
      };
    });

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "sm", wrap: true },
          { type: "text", text: sub, color: "#E2E8F0", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "text", text: "👆 點任一代表股直開實戰診股卡｜右滑看退散族群", size: "xxs", color: "#64748B", align: "center", wrap: true },
        ],
      },
    };
  };

  const bubbles = [
    makeCard(`🔥 ${labelZh}漲勢集中 TOP 6`, `${periodStr}｜含新聞熱度對照`, "#7F1D1D", "#FECACA", wm.top_sectors, false),
  ];

  if (isMonthly && (wm.top_stocks || []).length) {
    const stRows = (wm.top_stocks || []).slice(0, 10).map((x, i) => ({
      type: "box",
      layout: "horizontal",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "6px",
      backgroundColor: "#FEF2F2",
      cornerRadius: "6px",
      action: { type: "message", label: x.n || x.c, text: x.c },
      contents: [
        { type: "text", text: `#${i + 1} ${x.n} (${x.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5, wrap: false },
        { type: "text", text: x.ind || "", size: "xxs", color: "#64748B", flex: 3, align: "center", adjustMode: "shrink-to-fit" },
        { type: "text", text: `+${x.r}%`, size: "xs", weight: "bold", color: "#DC2626", flex: 3, align: "end" },
      ],
    }));
    bubbles.push({
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#991B1B",
        paddingAll: "13px",
        contents: [
          { type: "text", text: "🚀 近一月全市場飆股 TOP 10", color: "#FEF2F2", weight: "bold", size: "sm" },
          { type: "text", text: `${periodStr}｜點任一檔開診股卡`, color: "#FECACA", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: stRows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [{ type: "text", text: "💡 想知道為何飆漲？點開後按「💡 漲跌原因」", size: "xxs", color: "#64748B", align: "center" }],
      },
    });
  }

  bubbles.push(
    makeCard(`❄️ ${labelZh}退散轉弱 TOP 6`, `${periodStr}｜資金撤退／表現墊底`, "#14532D", "#BBF7D0", wm.weak_sectors, true)
  );

  return {
    type: "flex",
    altText: `📈 ${labelZh}族群漲勢集中 ＆ 退散雷達 (${periodStr})`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

function build3mHighLowFlex(idx) {
  let snap = null;
  try {
    const p3m = path.join(process.cwd(), "data", "snapshot_3m.json");
    if (fs.existsSync(p3m)) {
      snap = JSON.parse(fs.readFileSync(p3m, "utf-8"));
    }
  } catch (_) {}
  if (!snap || !(snap.stocks || []).length) {
    return { type: "text", text: "尚無最新 3M 新高／新低掃描快照資料。", quickReply: quickReplyItems() };
  }

  const dt = snap.date || idx.trade_date || "--";
  const all = snap.stocks || [];
  const enrich = (s) => {
    const st = idx.stocks?.[s.code] || {};
    const chg = Number(st.c);
    return {
      code: s.code,
      name: s.name || st.n || s.code,
      price: s.price,
      key: s.key_price,
      chg: Number.isFinite(chg) ? chg : null,
    };
  };

  const highs = all.filter((s) => String(s.direction || "").includes("紅")).map(enrich);
  const lows = all.filter((s) => String(s.direction || "").includes("黑")).map(enrich);
  highs.sort((a, b) => (b.chg ?? -99) - (a.chg ?? -99));
  lows.sort((a, b) => (a.chg ?? 99) - (b.chg ?? 99));

  const makeCard = (title, sub, bg, titleCol, list, isLow) => {
    const top = list.slice(0, 12);
    const rows = top.length
      ? top.map((it, i) => {
          const chgStr = it.chg !== null ? ` (${it.chg > 0 ? "+" : ""}${it.chg.toFixed(1)}%)` : "";
          return {
            type: "box",
            layout: "horizontal",
            margin: i === 0 ? "none" : "xs",
            paddingAll: "6px",
            backgroundColor: i % 2 === 0 ? "#F8FAFC" : "#FFFFFF",
            cornerRadius: "6px",
            action: { type: "message", label: it.code, text: it.code },
            contents: [
              {
                type: "text",
                text: `${i + 1}. ${it.name} (${it.code})`,
                weight: "bold",
                size: "xs",
                color: "#0F172A",
                flex: 6,
                adjustMode: "shrink-to-fit",
              },
              {
                type: "text",
                text: `${it.price}${chgStr}`,
                weight: "bold",
                size: "xs",
                color: isLow ? "#15803D" : "#DC2626",
                align: "end",
                flex: 4,
                adjustMode: "shrink-to-fit",
              },
            ],
          };
        })
      : [{ type: "text", text: "今日無符合標的", size: "xs", color: "#64748B" }];

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "sm", wrap: true },
          { type: "text", text: sub, color: "#E2E8F0", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "9px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "text", text: "👆 點任一檔直開實戰診股卡｜依當日漲跌幅排序精選前 12 檔", size: "xxs", color: "#64748B", align: "center", wrap: true },
        ],
      },
    };
  };

  return {
    type: "flex",
    altText: `📊 3M 新高新低 (${dt})｜紅K創高 ${highs.length} 檔 ｜ 黑K破低 ${lows.length} 檔`,
    quickReply: quickReplyItems(),
    contents: {
      type: "carousel",
      contents: [
        makeCard(`🔴 紅K創 3M 新高 (共 ${highs.length} 檔)`, `基準日 ${dt}｜右滑看破 3M 新低避雷`, "#7F1D1D", "#FECACA", highs, false),
        makeCard(`🟢 黑K破 3M 新低 (共 ${lows.length} 檔)`, `基準日 ${dt}｜弱勢破底警戒名單`, "#14532D", "#BBF7D0", lows, true),
      ],
    },
  };
}

function buildOfficialRebalancesFlex(idx, filterEtf = "", mode = "adds") {
  const all = idx.official_rebalances || [];
  const todayIso = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  let list = all.filter((rb) => !rb.end_iso || rb.end_iso >= todayIso);
  if (filterEtf) {
    const f = filterEtf.toUpperCase();
    list = list.filter((rb) => String(rb.etf_code || "").toUpperCase() === f);
  }
  if (!list.length) {
    return {
      type: "text",
      text: filterEtf
        ? `目前沒有「${filterEtf}」仍在有效過渡期內的官方換股公告。`
        : "目前沒有仍在有效換股過渡期內的官方 ETF 換股公告。",
      quickReply: quickReplyItems(),
    };
  }

  // 預先統計跨 ETF 碰撞（⚡共振 / ⚠️對敲）
  const addCount = {};
  const delCount = {};
  for (const rb of all.filter((x) => !x.end_iso || x.end_iso >= todayIso)) {
    for (const a of rb.adds || []) addCount[a.c] = (addCount[a.c] || 0) + 1;
    for (const d of rb.deletes || []) delCount[d.c] = (delCount[d.c] || 0) + 1;
  }

  const makeStockRow = (item, isDel, i) => {
    const st = idx.stocks?.[item.c] || {};
    const price = item.p ?? st.p;
    const chg = item.chg ?? st.c;
    const pStr = price !== null && price !== undefined && price !== "" ? `${price}` : "--";
    const chgNum = Number(chg);
    const chgStr = Number.isFinite(chgNum) ? `(${chgNum > 0 ? "+" : ""}${chgNum.toFixed(2)}%)` : "";
    const chgCol = Number.isFinite(chgNum) ? (chgNum > 0 ? "#DC2626" : chgNum < 0 ? "#15803D" : "#475569") : "#475569";

    let tag = "";
    if (!isDel) {
      if ((delCount[item.c] || 0) > 0) tag = " ⚠️對敲";
      else if ((addCount[item.c] || 0) >= 2) tag = " ⚡共振";
    } else {
      if ((addCount[item.c] || 0) > 0) tag = " ⚠️對敲";
      else if ((delCount[item.c] || 0) >= 2) tag = " 🔻雙刪";
    }

    return {
      type: "box",
      layout: "horizontal",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "7px",
      backgroundColor: isDel ? "#FEF2F2" : "#F8FAFC",
      cornerRadius: "6px",
      action: { type: "message", label: item.c, text: item.c },
      contents: [
        {
          type: "text",
          text: `${item.c} ${item.n}${tag}`,
          weight: "bold",
          size: "xs",
          color: "#0F172A",
          flex: 6,
          adjustMode: "shrink-to-fit",
        },
        {
          type: "text",
          text: `${pStr} ${chgStr}`.trim(),
          weight: "bold",
          size: "xs",
          color: chgCol,
          align: "end",
          flex: 4,
          adjustMode: "shrink-to-fit",
        },
      ],
    };
  };

  const makeRebBubble = (rb, isDel) => {
    const items = isDel ? (rb.deletes || []) : (rb.adds || []);
    const rows = items.length
      ? items.map((it, i) => makeStockRow(it, isDel, i))
      : [{ type: "text", text: isDel ? "本次無刪除成分股" : "本次無新增成分股", size: "xs", color: "#64748B" }];

    const footerContents = [
      { type: "text", text: `👆 點任一檔直接開診股卡｜收盤基準 ${idx.trade_date || "--"}`, size: "xxs", color: "#64748B", align: "center", wrap: true },
    ];
    if (!isDel && (rb.deletes || []).length > 0 && !filterEtf) {
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        margin: "sm",
        action: { type: "message", label: `🔻 看 ${rb.etf_code} 刪除名單 (${rb.deletes.length}檔)`, text: `${rb.etf_code} 刪除名單` },
      });
    } else if (isDel && (rb.adds || []).length > 0) {
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        margin: "sm",
        action: { type: "message", label: `🟢 回看 ${rb.etf_code} 新增名單 (${rb.adds.length}檔)`, text: `${rb.etf_code} 換股` },
      });
    }

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: isDel ? "#7F1D1D" : "#064E3B",
        paddingAll: "13px",
        contents: [
          {
            type: "text",
            text: `${isDel ? "🔻 刪除名單" : "📢 新增納入"}｜${rb.etf_code} ${rb.etf_name}`,
            color: isDel ? "#FECACA" : "#6EE7B7",
            weight: "bold",
            size: "sm",
            wrap: true,
          },
          {
            type: "text",
            text: `窗口 ${rb.start}～${rb.end} (${rb.days}日)｜新增 ${(rb.adds || []).length} / 刪除 ${(rb.deletes || []).length}`,
            color: "#E2E8F0",
            size: "xxs",
            margin: "xs",
            wrap: true,
          },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: { type: "box", layout: "vertical", paddingAll: "9px", contents: footerContents },
    };
  };

  const bubbles = [];
  if (filterEtf && mode === "both") {
    const rb = list[0];
    bubbles.push(makeRebBubble(rb, false));
    if ((rb.deletes || []).length) bubbles.push(makeRebBubble(rb, true));
  } else if (filterEtf && mode === "deletes") {
    bubbles.push(makeRebBubble(list[0], true));
  } else {
    for (const rb of list.slice(0, 10)) {
      bubbles.push(makeRebBubble(rb, false));
    }
  }

  return {
    type: "flex",
    altText: filterEtf
      ? `📢 ${filterEtf} 官方換股名單與即時報價`
      : `📢 近期官方 ETF 換股總覽（共 ${list.length} 檔進行中｜點個股看診股卡）`,
    quickReply: quickReplyItems(),
    contents: bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
  };
}

function buildCommandOverviewFlex(idx) {
  const makeCard = (title, sub, bg, titleCol, items) => {
    const rows = items.map((item, i) => ({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: "#F8FAFC",
      cornerRadius: "8px",
      action: { type: "message", label: item.cmd, text: item.cmd },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: item.label, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
            { type: "text", text: item.hint, weight: "bold", size: "xxs", color: "#0369A1", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
          ],
        },
        { type: "text", text: item.desc, size: "xxs", color: "#475569", margin: "xs", wrap: true },
      ],
    }));

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "13px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "md" },
          { type: "text", text: sub, color: "#CBD5E1", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "11px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          { type: "text", text: "👆 直接點擊任一列即可立即執行｜隨時輸入 /? 或 總覽 喚出", size: "xxs", color: "#64748B", align: "center", wrap: true },
        ],
      },
    };
  };

  const bubbles = [
    makeCard(
      "👑 總裁專線總覽 (1/4)｜盤勢籌碼",
      `基準日 ${idx.trade_date || "--"}｜收錄 ${idx.stock_count || 0} 檔｜左右滑動看全部 27 項`,
      "#0F172A",
      "#FDE68A",
      [
        { label: "🌅 今日早報", hint: "早報", cmd: "今日早報", desc: "美股收盤、總經焦點與開盤前戰略" },
        { label: "📕 重大事件衝擊簿", hint: "重大事件 / 重磅", cmd: "重大事件", desc: "晶片禁令/黃仁勳/台積電等重磅因果鏈與利多利空股" },
        { label: "⚡ 龍頭劇震連動警示", hint: "龍頭警示 / 異動警示", cmd: "龍頭警示", desc: "35 檔龍頭 ±7%(超權值±5%) 自動對照同族群補漲與避雷" },
        { label: "🔒 處置股＆即將出關", hint: "處置股 / 出關 / 注意股", cmd: "處置股", desc: "官方 5/20 分盤處置股、4日內即將出關股與最新注意股" },
        { label: "🌉 台美即時連動", hint: "台美連動 / 美股異動", cmd: "台美連動", desc: "即時抓 24 檔美股指標(含盤後/盤前)大漲大跌 ➔ 台股多空名單" },
        { label: "📊 大盤戰情", hint: "大盤", cmd: "大盤戰情", desc: "加權指數、融資融券、三大法人與建議現金水位" },
        { label: "🌊 資金流向", hint: "資金流向", cmd: "資金流向", desc: "18 大主流族群即時強弱＋領頭成交值(億)" },
        { label: "📈 近一週族群漲勢", hint: "週漲幅 / 退散", cmd: "週漲幅", desc: "近 5 交易日漲勢集中 vs 退散 TOP 6（含新聞熱度對照）" },
        { label: "📆 近一月族群＆飆股", hint: "月漲幅 / 月飆股", cmd: "月漲幅", desc: "近 20 交易日強弱族群 TOP 6 ＋ 全市場月飆股 TOP 10" },
        { label: "🏆 台灣50 即時排行", hint: "前50大 / 權重", cmd: "前50大", desc: "0050 前 50 大權值盤中即時漲幅排序（5張×10檔）" },
        { label: "🔥 大盤點數貢獻榜", hint: "貢獻榜 / 點數貢獻", cmd: "貢獻榜", desc: "盤中即時正貢獻 TOP 10 ｜ 負貢獻 TOP 10（秒判拉積盤）" },
        { label: "🐋 大戶籌碼", hint: "大戶", cmd: "大戶籌碼", desc: "TDCC 400張 / 千張大戶週增減與類股領頭羊" },
        { label: "🎯 主動 ETF", hint: "主動ETF", cmd: "主動ETF", desc: "四大主動式 ETF（00981A 等）每日調倉鎖碼追蹤" },
        { label: "📅 近期焦點", hint: "近期焦點", cmd: "近期焦點", desc: "重大財經與換股行事曆（自動隱藏已過期日程）" },
      ]
    ),
    makeCard(
      "🎯 總裁專線總覽 (2/4)｜選股形態",
      "點擊任一列直接出卡｜營收・巴菲特・吃豆腐皆可展開 20 檔",
      "#1E1B4B",
      "#C4B5FD",
      [
        { label: "🎯 多維共振選股", hint: "共振 / 排雷", cmd: "共振", desc: "5 大跨模組交集戰法（主升段/吃貨/價值點火/吃豆腐/排雷）" },
        { label: "🏆 總部 TOP5", hint: "TOP5", cmd: "總部TOP5", desc: "投研團隊共識精選前 5 檔（亦相容 TOP3）" },
        { label: "🔥 營收爆發", hint: "營收 / 營收20", cmd: "營收爆發", desc: "月營收雙成長爆發股（點底部鈕展開至 20 檔）" },
        { label: "💎 巴菲特選股", hint: "巴菲特 / 巴菲特20", cmd: "巴菲特選股", desc: "高 ROE、低 PE、高殖利率護城河（可展開 20 檔）" },
        { label: "🧈 吃豆腐前哨", hint: "吃豆腐 / 吃豆腐20", cmd: "吃豆腐", desc: "被動巨獸 ETF 換股前哨名單與預估買盤" },
        { label: "📢 最近換股名單", hint: "最近換股 / 00919 換股", cmd: "最近換股", desc: "近期官方已公告換股 ETF 清單＋收盤價，點個股直開診股卡" },
        { label: "📐 盤後 AI 形態", hint: "形態 / 爆量 / 60分", cmd: "形態", desc: "W底/頭肩/三角、10日倍量起漲下殺、60分MA60 圖卡" },
        { label: "⚡ 快勢背離", hint: "快勢 / 背離", cmd: "快勢背離", desc: "40 日 KD 頂底背離 ＋ MACD 零軸金叉/死叉" },
        { label: "📊 3M 新高新低", hint: "3M新高 / 3M新低", cmd: "3M新高", desc: "全市場紅K創3個月新高／黑K破3個月新低前 12 檔" },
        { label: "🎟️ 新股抽籤雷達", hint: "抽籤 / IPO", cmd: "抽籤", desc: "公開申購承銷價 vs 市價、預估紅包金額與截止日" },
      ]
    ),
    makeCard(
      "💎 總裁專線總覽 (3/4)｜衍生與個股",
      "直接輸入任何「股票代號／股名」即可叫出完整實戰診股卡",
      "#064E3B",
      "#6EE7B7",
      [
        { label: "🕵️ 個股漲跌歸因偵探", hint: "3036 在漲什麼", cmd: "3036 漲跌原因", desc: "輸入『代號/股名 在漲什麼/在跌什麼』即時抓新聞×籌碼×換股歸因" },
        { label: "🐴 黑馬雷達", hint: "黑馬", cmd: "黑馬雷達", desc: "黑馬雷達 2.0 強勢突破候選池" },
        { label: "💎 CB 可轉債", hint: "CB", cmd: "CB", desc: "可轉債黃金攻守區與轉換溢價掃描" },
        { label: "🎯 元大 CBAS", hint: "CBAS", cmd: "CBAS", desc: "元大 CBAS 權利金、百元價與 5 維狙擊評分" },
        { label: "🚀 興櫃強勢榜", hint: "興櫃", cmd: "興櫃", desc: "興櫃爆量活躍股與高獲利（EPS≥5）清單" },
        { label: "💰 千萬模擬倉", hint: "模擬倉", cmd: "模擬倉", desc: "四大分析師 1,000 萬實盤模擬倉即時戰績" },
        { label: "🔍 個股實戰診股", hint: "輸入 2330 / 台積電", cmd: "2330", desc: "含 K線力道(4紅2黑)、TDCC大戶、主動ETF、官方換股窗口" },
        { label: "📋 ETF 成分股／配息", hint: "00878 成分股 / 0056 配息", cmd: "00878 成分股", desc: "即時查任一 ETF 公開前十大成分股與官方配息紀錄" },
        { label: "🏦 個股被哪些 ETF 持有", hint: "2382 ETF / 廣達 ETF", cmd: "2382 ETF", desc: "反查任一檔台股被全市場哪些被動／主動 ETF 持有與金額" },
      ]
    ),
    makeCard(
      "🇺🇸 總裁專線總覽 (4/4)｜美股 HQ 戰情",
      "直接輸入任何美股英文代號（如 NVDA、AAPL、ORCL、PLTR）即時診股",
      "#1E3A8A",
      "#7DD3FC",
      [
        { label: "🇺🇸 美股大盤戰情", hint: "美股大盤 / 美股", cmd: "美股大盤", desc: "四大指數、DXY 美元、美債10Y、四大止穩燈與 11 板塊輪動" },
        { label: "💎 美股黃金擊球", hint: "美股擊球 / 黃金擊球", cmd: "美股擊球", desc: "落入便宜價／年線擊球區之核心美股（依 3M 打折排序）" },
        { label: "🐋 華爾街 5 大巨鯨", hint: "美股巨鯨 / 13F", cmd: "美股巨鯨", desc: "巴菲特、黃仁勳、木頭姐、Pelosi、對沖基金最新持股動向" },
        { label: "📅 美股重點財報", hint: "美股財報", cmd: "美股財報", desc: "近期重點美股財報行事曆（BMO/AMC、關鍵看點）" },
        { label: "👤 SEC 內部人動向", hint: "美股內部人 / SEC", cmd: "美股內部人", desc: "SEC Form 4 高管異常買賣與 10b5-1 例行排程警訊" },
        { label: "🎯 美股選擇權軋空", hint: "美股軋空", cmd: "美股軋空", desc: "VIX／Put-Call 恐慌溫度計與高空單軋空監控名單" },
        { label: "📐 美股 AI 形態圖卡", hint: "美股形態 / 美股K線", cmd: "美股形態", desc: "80 檔核心美股 W底／200MA破底翻／50MA帶量突破畫線 K 線圖" },
        { label: "🎯 美股多維共振", hint: "美股共振", cmd: "美股共振", desc: "同時命中黃金擊球×黑馬2.0×形態×放量之精華 3～8 檔" },
        { label: "⚡ 美股劇震台股連動", hint: "美股異動", cmd: "美股異動", desc: "昨夜暴漲暴跌美股龍頭＋點擊直開台股供應鏈夥伴" },
        { label: "🏆 美股勝率記分板", hint: "美股勝率", cmd: "美股勝率", desc: "四大美股策略 5/10/20 日真實歷史勝率與報酬追蹤" },
        { label: "⚖️ 美股雙雄 PK 對決", hint: "NVDA vs AVGO", cmd: "NVDA vs AVGO", desc: "同賽道二選一／換股並排對比估值、回檔、PEG、目標空間" },
        { label: "🔍 美股核心 80 檔診股", hint: "輸入 NVDA / TSLA", cmd: "NVDA", desc: "Yahoo 即時價＋3D估值＋訴訟/Form4＋一鍵跳查台股夥伴" },
      ]
    ),
  ];

  return {
    type: "flex",
    altText: `👑 總裁專線功能總覽（台股＋美股 27 項指令一覽表｜基準日 ${idx.trade_date || "--"}）`,
    quickReply: quickReplyItems(),
    contents: { type: "carousel", contents: bubbles },
  };
}

async function replyLine(replyToken, messages, accessToken, fallbackUid = "") {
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
    console.error("LINE HQ private reply error:", resp.status, errText);
    // 若解析 1 小時長 YouTube 影片超過 25 秒導致 replyToken 逾時，自動無縫改走 Push 送達總裁本人！
    if (fallbackUid && resp.status === 400 && /Invalid reply token/i.test(errText)) {
      await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ to: fallbackUid, messages }),
      });
    }
  }
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({ ok: true, bot: "MagicBall HQ Private Line Bot", status: "ready" });
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const secret = (process.env.LINE_HQ_CHANNEL_SECRET || "").trim();
  const accessToken = (process.env.LINE_HQ_CHANNEL_ACCESS_TOKEN || "").trim();
  const allowedUid = (process.env.LINE_HQ_ALLOWED_USER_ID || "").trim();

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
    return res.status(200).json({ ok: true, verified: true });
  }

  const idx = loadIndex();
  const usIdx = loadUsIndex();

  for (const ev of events) {
    if (ev.type !== "message" || ev.message?.type !== "text" || !ev.replyToken) {
      continue;
    }
    const uid = ev.source?.userId || "";
    const q = String(ev.message.text || "").trim();
    const qUpper = q.toUpperCase();

    // 查詢自己 LINE User ID（方便鎖定白名單）
    if (["MYID", "我的ID", "UID"].includes(qUpper)) {
      if (accessToken) {
        await replyLine(ev.replyToken, [{ type: "text", text: `🔐 您的專屬 LINE User ID：\n${uid}\n\n(可設定於 Vercel 環境變數 LINE_HQ_ALLOWED_USER_ID 鎖定僅限本人使用)`, quickReply: quickReplyItems() }], accessToken);
      }
      continue;
    }

    // 若已設定白名單，非本人一律不回覆實戰資料
    if (allowedUid && uid !== allowedUid) {
      if (accessToken) {
        await replyLine(ev.replyToken, [{ type: "text", text: "🔒 此為魔球 HQ 總裁私人內部專線，未授權帳號無法查詢。" }], accessToken);
      }
      continue;
    }

    let msgObj;
    if (["/?", "?", "？", "/HELP", "HELP", "MENU", "總覽", "功能", "功能總覽", "指令", "指令表", "選單", "說明"].includes(qUpper) || q === "功能表") {
      msgObj = buildCommandOverviewFlex(idx);
    } else if (/^授權\s+/.test(q)) {
      const parts = q.split(/\s+/);
      const targetUid = parts[1] || "";
      const roleKey = parseRoleInput(parts[2] || "");
      const days = parseInt(parts[3] || "30", 10) || 30;
      const note = parts.slice(4).join(" ");
      if (!targetUid || !roleKey) {
        msgObj = {
          type: "text",
          text: "⚠️ 格式：授權 <對方userId> <股東|普通|VIP> <天數> [備註]\n範例：授權 U123456... 股東 60 姐夫公司-王董",
          quickReply: quickReplyItems(),
        };
      } else {
        const gRes = await grantRole(targetUid, roleKey, days, note, "ceo_line");
        msgObj = {
          type: "text",
          text: gRes.ok
            ? `✅ 已授權開通成功！\n• 帳號：${gRes.user_id}\n• 身分：【${gRes.role_label}】\n• 效期：至 ${gRes.expires_at || "長期"}${gRes.note ? `\n• 備註：${gRes.note}` : ""}`
            : `❌ 授權失敗：${gRes.error}`,
          quickReply: quickReplyItems(),
        };
      }
    } else if (/^撤銷\s+/.test(q)) {
      const targetUid = (q.split(/\s+/)[1] || "").trim();
      const rRes = targetUid ? await revokeRole(targetUid) : { ok: false, error: "請輸入：撤銷 <對方userId>" };
      msgObj = {
        type: "text",
        text: rRes.ok ? `✅ 已撤銷權限，帳號 ${rRes.user_id} 已退回【公開免費版】。` : `❌ 撤銷失敗：${rRes.error}`,
        quickReply: quickReplyItems(),
      };
    } else if (/^發序號\s+/.test(q)) {
      const parts = q.split(/\s+/);
      const roleKey = parseRoleInput(parts[1] || "");
      const days = parseInt(parts[2] || "30", 10) || 30;
      const note = parts.slice(3).join(" ");
      if (!roleKey || roleKey === "free") {
        msgObj = {
          type: "text",
          text: "⚠️ 格式：發序號 <股東|普通|VIP> <天數> [備註]\n範例：發序號 股東 60 姐夫公司",
          quickReply: quickReplyItems(),
        };
      } else {
        const lRes = await createLicense(roleKey, days, note);
        msgObj = {
          type: "text",
          text: lRes.ok
            ? `🔑 單次綁定序號已產生（請直接轉貼給對方）：\n\n${lRes.code}\n\n• 身分：【${lRes.role_label}】\n• 天數：${lRes.days} 天${lRes.note ? `\n• 備註：${lRes.note}` : ""}\n• 對方於公開客戶版 LINE 直接貼上此序號即可開通。`
            : `❌ 產生序號失敗：${lRes.error}`,
          quickReply: quickReplyItems(),
        };
      }
    } else if (["會員名單", "授權名單", "會員管理"].includes(q)) {
      const lRes = await listMembers(15);
      msgObj = buildMemberListFlex(lRes, quickReplyItems());
    } else if (usIdx && ["美股擊球", "黃金擊球"].some((k) => q.includes(k))) {
      msgObj = buildUsGoldenPitchFlex(usIdx, quickReplyItems());
    } else if (usIdx && (["美股巨鯨", "美股13F"].some((k) => qUpper.includes(k)) || qUpper === "13F")) {
      msgObj = buildUsWhalesFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股財報"].some((k) => q.includes(k))) {
      msgObj = buildUsEarningsFlex(usIdx, quickReplyItems());
    } else if (usIdx && (["美股內部人", "內部人", "FORM4", "FORM 4"].some((k) => qUpper.includes(k)) || qUpper === "SEC")) {
      msgObj = buildUsInsidersFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股形態", "美股型態", "美股K線"].some((k) => qUpper.includes(k))) {
      msgObj = buildUsPatternRadarFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股共振"].some((k) => q.includes(k))) {
      msgObj = buildUsResonanceFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股異動", "美股劇震", "美股連動"].some((k) => q.includes(k))) {
      msgObj = buildUsSympathyFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股勝率", "美股戰績", "美股記分板"].some((k) => q.includes(k))) {
      msgObj = buildUsWinrateFlex(usIdx, quickReplyItems());
    } else if (usIdx && ["美股軋空", "軋空"].some((k) => q.includes(k))) {
      msgObj = buildUsSqueezeFlex(usIdx, quickReplyItems());
    } else if (usIdx && (["美股大盤", "美股盤勢", "美股戰情"].some((k) => q.includes(k)) || q === "美股")) {
      msgObj = buildUsMarketFlex(usIdx, quickReplyItems());
    } else if (["處置股", "處置", "關禁閉", "即將出關", "出關", "注意股"].some((k) => q.includes(k))) {
      msgObj = buildPunishAttentionFlex();
    } else if (["軋空", "券資比", "借券", "還券", "當沖", "隔日沖", "強制回補"].some((k) => q.includes(k))) {
      const sblTab = q.includes("借券") ? "sbl" : (q.includes("當沖") || q.includes("隔日沖") ? "daytrade" : "squeeze");
      msgObj = buildSblSqueezeFlex(quickReplyItems(), sblTab);
    } else if (["董監", "內部人", "申報轉讓", "大股東", "設質", "質押"].some((k) => q.includes(k))) {
      msgObj = buildInsiderFlex(quickReplyItems());
    } else if (["龍頭警示", "異動警示", "指標警示", "龍頭異動"].some((k) => q.includes(k))) {
      msgObj = buildBellwetherAlertsFlex();
    } else if (["重大事件", "事件簿", "重磅", "重磅事件", "重大消息"].some((k) => q.includes(k))) {
      msgObj = buildMajorEventsFlex();
    } else if (extractFirstUrl(q)) {
      // 🎙️ 總裁隨手丟入新聞／論壇網址或 YouTube 演講影片網址 ➔ AI 濃縮 ＋ 魔球籌碼驗屍官 ＋ 自動建檔追蹤勝率
      const gRes = await extractAndVerifySource({ url: extractFirstUrl(q), rawText: q, idx, usIdx, saveTrack: true });
      msgObj = buildGuruAlchemyFlex(gRes, quickReplyItems());
    } else if (["2027展望", "機構展望", "論壇熱詞", "熱詞雷達", "展望雷達"].some((k) => qUpper.includes(k))) {
      msgObj = buildInstOutlookFlex(loadInstOutlook(), quickReplyItems());
    } else if (["名家追蹤", "名家勝率", "冥燈榜", "名家榜", "論壇追蹤"].some((k) => q.includes(k))) {
      const pRes = await listGuruTracksWithLivePerf(idx, usIdx, 30);
      msgObj = buildGuruLeaderboardFlex(pRes, quickReplyItems());
    } else if (parseWhyMoverIntent(q, idx)) {
      msgObj = await buildWhyMoverFlex(parseWhyMoverIntent(q, idx), idx, quickReplyItems());
    } else if (["台美連動", "美股異動", "美股連動", "夜盤連動", "盤前連動"].some((k) => q.includes(k))) {
      msgObj = await buildUsTwLinkageFlex(quickReplyItems());
    } else if (["共振", "交叉選股", "多維共振", "排雷", "高檔排雷"].some((k) => q.includes(k))) {
      msgObj = buildResonanceCrossFlex(idx, q.includes("排雷"));
    } else if (["月漲幅", "月漲跌", "近一月", "一月族群", "月主流", "月飆股", "本月漲幅"].some((k) => q.includes(k))) {
      msgObj = buildWeeklyMomentumFlex(idx, true);
    } else if (["週漲幅", "周漲幅", "一週族群", "一周族群", "近一週", "近一周", "週主流", "退散"].some((k) => q.includes(k))) {
      msgObj = buildWeeklyMomentumFlex(idx, false);
    } else if (["3M新高", "3M新低", "新高新低", "3M創高", "3M破底", "3M"].includes(qUpper) || q.includes("3M新高") || q.includes("3M新低")) {
      msgObj = build3mHighLowFlex(idx);
    } else if (["早報", "今日早報", "開盤"].some((k) => q.includes(k))) {
      msgObj = buildMorningFlex(idx);
    } else if (["背離", "快勢盤", "快勢", "MACD", "KD"].some((k) => qUpper.includes(k))) {
      msgObj = buildFastMovesFlex(idx);
    } else if (["貢獻榜", "點數貢獻", "正貢獻", "負貢獻", "拉積盤", "權值貢獻"].some((k) => q.includes(k))) {
      msgObj = await buildContributionFlex(idx);
    } else if (["前50大", "前50", "50大", "台灣50", "臺灣50", "權值50", "0050排行"].some((k) => qUpper.includes(k))) {
      const sortByWeight = q.includes("權重");
      msgObj = await buildTw50LiveFlex(idx, sortByWeight);
    } else if (["資金流向", "主流", "族群", "資金"].some((k) => q.includes(k))) {
      const forceLive = q.includes("盤中") || q.includes("即時");
      msgObj = await buildMoneyFlowFlex(idx, forceLive);
    } else if (["主動ETF", "主動", "買甚麼", "買什麼"].some((k) => qUpper.includes(k))) {
      msgObj = buildActiveEtfFlex(idx);
    } else if (["大戶", "集保", "籌碼異動", "千張", "400張"].some((k) => q.includes(k))) {
      msgObj = buildWhaleFlex(idx);
    } else if (["營收", "月增", "年增", "財報"].some((k) => q.includes(k))) {
      const wantAllRev = qUpper.includes("20") || q.includes("全") || q.includes("展開");
      msgObj = buildRevenueGemsFlex(idx, wantAllRev);
    } else if (["巴菲特", "價值選股", "護城河", "BUFFETT"].some((k) => qUpper.includes(k))) {
      const wantAllBuf = qUpper.includes("20") || q.includes("全") || q.includes("展開");
      msgObj = buildBuffettFlex(idx, wantAllBuf);
    } else if (["近期焦點", "行事曆", "大事", "焦點"].some((k) => q.includes(k))) {
      msgObj = buildCalendarFlex(idx);
    } else if (["大盤", "盤勢", "市場"].some((k) => q.includes(k))) {
      msgObj = buildMarketFlex(idx);
    } else if (/^(00\d{2,4}[A-Z]?)\s*(刪除|剔除)/.test(qUpper)) {
      const mDel = qUpper.match(/^(00\d{2,4}[A-Z]?)/);
      msgObj = buildOfficialRebalancesFlex(idx, mDel[1], "deletes");
    } else if (/^(00\d{2,4}[A-Z]?)\s*(換股|定審|新增|納入)/.test(qUpper)) {
      const mReb = qUpper.match(/^(00\d{2,4}[A-Z]?)/);
      msgObj = buildOfficialRebalancesFlex(idx, mReb[1], "both");
    } else if (["最近換股", "近期換股", "誰在換股", "換股名單", "換股明細", "官方換股", "換股"].some((k) => q.includes(k))) {
      msgObj = buildOfficialRebalancesFlex(idx, "", "adds");
    } else if (["吃豆腐", "豆腐"].some((k) => q.includes(k))) {
      const wantAll = qUpper.includes("20") || q.includes("全") || q.includes("有誰") || q.includes("全部") || q.includes("明細");
      msgObj = buildTofuFlex(idx, wantAll);
    } else if (["TOP5", "TOP 5", "TOP3", "TOP 3", "精選", "推薦"].some((k) => qUpper.includes(k))) {
      msgObj = buildTop3Flex(idx);
    } else if (["黑馬", "雷達"].some((k) => q.includes(k))) {
      msgObj = buildDarkHorseFlex(idx);
    } else if (["CBAS", "選擇權", "百元價"].some((k) => qUpper.includes(k))) {
      msgObj = buildCbasFlex(idx);
    } else if (["CB", "可轉債"].some((k) => qUpper.includes(k))) {
      msgObj = buildCbFlex(idx);
    } else if (["爆量", "量滾量", "出量"].some((k) => q.includes(k))) {
      msgObj = buildPatternRadarFlex(idx, "volume");
    } else if (["60分", "MA60"].some((k) => qUpper.includes(k))) {
      msgObj = buildPatternRadarFlex(idx, "ma60");
    } else if (["形態", "型態", "W底", "頭肩", "三角"].some((k) => qUpper.includes(k))) {
      msgObj = buildPatternRadarFlex(idx, "all");
    } else if (["抽籤", "新股", "申購", "IPO"].some((k) => qUpper.includes(k))) {
      msgObj = buildIpoLotteryFlex(idx);
    } else if (["興櫃", "ESB"].some((k) => qUpper.includes(k))) {
      msgObj = buildEsbFlex(idx);
    } else if (["模擬倉", "戰績", "1000萬"].some((k) => q.includes(k))) {
      msgObj = buildTournamentFlex(idx);
    } else {
      // 優先檢查是否查詢 ETF 成分股或配息（例如：00878 成分股、0056 配息），或反查個股被哪些 ETF 持有（例如：2382 ETF、廣達 ETF）
      const stockHolderIntent = parseStockEtfHolderIntent(q, idx);
      const etfIntent = stockHolderIntent ? null : parseEtfIntent(q, idx);
      if (stockHolderIntent) {
        const sCode = stockHolderIntent.code;
        const stInfo = idx.stocks?.[sCode] || {};
        const hData = await fetchStockEtfHolders(sCode);
        msgObj = buildStockEtfHoldersFlex(sCode, stInfo.n || "", Number(stInfo.p || 0), hData, quickReplyItems());
      } else if (etfIntent) {
        const etfCode = etfIntent.code;
        const etfSt = idx.stocks?.[etfCode] || {};
        if (etfIntent.mode === "holdings") {
          const hData = await fetchEtfHoldings(etfCode);
          msgObj = buildEtfHoldingsFlex(etfCode, etfSt.n || "", hData, quickReplyItems());
        } else {
          const dData = await fetchEtfDividends(etfCode);
          msgObj = buildEtfDividendFlex(etfCode, etfSt.n || "", dData, Number(etfSt.p || 0), quickReplyItems());
        }
      } else {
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
      } else if (code) {
        const live = await fetchLiveYahooQuote(code, "");
        if (live) {
          const fallbackS = {
            n: live.shortName || (code.startsWith("00") ? `台股 ETF ${code}` : `台股 ${code}`),
            m: live.marketLabel || "上市",
            ind: code.startsWith("00") ? "台股掛牌 ETF 即時報價" : "即時公開行情",
            st: 0,
            sc: 0,
            p: live.price,
            c: live.chgPct,
          };
          msgObj = buildStockFlex(code, fallbackS, live, idx.trade_date);
        } else {
          msgObj = {
            type: "text",
            text: `查無代號「${code}」之台股即時報價，請確認代號是否正確（例如：2330、00878、00662、00640L）。`,
            quickReply: quickReplyItems(),
          };
        }
      } else if (parseUsVsIntent(qUpper)) {
        // ⚖️ 美股雙雄 PK 對決卡（例如：NVDA vs AVGO、MSFT PK GOOGL）
        const { symA, symB } = parseUsVsIntent(qUpper);
        const sA = usIdx?.stocks?.[symA] || null;
        const sB = usIdx?.stocks?.[symB] || null;
        const [liveA, liveB] = await Promise.all([
          fetchLiveUsYahooQuote(symA),
          fetchLiveUsYahooQuote(symB),
        ]);
        if ((sA || liveA) && (sB || liveB)) {
          msgObj = buildUsPkFlex(symA, sA, liveA, symB, sB, liveB, usIdx, quickReplyItems());
        } else {
          msgObj = {
            type: "text",
            text: `查無「${symA}」或「${symB}」之美股報價，請確認英文代號是否正確（例如：NVDA vs AVGO）。`,
            quickReply: quickReplyItems(),
          };
        }
      } else if (isUsTickerQuery(qUpper)) {
        // 🇺🇸 美股英文代號自動分流：核心 80 檔深度診股卡 / 非核心全美股 Yahoo 即時報價卡
        const usStock = usIdx?.stocks?.[qUpper] || null;
        const usLive = await fetchLiveUsYahooQuote(qUpper);
        if (usStock || usLive) {
          msgObj = buildUsStockFlex(qUpper, usStock, usLive, usIdx?.updated_at, quickReplyItems());
        } else {
          msgObj = {
            type: "text",
            text: `查無美股代號「${qUpper}」之即時報價，請確認英文代號是否正確（例如：NVDA、AAPL、TSLA、PLTR、ORCL、QQQ）。`,
            quickReply: quickReplyItems(),
          };
        }
      } else {
        msgObj = {
          type: "text",
          text:
            `👑 魔球 HQ 總裁專線已待命！（台股 ${idx.stock_count} 檔 ＋ 🇺🇸 美股核心 ${usIdx?.stock_count || 80} 檔）\n\n` +
            `• 輸入台股代號／股名（如 2317、奇鋐）➔ 完整台股實戰診股卡\n` +
            `• 輸入美股英文代號（如 NVDA、PLTR、ORCL、QQQ）➔ 🇺🇸 美股即時報價＋3D估值診股卡\n` +
            `• 美股大盤 ／ 美股擊球 ／ 美股巨鯨 ／ 美股財報 ／ 美股內部人 ／ 美股軋空 ➔ 🇺🇸 美股 HQ 戰情\n` +
            `• 輸入 /? 或 總覽 ➔ 互動式 4 大卡 27 項完整指令總覽`,
          quickReply: quickReplyItems(),
        };
      }
      }
    }

    if (accessToken) {
      await replyLine(ev.replyToken, [msgObj], accessToken, uid);
    }
  }

  return res.status(200).json({ ok: true });
};

module.exports.config = {
  api: {
    bodyParser: false,
  },
};
