/**
 * lib/etf-info.js
 * 台股 ETF 公開前十大成分股 ＆ 官方配息紀錄即時查詢模組（純客觀公開資料，適用客戶版與總裁專線）
 *
 * 資料來源：
 * 1. 配息紀錄：優先證交所官方 ETF 分配收益 API (twse.com.tw/rwd/zh/ETF/etfDiv)，
 *    上櫃／債券 ETF 自動備援 Yahoo Finance 歷史配息事件 (events=div)。
 * 2. 前十大成分股：MoneyDJ 公開 ETF 持股揭露表 (Basic0007.xdjhtm)，支援上市／上櫃與主動式 ETF。
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function getTaipeiTodayISO() {
  const nowTw = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
  const y = nowTw.getFullYear();
  const m = String(nowTw.getMonth() + 1).padStart(2, "0");
  const d = String(nowTw.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseRocDateToISO(rocStr) {
  const s = String(rocStr || "").trim();
  const m = s.match(/(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) {
    const y = Number(m[1]) + 1911;
    const mo = String(Number(m[2])).padStart(2, "0");
    const da = String(Number(m[3])).padStart(2, "0");
    return `${y}-${mo}-${da}`;
  }
  const m2 = s.match(/(\d{2,3})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m2) {
    const y = Number(m2[1]) < 1911 ? Number(m2[1]) + 1911 : Number(m2[1]);
    const mo = String(Number(m2[2])).padStart(2, "0");
    const da = String(Number(m2[3])).padStart(2, "0");
    return `${y}-${mo}-${da}`;
  }
  return "";
}

function fmtIsoSlash(iso) {
  return iso ? iso.replace(/-/g, "/") : "--";
}

function fmtIsoMonth(iso) {
  if (!iso || iso.length < 7) return "--";
  return `${iso.slice(0, 4)}/${iso.slice(5, 7)} 月`;
}

function stripHtmlTags(str) {
  return String(str || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 解析使用者是否查詢 ETF 成分股或配息
 * 例：「00878 成分股」、「0056配息」、「00919 股息」、「00981A 持股」
 */
function parseEtfIntent(rawText, idx) {
  const q = String(rawText || "").trim();
  if (!q) return null;

  const isHoldings = /(成分股|成份股|持股|前十大|前10大|權重)/.test(q);
  const isDividend = /(配息|股息|除息|股利|殖利率)/.test(q);
  if (!isHoldings && !isDividend) return null;

  const mode = isHoldings ? "holdings" : "dividend";
  const cleaned = q
    .replace(/(成分股|成份股|持股|前十大|前10大|權重|配息|股息|除息|股利|殖利率|查詢|查|明細|紀錄|記錄|最新)/g, " ")
    .trim();
  const upper = cleaned.toUpperCase();

  // 1. 直接匹配 ETF 代號（例如 00878、00981A、00937B、00631L）
  const codeMatch = upper.match(/\b(00[0-9]{2,4}[A-Z]?)\b/);
  if (codeMatch) {
    return { code: codeMatch[1], mode };
  }

  // 2. 名稱反查（僅限 00 開頭之 ETF）
  if (cleaned.length >= 2 && idx?.name_to_code) {
    const exact = idx.name_to_code[cleaned];
    if (exact && String(exact).startsWith("00")) {
      return { code: String(exact), mode };
    }
    const hitName = Object.keys(idx.name_to_code).find(
      (n) => n.includes(cleaned) && String(idx.name_to_code[n]).startsWith("00")
    );
    if (hitName) {
      return { code: String(idx.name_to_code[hitName]), mode };
    }
  }
  return null;
}

/**
 * 即時抓取 ETF 前十大成分股（MoneyDJ 公開揭露表）
 */
