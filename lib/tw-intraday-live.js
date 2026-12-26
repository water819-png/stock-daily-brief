/**
 * lib/tw-intraday-live.js — 👑 總裁雲端戰情室 `/boss` 專屬「台股盤中即時榜」小模組
 * （100% 僅供 `/api/boss-hq` 密碼驗證後呼叫，不對外公開）
 * 支援：
 *   1. `0050 前 50 大權值成分股` 盤中即時報價、漲跌幅排行 ＆ 大盤點數拉抬／壓盤貢獻精算
 *   2. `18 大主流概念族群` 盤中即時資金流向強弱與代表股報價
 *   3. 單一個股盤中即時報價（現價、當日高低、成交張數）
 */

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

async function fetchYahooSymbol(sym, timeoutMs = 2200) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta || !meta.regularMarketPrice) return null;
    const price = Number(meta.regularMarketPrice);
    const prev = Number(meta.chartPreviousClose || meta.previousClose || price);
    const chgPts = price - prev;
    const chgPct = prev > 0 ? (chgPts / prev) * 100 : 0;
    const volLots = meta.regularMarketVolume ? Math.round(Number(meta.regularMarketVolume) / 1000) : 0;
    return {
      price: Math.round(price * 100) / 100,
      prev: Math.round(prev * 100) / 100,
      chgPts: Math.round(chgPts * 100) / 100,
      chgPct: Math.round(chgPct * 100) / 100,
      dayHigh: meta.regularMarketDayHigh ? Math.round(Number(meta.regularMarketDayHigh) * 100) / 100 : null,
      dayLow: meta.regularMarketDayLow ? Math.round(Number(meta.regularMarketDayLow) * 100) / 100 : null,
      volLots,
      turnoverYi: price > 0 && volLots > 0 ? Math.round(((price * volLots * 1000) / 1e8) * 100) / 100 : 0,
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchSingleTwLiveQuote(code, marketStr = "") {
  const suffixes = String(marketStr).includes("櫃") ? [".TWO", ".TW"] : [".TW", ".TWO"];
  for (const sfx of suffixes) {
    const q = await fetchYahooSymbol(`${code}${sfx}`, 2400);
    if (q) return { ok: true, code, market: sfx === ".TWO" ? "上櫃" : "上市", ...q };
  }
  return { ok: false, error: "目前無法取得即時報價" };
}

async function fetchLiveTwIntradayBoard(idx = {}) {
  // 收集所有需查詢的唯一 symbol，避免重複打同一檔（如 2317/2454/3017/6669 同時在 0050 與 18 族群）
  const symMap = new Map();
  symMap.set("^TWII", "^TWII");
  for (const st of TW50_CONSTITUENTS) {
    symMap.set(st.code, `${st.code}.TW`);
  }
  for (const b of INTRADAY_THEME_BASKETS) {
    for (const st of b.stocks) {
      if (!symMap.has(st.code)) {
        symMap.set(st.code, `${st.code}${String(st.m).includes("櫃") ? ".TWO" : ".TW"}`);
      }
    }
  }

  const entries = [...symMap.entries()];
  const quotes = {};
  // 分 3 批平行抓取（總耗時約 1.5~2.2 秒）
  const chunkSize = 35;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const slice = entries.slice(i, i + chunkSize);
    const resArr = await Promise.all(slice.map(([k, sym]) => fetchYahooSymbol(sym, 2300).then((q) => [k, q])));
    for (const [k, q] of resArr) {
      if (q) quotes[k] = q;
    }
  }

  const mkt = idx.market || {};
  const taiexLive = quotes["^TWII"] || null;
  const fallbackClose = Number(String((mkt.taiex || {}).close || "38040").replace(/,/g, "")) || 38040;
  const taiexPrev = taiexLive ? taiexLive.prev : fallbackClose;
  const twseMcapYi = Number(mkt.twse_mcap_yi || 1312300);

  // 1. 0050 前 50 大權值股與點數貢獻
  const tw50 = TW50_CONSTITUENTS.map((st, rankIdx) => {
    const q = quotes[st.code];
    const fb = (idx.stocks || {})[st.code] || {};
    const price = q ? q.price : Number(fb.p || 0);
    const chgPct = q ? q.chgPct : Number(fb.c || 0);
    const chgPts = q ? q.chgPts : (price > 0 && chgPct > -99 ? price - price / (1 + chgPct / 100) : 0);
    const dMcapYi = (chgPts * (st.lots || 0) * 1000) / 1e8;
    const contribPts = twseMcapYi > 0 ? Math.round(taiexPrev * (dMcapYi / twseMcapYi) * 100) / 100 : 0;
    return {
      weight_rank: rankIdx + 1,
      code: st.code,
      name: st.name || fb.n || st.code,
      price: Math.round(price * 100) / 100,
      chg_pct: Math.round(chgPct * 100) / 100,
      contrib_pts: contribPts,
      turnover_yi: q ? q.turnoverYi : 0,
      vol_lots: q ? q.volLots : 0,
      is_live: Boolean(q),
    };
  });

  // 2. 18 大概念族群盤中即時強弱
  const themes = INTRADAY_THEME_BASKETS.map((b) => {
    const stRows = b.stocks.map((st) => {
      const q = quotes[st.code];
      const fb = (idx.stocks || {})[st.code] || {};
      return {
        code: st.code,
        name: st.name,
        price: q ? q.price : Number(fb.p || 0),
        chg_pct: q ? q.chgPct : Number(fb.c || 0),
        turnover_yi: q ? q.turnoverYi : 0,
        is_live: Boolean(q),
      };
    });
    stRows.sort((a, b2) => b2.chg_pct - a.chg_pct);
    const avgChg = stRows.length
      ? Math.round((stRows.reduce((s, x) => s + x.chg_pct, 0) / stRows.length) * 100) / 100
      : 0;
    const totAmt = Math.round(stRows.reduce((s, x) => s + x.turnover_yi, 0) * 10) / 10;
    return {
      theme: b.theme,
      avg_chg: avgChg,
      turnover_yi: totAmt,
      stocks: stRows,
    };
  }).sort((a, b) => b.avg_chg - a.avg_chg);

  const nowTw = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  return {
    ok: true,
    updated_at: nowTw,
    live_hits: Object.keys(quotes).length,
    taiex: taiexLive
      ? { price: taiexLive.price, chg_pts: taiexLive.chgPts, chg_pct: taiexLive.chgPct, is_live: true }
      : { price: fallbackClose, chg_pts: 0, chg_pct: 0, is_live: false },
    tw50,
    themes,
  };
}

module.exports = { fetchLiveTwIntradayBoard, fetchSingleTwLiveQuote };
