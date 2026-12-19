const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  parseEtfIntent,
  fetchEtfHoldings,
  fetchEtfDividends,
  buildEtfHoldingsFlex,
  buildEtfDividendFlex,
  buildEtfQuickButtonsRow,
} = require("../lib/etf-info");
const {
  touchUser,
  getMember,
  redeemLicense,
  buildMemberStatusFlex,
} = require("../lib/member-auth");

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
      { type: "action", action: { type: "message", label: "📊 盤後大盤數據", text: "大盤" } },
      { type: "action", action: { type: "message", label: "📅 近期焦點", text: "近期焦點" } },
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
  const priceLabel = live ? "⏱️ 延遲參考價 (非即時)" : `📅 官方盤後收盤 (${tradeDate})`;
  const chgColor = chg > 0 ? "#DC2626" : chg < 0 ? "#16A34A" : "#475569";
  const headerBg = "#0F172A";

  const subTitle = s.ind ? `公開財報與技術位階統計 ｜ ${s.ind}` : "公開行情與籌碼數據統計";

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

  // Valuation & Fundamentals (100% 公開客觀財報數據)
  if (s.pe || s.yd || s.yoy) {
    bodyContents.push({
      type: "text",
      text: `本益比 ${s.pe || "--"}x ｜ 殖利率 ${s.yd || "--"}% ｜ 月營收 YoY ${fmtSigned(s.yoy, "%")}`,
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

  // 公開指數定期審核官方公告揭示（僅限已正式公告成分股異動、純客觀事實中性描述、到期自動隱藏）
  const twTodayIso = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const activeReb = (s.er || []).filter((x) => !x.end_iso || twTodayIso <= x.end_iso);
  if (activeReb.length > 0) {
    for (const rb of activeReb) {
      const isDel = rb.act === "del";
      const dayNote = rb.days > 1 ? `過渡調整期 ${rb.days} 個交易日` : "單日調整生效";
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
              ? `📢 公開指數調整公告：${rb.etf} 定期審核刪除`
              : `📢 公開指數調整公告：${rb.etf} 定期審核納入`,
            size: "xs",
            weight: "bold",
            color: isDel ? "#B91C1C" : "#1D4ED8",
            wrap: true,
          },
          {
            type: "text",
            text: `公告調整期 ${rb.start}～${rb.end}（${dayNote}）｜純公開資訊揭示`,
            size: "xxs",
            color: isDel ? "#991B1B" : "#1E40AF",
            margin: "xs",
            wrap: true,
          },
        ],
      });
    }
  }

  // 純歷史公開統計座標（歷史本益比河流 / 近1月與近3月歷史成交高低 / 公開均線 20MA・60MA，100% 客觀事實無投資建議）
  const hr = s.hr || {};
  const hasPeRiver = s.cp > 0 && s.fp > 0 && s.ep > 0;
  const has1m = hr.l1 > 0 && hr.h1 > 0;
  const has3m = hr.l3 > 0 && hr.h3 > 0;
  const hasMa = s.ta && (s.ta.m20 > 0 || s.ta.m60 > 0);
  if (hasPeRiver || has1m || has3m || hasMa) {
    const coordRows = [];
    if (hasPeRiver) {
      coordRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "歷史本益比河流(低/中/高)", size: "xxs", color: "#64748B", flex: 5, adjustMode: "shrink-to-fit" },
          { type: "text", text: `${s.cp} / ${s.fp} / ${s.ep}`, size: "xxs", weight: "bold", color: "#334155", align: "end", flex: 5, adjustMode: "shrink-to-fit" },
        ],
      });
    }
    if (has1m) {
      coordRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "近 1 月歷史高低區間", size: "xxs", color: "#64748B", flex: 5 },
          { type: "text", text: `${hr.l1} ~ ${hr.h1} 元`, size: "xxs", weight: "bold", color: "#0F172A", align: "end", flex: 5, adjustMode: "shrink-to-fit" },
        ],
      });
    }
    if (has3m) {
      const ddTxt = hr.dd3 ? ` (距高${hr.dd3}%)` : "";
      coordRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "近 3 月歷史高低區間", size: "xxs", color: "#64748B", flex: 5 },
          { type: "text", text: `${hr.l3} ~ ${hr.h3} 元${ddTxt}`, size: "xxs", weight: "bold", color: "#1E40AF", align: "end", flex: 5, adjustMode: "shrink-to-fit" },
        ],
      });
    }
    if (hasMa) {
      coordRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "公開均線 (月線/季線)", size: "xxs", color: "#64748B", flex: 5 },
          { type: "text", text: `${s.ta.m20 || "--"} / ${s.ta.m60 || "--"} 元`, size: "xxs", weight: "bold", color: "#059669", align: "end", flex: 5, adjustMode: "shrink-to-fit" },
        ],
      });
    }
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: "📐 歷史區間與公開統計座標",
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
      contents: coordRows,
    });
  }

  // Technical Analysis (if cached — 純公開技術指標客觀狀態，不含任何衍生價位參考)
  if (s.ta) {
    const taLines = [];
    if (s.ta.tr) taLines.push(`趨勢型態：${s.ta.tr}`);
    if (s.ta.mc) taLines.push(`MACD：${s.ta.mc}`);
    if (s.ta.ma) taLines.push(`均線排列：${s.ta.ma}`);
    if (taLines.length > 0) {
      bodyContents.push({ type: "separator", margin: "md" });
      bodyContents.push({
        type: "text",
        text: `📈 技術指標統計 (量化分 ${s.ta.sc ?? "--"}/100)`,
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
      text: "🏦 三大法人與融資公開籌碼",
      size: "xs",
      weight: "bold",
      color: "#0369A1",
      margin: "md",
    });
    const chipLines = [];
    if (s.fl !== undefined || s.tl !== undefined) {
      chipLines.push(`外資 ${fmtSigned(s.fl, "張")} ｜ 投信 ${fmtSigned(s.tl, "張")}`);
    }
    if (s.ct) chipLines.push(`籌碼統計：${s.ct}`);
    if (s.md !== undefined) {
      chipLines.push(`融資單日增減：${fmtSigned(s.md, "張")}${s.ma_tag ? ` (${s.ma_tag})` : ""}`);
    }
    if (s.etf) chipLines.push(`主動式 ETF 公開持有：${s.etf} 檔`);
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
    altText: `${s.n}(${code}) ${price}元 (${fmtSigned(chg, "%")})｜公開財報與技術位階統計`,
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
            text: subTitle,
            color: "#CBD5E1",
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
          return etfRow ? [...bodyContents, etfRow] : bodyContents;
        })(),
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "魔球量化數據工具 ｜ 僅彙整公開財報與技術指標運算，無買賣推介之意",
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