async function fetchEtfHoldings(code) {
  const c = String(code || "").trim().toUpperCase();
  const candidates = [`${c}.TW`, `${c}.TWO`];

  for (const etfId of candidates) {
    const url = `https://www.moneydj.com/ETF/X/Basic/Basic0007.xdjhtm?etfid=${encodeURIComponent(etfId)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: controller.signal,
      });
      if (!resp.ok) continue;
      const html = await resp.text();

      const dateMatch = html.match(/資料日期[：:]\s*([0-9\/\-]+)/);
      const dataDate = dateMatch ? dateMatch[1] : "";

      const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
      const holdings = [];
      const seen = new Set();

      for (const tr of trMatches) {
        const tdMatches = tr.match(/<td[\s\S]*?<\/td>/gi);
        if (!tdMatches || tdMatches.length < 2) continue;
        const c0 = stripHtmlTags(tdMatches[0]);
        const c1 = stripHtmlTags(tdMatches[1]).replace(/[,%]/g, "");
        const weight = parseFloat(c1);
        if (!c0 || Number.isNaN(weight) || weight <= 0 || weight > 100) continue;
        if (/^(合計|總計|現金|期貨|其他|小計)/.test(c0)) continue;

        // 過濾出個股／債券列（通常含代號括號，如 中信金(2891.TW) 或美股/債券名稱）
        const codeM = c0.match(/[\(（]([0-9A-Z]+)(?:\.TW|\.TWO)?[\)）]/i);
        const stockCode = codeM ? codeM[1].toUpperCase() : "";
        const stockName = c0.replace(/[\(（][^)）]+[\)）]/g, "").trim() || c0;
        if (stockName.length > 36) continue;

        const key = `${stockCode || stockName}`;
        if (seen.has(key)) continue;
        seen.add(key);

        holdings.push({
          name: stockName,
          code: stockCode,
          weightPct: Math.round(weight * 100) / 100,
        });
        if (holdings.length >= 10) break;
      }

      if (holdings.length > 0) {
        const top10Total = Math.round(holdings.reduce((acc, h) => acc + h.weightPct, 0) * 100) / 100;
        return {
          code: c,
          dataDate,
          holdings,
          top10TotalWeight: top10Total,
          sourceLabel: "公開資訊揭露 (MoneyDJ)",
        };
      }
    } catch (_) {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * 即時抓取 ETF 配息紀錄（優先證交所官方 etfDiv API，備援 Yahoo Finance）
 */
async function fetchEtfDividends(code) {
  const c = String(code || "").trim().toUpperCase();
  const todayISO = getTaipeiTodayISO();

  // 1. 優先：證交所官方 ETF 分配收益 API（含最新已公告尚未除息之期別、發放日、精準金額）
  {
    const url = `https://www.twse.com.tw/rwd/zh/ETF/etfDiv?stkNo=${encodeURIComponent(c)}&response=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: controller.signal,
      });
      if (resp.ok) {
        const json = await resp.json();
        const rows = Array.isArray(json?.data) ? json.data : [];
        const parsed = [];
        let etfName = "";

        for (const r of rows) {
          if (!Array.isArray(r) || r.length < 6) continue;
          if (!etfName && r[1]) etfName = String(r[1]).trim();
          const exIso = parseRocDateToISO(r[2]);
          const payIso = parseRocDateToISO(r[4]);
          const amt = parseFloat(String(r[5] || "").replace(/,/g, ""));
          if (!exIso || Number.isNaN(amt)) continue;
          parsed.push({
            exDateISO: exIso,
            exDate: fmtIsoSlash(exIso),
            payDate: fmtIsoSlash(payIso),
            monthLabel: fmtIsoMonth(exIso),
            amount: Math.round(amt * 10000) / 10000,
            isUpcoming: exIso >= todayISO,
          });
        }

        if (parsed.length > 0) {
          parsed.sort((a, b) => (a.exDateISO < b.exDateISO ? 1 : -1));
          const oneYearAgo = new Date(todayISO + "T00:00:00Z");
          oneYearAgo.setUTCDate(oneYearAgo.getUTCDate() - 365);
          const cutoffISO = oneYearAgo.toISOString().slice(0, 10);
          const last12mSum =
            Math.round(
              parsed
                .filter((x) => x.exDateISO >= cutoffISO)
                .reduce((acc, x) => acc + x.amount, 0) * 1000
            ) / 1000;

          return {
            code: c,
            etfName,
            records: parsed.slice(0, 6),
            last12mTotal: last12mSum,
            sourceLabel: "臺灣證券交易所官方公開資料",
          };
        }
      }
    } catch (_) {
      // fallback to Yahoo
    } finally {
      clearTimeout(timer);
    }
  }

  // 2. 備援：Yahoo Finance（支援上櫃債券 ETF 如 00937B、00679B、00720B 等）
  for (const suffix of [".TWO", ".TW"]) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(c + suffix)}?range=2y&interval=1mo&events=div`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": UA },
        signal: controller.signal,
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      const res0 = json?.chart?.result?.[0];
      const divObj = res0?.events?.dividends || {};
      const divList = Object.values(divObj)
        .map((d) => {
          const dt = new Date(Number(d.date || 0) * 1000);
          const tw = new Date(dt.toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
          const iso = `${tw.getFullYear()}-${String(tw.getMonth() + 1).padStart(2, "0")}-${String(tw.getDate()).padStart(2, "0")}`;
          const amt = Math.round(Number(d.amount || 0) * 10000) / 10000;
          return {
            exDateISO: iso,
            exDate: fmtIsoSlash(iso),
            payDate: "--",
            monthLabel: fmtIsoMonth(iso),
            amount: amt,
            isUpcoming: iso >= todayISO,
          };
        })
        .filter((x) => x.amount > 0)
        .sort((a, b) => (a.exDateISO < b.exDateISO ? 1 : -1));

      if (divList.length > 0) {
        const oneYearAgo = new Date(todayISO + "T00:00:00Z");
        oneYearAgo.setUTCDate(oneYearAgo.getUTCDate() - 365);
        const cutoffISO = oneYearAgo.toISOString().slice(0, 10);
        const last12mSum =
          Math.round(
            divList
              .filter((x) => x.exDateISO >= cutoffISO)
              .reduce((acc, x) => acc + x.amount, 0) * 1000
          ) / 1000;

        return {
          code: c,
          etfName: res0?.meta?.shortName || "",
          records: divList.slice(0, 6),
          last12mTotal: last12mSum,
          sourceLabel: "Yahoo Finance 公開配息紀錄",
        };
      }
    } catch (_) {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

/**
 * 渲染 ETF 前十大成分股 Flex 卡片（純客觀公開揭露）
 */
function buildEtfHoldingsFlex(code, etfName, data, quickReply) {
  const displayName = etfName || `ETF ${code}`;
  if (!data || !(data.holdings || []).length) {
    return {
      type: "text",
      text: `目前查無 ${code} (${displayName}) 之公開前十大成分股揭露資料（部分槓桿／反向／期貨或新掛牌 ETF 可能未揭露個股權重）。`,
      quickReply,
    };
  }

  const rows = data.holdings.map((h, i) => {
    const label = h.code ? `${h.name} (${h.code})` : h.name;
    const rowObj = {
      type: "box",
      layout: "horizontal",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "7px",
      backgroundColor: i % 2 === 0 ? "#F8FAFC" : "#FFFFFF",
      cornerRadius: "5px",
      contents: [
        { type: "text", text: `${i + 1}.`, size: "xs", weight: "bold", color: "#64748B", flex: 1 },
        { type: "text", text: label, size: "xs", weight: "bold", color: "#0F172A", flex: 7, wrap: true },
        { type: "text", text: `${h.weightPct.toFixed(2)}%`, size: "xs", weight: "bold", color: "#1D4ED8", align: "end", flex: 3 },
      ],
    };
    if (h.code && /^\d{4,6}[A-Z]?$/.test(h.code)) {
      rowObj.action = { type: "message", label: h.name, text: h.code };
    }
    return rowObj;
  });

  return {
    type: "flex",
    altText: `📋 ${code} ${displayName} 前十大成分股權重`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `📋 ${code} ${displayName}`, color: "#F8FAFC", weight: "bold", size: "lg", wrap: true },
          {
            type: "text",
            text: `公開前十大成分股 ｜ 合計權重 ${data.top10TotalWeight.toFixed(2)}%`,
            color: "#38BDF8",
            size: "xs",
            weight: "bold",
            margin: "xs",
          },
          ...(data.dataDate
            ? [{ type: "text", text: `公開揭露基準日：${data.dataDate}（點選個股可查公開數據）`, color: "#94A3B8", size: "xxs", margin: "xs" }]
            : []),
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            paddingBottom: "6px",
            contents: [
              { type: "text", text: "#", size: "xxs", color: "#94A3B8", weight: "bold", flex: 1 },
              { type: "text", text: "成分股名稱 (代號)", size: "xxs", color: "#94A3B8", weight: "bold", flex: 7 },
              { type: "text", text: "持股權重", size: "xxs", color: "#94A3B8", weight: "bold", align: "end", flex: 3 },
            ],
          },
          { type: "separator", margin: "xs" },
          ...rows,
          {
            type: "box",
            layout: "horizontal",
            margin: "md",
            spacing: "sm",
            contents: [
              {
                type: "button",
                style: "secondary",
                height: "sm",
                action: { type: "message", label: `💰 查 ${code} 配息`, text: `${code} 配息` },
              },
              {
                type: "button",
                style: "secondary",
                height: "sm",
                action: { type: "message", label: `📊 查 ${code} 行情`, text: `${code}` },
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: `資料來源：${data.sourceLabel} ｜ 僅呈現公開成分股統計，無買賣推介之意`,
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

/**
 * 渲染 ETF 配息紀錄 Flex 卡片（含最新已公告月份、除息日、發放日、金額）
 */
function buildEtfDividendFlex(code, etfName, data, refPrice, quickReply) {
  const displayName = (data && data.etfName) || etfName || `ETF ${code}`;
  if (!data || !(data.records || []).length) {
    return {
      type: "text",
      text: `目前查無 ${code} (${displayName}) 之公開配息公告紀錄（該 ETF 可能為不配息型或尚未公告首次配息）。`,
      quickReply,
    };
  }

  const latest = data.records[0];
  const latestBadge = latest.isUpcoming ? "📢 已公告尚未除息" : "📌 最近一期配息";
  const estYield =
    refPrice > 0 && data.last12mTotal > 0
      ? ` ｜ 近一年參考配息率約 ${((data.last12mTotal / refPrice) * 100).toFixed(2)}%`
      : "";

  const rows = data.records.map((r, i) => ({
    type: "box",
    layout: "horizontal",
    margin: i === 0 ? "none" : "xs",
    paddingAll: "7px",
    backgroundColor: r.isUpcoming ? "#FEF3C7" : i % 2 === 0 ? "#F8FAFC" : "#FFFFFF",
    cornerRadius: "5px",
    contents: [
      {
        type: "text",
        text: r.monthLabel,
        size: "xxs",
        weight: "bold",
        color: r.isUpcoming ? "#B45309" : "#0F172A",
        flex: 3,
      },
      {
        type: "text",
        text: r.exDate,
        size: "xxs",
        color: "#475569",
        align: "center",
        flex: 3,
      },
      {
        type: "text",
        text: r.payDate,
        size: "xxs",
        color: "#64748B",
        align: "center",
        flex: 3,
      },
      {
        type: "text",
        text: `${r.amount} 元`,
        size: "xs",
        weight: "bold",
        color: "#047857",
        align: "end",
        flex: 3,
      },
    ],
  }));

  return {
    type: "flex",
    altText: `💰 ${code} ${displayName} 最新配息紀錄 (${latest.monthLabel} ${latest.amount}元)`,
    quickReply,
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#065F46",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `💰 ${code} ${displayName}`, color: "#ECFDF5", weight: "bold", size: "lg", wrap: true },
          { type: "text", text: "公開配息公告 ＆ 近 6 期歷史紀錄", color: "#A7F3D0", size: "xs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          {
            type: "box",
            layout: "vertical",
            backgroundColor: latest.isUpcoming ? "#FFFBEB" : "#ECFDF5",
            borderColor: latest.isUpcoming ? "#F59E0B" : "#10B981",
            borderWidth: "1px",
            cornerRadius: "8px",
            paddingAll: "10px",
            contents: [
              {
                type: "text",
                text: `${latestBadge}（${latest.monthLabel}）`,
                size: "xs",
                weight: "bold",
                color: latest.isUpcoming ? "#B45309" : "#065F46",
              },
              {
                type: "text",
                text: `每單位配息 ${latest.amount} 元`,
                size: "xl",
                weight: "bold",
                color: "#0F172A",
                margin: "xs",
              },
              {
                type: "text",
                text: `除息日：${latest.exDate} ｜ 發放日：${latest.payDate}`,
                size: "xxs",
                color: "#475569",
                margin: "xs",
              },
            ],
          },
          {
            type: "text",
            text: `近 12 個月累計配息：${data.last12mTotal} 元${estYield}`,
            size: "xxs",
            weight: "bold",
            color: "#334155",
            margin: "md",
            wrap: true,
          },
          { type: "separator", margin: "sm" },
          {
            type: "box",
            layout: "horizontal",
            margin: "sm",
            paddingBottom: "4px",
            contents: [
              { type: "text", text: "所屬月份", size: "xxs", color: "#94A3B8", weight: "bold", flex: 3 },
              { type: "text", text: "除息日", size: "xxs", color: "#94A3B8", weight: "bold", align: "center", flex: 3 },
              { type: "text", text: "發放日", size: "xxs", color: "#94A3B8", weight: "bold", align: "center", flex: 3 },
              { type: "text", text: "每單位", size: "xxs", color: "#94A3B8", weight: "bold", align: "end", flex: 3 },
            ],
          },
          ...rows,
          {
            type: "box",
            layout: "horizontal",
            margin: "md",
            spacing: "sm",
            contents: [
              {
                type: "button",
                style: "secondary",
                height: "sm",
                action: { type: "message", label: `📋 查 ${code} 成分股`, text: `${code} 成分股` },
              },
              {
                type: "button",
                style: "secondary",
                height: "sm",
                action: { type: "message", label: `📊 查 ${code} 行情`, text: `${code}` },
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: `資料來源：${data.sourceLabel} ｜ 歷史配息不代表未來配息，僅供公開資訊查閱`,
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

/**
 * 供 ETF 行情卡底部附加「前十大成分股 / 配息紀錄」一鍵查詢列
 */
function buildEtfQuickButtonsRow(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!c.startsWith("00")) return null;
  return {
    type: "box",
    layout: "horizontal",
    margin: "md",
    spacing: "sm",
    contents: [
      {
        type: "button",
        style: "secondary",
        height: "sm",
        action: { type: "message", label: "📋 前十大成分股", text: `${c} 成分股` },
      },
      {
        type: "button",
        style: "secondary",
        height: "sm",
        action: { type: "message", label: "💰 最新配息紀錄", text: `${c} 配息` },
      },
    ],
  };
}

/**
 * 解析使用者是否查詢「哪些 ETF 持有某檔個股」
 * 例：「2382 ETF」、「廣達 ETF」、「2382 誰持有」、「2382 持有ETF」、「誰持有 2382」、「2382 鎖碼」
 */
function parseStockEtfHolderIntent(rawText, idx) {
  const q = String(rawText || "").trim();
  if (!q) return null;
  if (!/(ETF|誰持有|哪些持有|持有ETF|鎖碼)/i.test(q)) return null;
  // 排除純「主動ETF」「吃豆腐」等總覽指令
  if (/^(主動|被動|巨獸)?\s*ETF$/i.test(q)) return null;

  const cleaned = q
    .replace(/(哪些|誰持有|持有ETF|持有|ETF|鎖碼|查詢|查|明細)/gi, " ")
    .trim();
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  const codeMatch = upper.match(/\b([1-9][0-9]{3,5})\b/);
  if (codeMatch) {
    return { code: codeMatch[1] };
  }

  if (cleaned.length >= 2 && idx?.name_to_code) {
    const exact = idx.name_to_code[cleaned];
    if (exact && !String(exact).startsWith("00")) {
      return { code: String(exact) };
    }
    const hitName = Object.keys(idx.name_to_code).find(
      (n) => n.includes(cleaned) && !String(idx.name_to_code[n]).startsWith("00")
    );
    if (hitName) {
      return { code: String(idx.name_to_code[hitName]) };
    }
  }
  return null;
}

function parseYiValue(str) {
  const s = String(str || "").replace(/,/g, "").trim();
  const m = s.match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!m) return 0;
  const num = Number(m[1]);
  if (s.includes("億")) return num;
  if (s.includes("萬")) return num / 10000;
  return num;
}

async function fetchStockEtfHolders(stockCode) {
  const code = String(stockCode || "").trim();
  const url = `https://www.etfinfo.tw/stock/${encodeURIComponent(code)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      },
    });
    if (!resp.ok) {
      return { ok: false, error: `HTTP ${resp.status}`, holders: [] };
    }
    const html = await resp.text();
    const trMatches = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    const holders = [];
    const seen = new Set();
    for (const m of trMatches) {
      const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => stripHtmlTags(c[1]));
      if (tds.length < 3) continue;
      const mCode = tds[0].match(/^(00\d{2,4}[A-Z]?)\s*(.*)$/);
      if (!mCode) continue;
      const etfCode = mCode[1].toUpperCase();
      if (seen.has(etfCode)) continue;
      seen.add(etfCode);
      const rawName = (mCode[2] || "").replace(/^主動\s+/, "").trim();
      const isActive = etfCode.endsWith("A") || tds[0].includes("主動");
      const wtNum = Number((tds[1].match(/([0-9]+(?:\.[0-9]+)?)/) || [0, 0])[1]);
      const valStr = tds[2] || "--";
      const valYi = parseYiValue(valStr);
      holders.push({
        etf_code: etfCode,
        etf_name: rawName || etfCode,
        is_active: isActive,
        weight_pct: Math.round(wtNum * 100) / 100,
        value_yi: Math.round(valYi * 1000) / 1000,
        value_str: valStr,
      });
    }

    // 依持有估算市值由大到小排序（真正的大金主在前）
    holders.sort((a, b) => b.value_yi - a.value_yi || b.weight_pct - a.weight_pct);

    const passiveList = holders.filter((h) => !h.is_active);
    const activeList = holders.filter((h) => h.is_active);
    const passiveYi = Math.round(passiveList.reduce((a, x) => a + x.value_yi, 0) * 10) / 10;
    const activeYi = Math.round(activeList.reduce((a, x) => a + x.value_yi, 0) * 10) / 10;

    return {
      ok: true,
      code,
      total_count: holders.length,
      passive_count: passiveList.length,
      active_count: activeList.length,
      passive_value_yi: passiveYi,
      active_value_yi: activeYi,
      total_value_yi: Math.round((passiveYi + activeYi) * 10) / 10,
      holders,
    };
  } catch (e) {
    return { ok: false, error: e.message || "fetch_failed", holders: [] };
  } finally {
    clearTimeout(timer);
  }
}

function buildStockEtfHoldersFlex(stockCode, stockName, stockPrice, data, quickReply) {
  const titleName = stockName ? `${stockName} (${stockCode})` : stockCode;
  if (!data || !data.ok) {
    return {
      type: "text",
      text: `⚠️ 暫時無法取得 ${titleName} 之全市場 ETF 持有明細（${data?.error || "連線逾時"}），請稍後再試。`,
      ...(quickReply ? { quickReply } : {}),
    };
  }
  const list = data.holders || [];
  if (!list.length) {
    return {
      type: "text",
      text: `📊 目前查無台股 ETF 公開持有 ${titleName}（可能為中小型股或尚未被指數納入）。`,
      ...(quickReply ? { quickReply } : {}),
    };
  }

  const px = Number(stockPrice || 0);
  const subText = `共 ${data.total_count} 檔持有｜🔒被動 ${data.passive_count} 檔 (${data.passive_value_yi}億) ｜ 🎯主動 ${data.active_count} 檔 (${data.active_value_yi}億)`;

  const makePage = (chunk, offset, pageIdx, totalPages) => {
    const rows = chunk.map((h, i) => {
      const rank = offset + i + 1;
      const badge = h.is_active ? "🎯" : "🔒";
      const estLots = px > 0 && h.value_yi > 0 ? Math.round((h.value_yi * 100000) / px) : 0;
      const lotsStr = estLots >= 10000 ? `約${(estLots / 10000).toFixed(1)}萬張` : estLots > 0 ? `約${estLots.toLocaleString("en-US")}張` : "";
      const shortNm = h.etf_name.length > 9 ? h.etf_name.slice(0, 9) : h.etf_name;
      return {
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "xs",
        paddingAll: "7px",
        backgroundColor: h.is_active ? "#FEF3C7" : (i % 2 === 0 ? "#F8FAFC" : "#FFFFFF"),
        cornerRadius: "6px",
        action: { type: "message", label: h.etf_code, text: h.etf_code },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: `${rank}. ${badge} ${h.etf_code} ${shortNm}`,
                weight: "bold",
                size: "xs",
                color: "#0F172A",
                flex: 6,
                adjustMode: "shrink-to-fit",
              },
              {
                type: "text",
                text: `${h.value_str} (${h.weight_pct}%)`,
                weight: "bold",
                size: "xs",
                color: h.is_active ? "#B45309" : "#0369A1",
                align: "end",
                flex: 4,
                adjustMode: "shrink-to-fit",
              },
            ],
          },
          ...(lotsStr
            ? [{ type: "text", text: `${h.is_active ? "主動式經理人持股" : "被動式 ETF 鎖碼"} ｜ 推估持有 ${lotsStr}`, size: "xxs", color: "#64748B", margin: "xs" }]
            : []),
        ],
      };
    });

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "13px",
        contents: [
          {
            type: "text",
            text: `🏦 持有 ${titleName} 之 ETF (${pageIdx}/${totalPages})`,
            color: "#FDE68A",
            weight: "bold",
            size: "sm",
            wrap: true,
          },
          {
            type: "text",
            text: subText,
            color: "#CBD5E1",
            size: "xxs",
            margin: "xs",
            wrap: true,
          },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "8px",
        contents: [
          {
            type: "text",
            text: "👆 點任一 ETF 可直接查報價與成分股｜依持有金額由大到小排序",
            size: "xxs",
            color: "#64748B",
            align: "center",
            wrap: true,
          },
        ],
      },
    };
  };

  const top20 = list.slice(0, 20);
  const pages = [];
  const totalPages = top20.length > 10 ? 2 : 1;
  pages.push(makePage(top20.slice(0, 10), 0, 1, totalPages));
  if (top20.length > 10) {
    pages.push(makePage(top20.slice(10, 20), 10, 2, totalPages));
  }

  return {
    type: "flex",
    altText: `🏦 持有 ${titleName} 之全市場 ETF（共 ${data.total_count} 檔｜合計約 ${data.total_value_yi} 億）`,
    ...(quickReply ? { quickReply } : {}),
    contents: pages.length === 1 ? pages[0] : { type: "carousel", contents: pages },
  };
}

module.exports = {
  parseEtfIntent,
  parseStockEtfHolderIntent,
  fetchEtfHoldings,
  fetchEtfDividends,
  fetchStockEtfHolders,
  buildEtfHoldingsFlex,
  buildEtfDividendFlex,
  buildStockEtfHoldersFlex,
  buildEtfQuickButtonsRow,
};