function buildTop3Flex(idx) {
  const picks = idx.top3 || [];
  if (!picks.length) {
    return { type: "text", text: "今日尚未完成盤後多因子量化篩選，請於盤後更新後再查詢。", quickReply: quickReplyItems() };
  }
  const rows = picks.map((p, i) => {
    const st = idx.stocks?.[String(p.code)] || {};
    const statParts = [];
    if (st.pe) statParts.push(`PE ${st.pe}x`);
    if (st.dy) statParts.push(`殖利率 ${st.dy}%`);
    if (st.yoy !== undefined && st.yoy !== null) statParts.push(`月營收 YoY ${fmtSigned(st.yoy, "%")}`);
    const chipParts = [];
    if (st.fl !== undefined) chipParts.push(`外資 ${fmtSigned(st.fl, "張")}`);
    if (st.tl !== undefined) chipParts.push(`投信 ${fmtSigned(st.tl, "張")}`);
    return {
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
        ...(statParts.length ? [{
          type: "text",
          text: statParts.join(" ｜ "),
          size: "xxs",
          color: "#334155",
          margin: "xs",
          wrap: true,
        }] : []),
        ...(chipParts.length ? [{
          type: "text",
          text: chipParts.join(" ｜ "),
          size: "xxs",
          color: "#0369A1",
          margin: "xs",
          wrap: true,
        }] : []),
      ],
    };
  });

  return {
    type: "flex",
    altText: `魔球量化多因子條件快篩 (${idx.trade_date})`,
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
          { type: "text", text: "📈 今日量化多因子條件快篩", color: "#93C5FD", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選任一列看公開數據統計`, color: "#CBD5E1", size: "xs", margin: "xs" },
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
            text: "魔球量化數據工具 ｜ 純程式條件篩選統計，無買賣推介之意",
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

function buildMarketFlex(idx) {
  const m = idx.market || {};
  const taiex = m.taiex || {};
  const inst = m.inst || {};
  const br = m.breadth || {};
  const breadthLine = br.total
    ? `🌡️ 全市場騰落：上漲 ${br.up} ｜ 平盤 ${br.flat} ｜ 下跌 ${br.down}（漲停 ${br.limit_up} / 跌停 ${br.limit_down}）`
    : null;
  const lines = [
    taiex.close ? `加權指數：${taiex.close} (${taiex.change || ""})` : null,
    taiex.volume ? `成交值：${taiex.volume}` : null,
    breadthLine,
    inst.foreign ? `外資：${inst.foreign} ｜ 投信：${inst.trust || "--"}` : null,
    m.summary ? `\n${m.summary}` : null,
  ].filter(Boolean);

  return {
    type: "flex",
    altText: `魔球大盤公開數據快訊 (${m.date || idx.trade_date})`,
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
          { type: "text", text: `📊 台股大盤公開數據 (${m.date || idx.trade_date})`, color: "#FFFFFF", weight: "bold", size: "md" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        contents: [
          { type: "text", text: lines.join("\n") || "尚無最新大盤公開快訊", size: "xs", color: "#1E293B", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        spacing: "xs",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#1E40AF",
            height: "sm",
            action: { type: "uri", label: "📄 開啟盤後量化統計快訊", uri: m.report_url || "https://stock-daily-brief.vercel.app/" },
          },
          {
            type: "text",
            text: "魔球量化數據工具 ｜ 僅彙整公開行情資訊，無買賣推介之意",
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

function buildDarkHorseFlex(idx) {
  const list = idx.dark_horses || [];
  if (!list.length) {
    return { type: "text", text: "目前尚無量價異動快篩快取資料，請先於盤後更新。", quickReply: quickReplyItems() };
  }
  const rows = list.slice(0, 5).map((x, i) => {
    const st = idx.stocks?.[String(x.code)] || {};
    const statParts = [];
    if (st.pe) statParts.push(`PE ${st.pe}x`);
    if (st.yoy !== undefined && st.yoy !== null) statParts.push(`月營收 YoY ${fmtSigned(st.yoy, "%")}`);
    if (st.fl !== undefined) statParts.push(`外資 ${fmtSigned(st.fl, "張")}`);
    if (st.tl !== undefined) statParts.push(`投信 ${fmtSigned(st.tl, "張")}`);
    return {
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
        ...(x.tag ? [{
          type: "text",
          text: `條件標記：${x.tag}`,
          size: "xxs",
          color: "#7C3AED",
          weight: "bold",
          margin: "xs",
          wrap: true,
        }] : []),
        ...(statParts.length ? [{
          type: "text",
          text: statParts.join(" ｜ "),
          size: "xxs",
          color: "#334155",
          margin: "xs",
          wrap: true,
        }] : []),
      ],
    };
  });

  return {
    type: "flex",
    altText: `🔍 量化條件快篩：量價與營收追蹤 (${idx.trade_date})`,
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
          { type: "text", text: "🔍 量化條件快篩：量價與營收", color: "#F5D0FE", weight: "bold", size: "lg" },
          { type: "text", text: `基準日：${idx.trade_date} ｜ 點選任一列看公開數據統計`, color: "#E9D5FF", size: "xs", margin: "xs" },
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
            text: "魔球量化數據工具 ｜ 純程式條件篩選統計，無買賣推介之意",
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

function buildMorningFlex(idx) {
  const mb = idx.morning_brief || {};
  if (!mb.date && !(mb.headlines || []).length) {
    return { type: "text", text: "尚無最新早盤國際行情摘要，請稍後再試。", quickReply: quickReplyItems() };
  }
  const contents = [];
  if (mb.theme) {
    contents.push({
      type: "text",
      text: mb.theme,
      size: "xs",
      weight: "bold",
      color: "#0F172A",
      wrap: true,
    });
  }
  const usRows = (mb.us_rows || []).slice(0, 5);
  if (usRows.length) {
    contents.push({ type: "separator", margin: "md" });
    contents.push({
      type: "text",
      text: "🌐 昨夜美股與宏觀公開指標",
      size: "xs",
      weight: "bold",
      color: "#1E40AF",
      margin: "md",
    });
    for (const r of usRows) {
      contents.push({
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
    contents.push({ type: "separator", margin: "md" });
    contents.push({
      type: "text",
      text: "📰 今日國際與台股焦點快訊",
      size: "xs",
      weight: "bold",
      color: "#B45309",
      margin: "md",
    });
    heads.forEach((h, i) => {
      contents.push({
        type: "text",
        text: `${i + 1}. ${h}`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    });
  }

  return {
    type: "flex",
    altText: `🌅 國際行情與早盤焦點速覽 (${mb.date || idx.trade_date})`,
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
          { type: "text", text: `🌅 今日早盤國際行情速覽 (${mb.date || idx.trade_date})`, color: "#FEF3C7", weight: "bold", size: "md", wrap: true },
          { type: "text", text: "公開市場美股收盤與財經快訊整理", color: "#FDE68A", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "魔球量化數據工具 ｜ 本訊息為公開財經資訊彙整，無買賣推介之意，投資請自負風險",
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

function buildCalendarFlex(idx) {
  const evs = idx.calendar_events || [];
  if (!evs.length) {
    return { type: "text", text: "尚無近期公開財經行事曆資料。", quickReply: quickReplyItems() };
  }
  const rows = evs.slice(0, 7).map((e, i) => {
    const flag = e.market === "美股" ? "🇺🇸" : e.market === "台股" ? "🇹🇼" : "🌐";
    const dateColor = e.market === "美股" ? "#1D4ED8" : "#B45309";
    const headerContents = [
      {
        type: "text",
        text: `${flag} ${e.date || "--"}`,
        weight: "bold",
        size: "xs",
        color: dateColor,
        flex: 6,
        adjustMode: "shrink-to-fit",
      },
    ];
    if (e.tag) {
      headerContents.push({
        type: "text",
        text: String(e.tag),
        size: "xxs",
        weight: "bold",
        color: "#7C3AED",
        align: "end",
        flex: 4,
        adjustMode: "shrink-to-fit",
      });
    }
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
          contents: headerContents,
        },
        {
          type: "text",
          text: String(e.title || "公開財經日程"),
          size: "xs",
          color: "#0F172A",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
      ],
    };
  });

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
          { type: "text", text: "公開財經日程彙整（美股數據・央行會議・ETF 定審）", color: "#C7D2FE", size: "xxs", margin: "xs", wrap: true },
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
            text: "魔球量化數據工具 ｜ 本訊息為公開財經日程彙整，無買賣推介之意",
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
    const uid = ev.source?.userId || "";
    const q = String(ev.message.text || "").trim();
    const qUpper = q.toUpperCase();
    // 靜默記錄互動用戶識別碼與暱稱（不影響回覆速度與既有免費功能）
    await touchUser(uid, accessToken);
    let msgObj;

    if (["MYID", "我的ID", "UID"].includes(qUpper)) {
      msgObj = {
        type: "text",
        text: `🔑 您的 LINE 專屬識別碼：\n${uid}\n\n（可將此識別碼提供給管理員協助開通會員權限；本服務僅以識別碼辨識權限效期，不收集其他個資。）`,
        quickReply: quickReplyItems(),
      };
    } else if (["我的權限", "會員狀態", "會員權限", "權限"].includes(q)) {
      const mInfo = await getMember(uid);
      msgObj = buildMemberStatusFlex(mInfo, uid, quickReplyItems());
    } else if (/^(序號\s*)?(MB-[A-Z0-9]+-[A-Z0-9]+)$/.test(qUpper)) {
      const mLic = qUpper.match(/(MB-[A-Z0-9]+-[A-Z0-9]+)/);
      const rRes = await redeemLicense(uid, mLic[1], accessToken);
      msgObj = {
        type: "text",
        text: rRes.ok
          ? `🎉 序號開通成功！\n• 目前身分：【${rRes.role_label}】\n• 有效期限：至 ${rRes.expires_at}（${rRes.days} 天）\n\n隨時輸入「我的權限」可查閱有效期限。`
          : `⚠️ ${rRes.error}`,
        quickReply: quickReplyItems(),
      };
    } else if (["早報", "今日早報", "美股", "開盤"].some((k) => q.includes(k))) {
      msgObj = buildMorningFlex(idx);
    } else if (["大盤", "盤勢", "市場", "行情"].includes(q)) {
      msgObj = buildMarketFlex(idx);
    } else if (["多因子", "多因子快篩", "條件篩選", "量價快篩", "量價異動", "量價異動快篩", "量價"].includes(q)) {
      msgObj = {
        type: "text",
        text:
          `ℹ️ 本公開查詢工具僅提供「主動輸入個股查詢」與「大盤／總經公開資訊」，不提供任何個股篩選或名單推介功能。\n\n` +
          `📌 請直接輸入您想查詢的股票代號或名稱（例如：2330、鴻海、00878），即可查閱該檔公開盤後數據與籌碼統計。`,
        quickReply: quickReplyItems(),
      };
    } else if (["近期焦點", "行事曆", "大事", "焦點"].some((k) => q.includes(k))) {
      msgObj = buildCalendarFlex(idx);
    } else {
      // 優先檢查是否查詢 ETF 成分股或配息（例如：00878 成分股、0056 配息）
      const etfIntent = parseEtfIntent(q, idx);
      if (etfIntent) {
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
      // 嘗試比對代號（4~6碼英數字）或股票名稱
      const codeMatch = qUpper.match(/^([0-9]{4,6}[A-Z]?)$/);
      let code = codeMatch ? codeMatch[1] : idx.name_to_code?.[q];
      if (!code && q.length >= 2) {
        const hitName = Object.keys(idx.name_to_code || {}).find((n) => n.includes(q));
        if (hitName) code = idx.name_to_code[hitName];
      }

      if (code && idx.stocks?.[code]) {
        // 公開合規版：直接使用證交所／櫃買中心官方盤後收盤數據（不轉發盤中即時報價，嚴守行情授權規範）
        const s = idx.stocks[code];
        msgObj = buildStockFlex(code, s, null, idx.trade_date);
      } else if (code) {
        // 未收錄之 ETF 備援：僅使用 Yahoo 延遲報價（約延遲 20 分鐘，明確標示非即時行情）
        const live = await fetchLiveYahooQuote(code, "");
        if (live) {
          const fallbackS = {
            n: live.shortName || (code.startsWith("00") ? `台股 ETF ${code}` : `台股 ${code}`),
            m: live.marketLabel || "上市",
            ind: code.startsWith("00") ? "台股掛牌 ETF 延遲參考行情" : "公開延遲參考行情",
            p: live.price,
            c: live.chgPct,
          };
          msgObj = buildStockFlex(code, fallbackS, live, idx.trade_date);
        } else {
          msgObj = {
            type: "text",
            text: `查無代號「${code}」之公開行情資料，請確認代號是否正確（例如：2330、00878、00662、00640L）。`,
            quickReply: quickReplyItems(),
          };
        }
      } else {
        msgObj = {
          type: "text",
          text:
            `📊 魔球量化數據查詢工具（已收錄 ${idx.stock_count} 檔，盤後基準日 ${idx.trade_date}）\n\n` +
            `📌 請直接輸入：\n` +
            `• 股票代號或名稱（例如：2330、鴻海、00878）➔ 盤後公開數據與籌碼統計\n` +
            `• 00878 成分股 ／ 0056 配息 ➔ ETF 公開前十大成分股與配息紀錄\n` +
            `• 早報 ➔ 國際美股收盤與財經快訊速覽\n` +
            `• 大盤 ➔ 盤後大盤與三大法人公開統計\n` +
            `• 近期焦點 ➔ 台美股近期重大財經行事曆\n\n` +
            `※ 本工具僅呈現公開盤後統計與延遲參考資訊（非即時行情），不提供個股篩選或任何買賣推介。`,
          quickReply: quickReplyItems(),
        };
      }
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
