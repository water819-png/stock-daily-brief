/**
 * us-tw-linkage.js — 即時「美股 24 檔關鍵指標 (含盤後/盤前延長交易) ➔ 台股多空連動」小模組
 * 零外部依賴，透過 Yahoo Finance v8/chart (includePrePost=true) 即時計算：
 *   - 正規盤漲跌幅 (regPct)
 *   - 盤後/盤前延長交易漲跌幅 (extPct)
 *   - 合計總漲跌幅 (totalPct)
 * 自動排序出「🔥 美股大漲領軍 ➔ 台股偏多留意」與「🩸 美股重挫警戒 ➔ 台股空方/避雷」。
 */

const US_TW_MAP = [
  { sym: "TSM", name: "台積電ADR", theme: "CoWoS/權值", tw: [["2330", "台積電"], ["3711", "日月光"], ["3131", "弘塑"]] },
  { sym: "NVDA", name: "輝達", theme: "AI伺服器", tw: [["2317", "鴻海"], ["2382", "廣達"], ["3231", "緯創"]] },
  { sym: "AVGO", name: "博通", theme: "ASIC/網通", tw: [["3661", "世芯-KY"], ["2345", "智邦"], ["3443", "創意"]] },
  { sym: "AMD", name: "超微", theme: "AI/板卡", tw: [["2376", "技嘉"], ["3231", "緯創"], ["3653", "健策"]] },
  { sym: "MU", name: "美光", theme: "記憶體/HBM", tw: [["2344", "華邦電"], ["2408", "南亞科"], ["8299", "群聯"]] },
  { sym: "WDC", name: "威騰", theme: "儲存記憶體", tw: [["8299", "群聯"], ["3260", "威剛"], ["2451", "創見"]] },
  { sym: "VRT", name: "維諦", theme: "水冷散熱", tw: [["3017", "奇鋐"], ["3324", "雙鴻"], ["8996", "高力"]] },
  { sym: "SMCI", name: "美超微", theme: "AI機殼", tw: [["8210", "勤誠"], ["3013", "晟銘電"], ["2376", "技嘉"]] },
  { sym: "DELL", name: "戴爾", theme: "AI伺服器", tw: [["2382", "廣達"], ["6669", "緯穎"], ["3231", "緯創"]] },
  { sym: "ANET", name: "Arista", theme: "800G交換器", tw: [["2345", "智邦"], ["6285", "啟碁"], ["5388", "中磊"]] },
  { sym: "COHR", name: "Coherent", theme: "CPO矽光子", tw: [["3081", "聯亞"], ["3363", "上詮"], ["4979", "華星光"]] },
  { sym: "LITE", name: "Lumentum", theme: "光通訊", tw: [["3163", "波若威"], ["3081", "聯亞"], ["4979", "華星光"]] },
  { sym: "MRVL", name: "邁威爾", theme: "ASIC/光學", tw: [["3443", "創意"], ["3035", "智原"], ["3163", "波若威"]] },
  { sym: "ASML", name: "艾司摩爾", theme: "半導體設備", tw: [["3680", "家登"], ["3583", "辛耘"], ["6187", "萬潤"]] },
  { sym: "AMAT", name: "應用材料", theme: "半導體設備", tw: [["3413", "京鼎"], ["6196", "帆宣"], ["3131", "弘塑"]] },
  { sym: "AAPL", name: "蘋果", theme: "蘋概光學", tw: [["2317", "鴻海"], ["3008", "大立光"], ["2313", "華通"]] },
  { sym: "TSLA", name: "特斯拉", theme: "電車/機器人", tw: [["2049", "上銀"], ["3019", "亞光"], ["1536", "和大"]] },
  { sym: "SERV", name: "Serve", theme: "機器人", tw: [["2049", "上銀"], ["4576", "大銀微"], ["2359", "所羅門"]] },
  { sym: "ASTS", name: "AST太空", theme: "低軌衛星", tw: [["3491", "昇達科"], ["2313", "華通"], ["6285", "啟碁"]] },
  { sym: "RKLB", name: "RocketLab", theme: "太空衛星", tw: [["3491", "昇達科"], ["6285", "啟碁"], ["2314", "台揚"]] },
  { sym: "VST", name: "Vistra", theme: "AI電力重電", tw: [["1519", "華城"], ["1513", "中興電"], ["1503", "士電"]] },
  { sym: "CEG", name: "Constell", theme: "核能重電", tw: [["1519", "華城"], ["1514", "亞力"], ["1503", "士電"]] },
  { sym: "GEV", name: "GE能源", theme: "電網重電", tw: [["1519", "華城"], ["1513", "中興電"], ["1504", "東元"]] },
  { sym: "INTC", name: "英特爾", theme: "載板/PC", tw: [["3037", "欣興"], ["8046", "南電"], ["3189", "景碩"]] },
];

async function fetchUsQuoteWithExt(item) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.sym)}?range=1d&interval=5m&includePrePost=true`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5500);
    const resp = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!resp.ok) return null;
    const j = await resp.json();
    const res = j?.chart?.result?.[0];
    if (!res || !res.meta) return null;

    const meta = res.meta;
    const prev = Number(meta.chartPreviousClose || meta.previousClose || 0);
    const regPrice = Number(meta.regularMarketPrice || 0);
    if (prev <= 0 || regPrice <= 0) return null;

    const closes = res?.indicators?.quote?.[0]?.close || [];
    let latestPrice = regPrice;
    for (let i = closes.length - 1; i >= 0; i--) {
      if (closes[i] !== null && closes[i] !== undefined && Number(closes[i]) > 0) {
        latestPrice = Number(closes[i]);
        break;
      }
    }

    const regPct = Number((((regPrice - prev) / prev) * 100).toFixed(2));
    const extPct = Number((((latestPrice - regPrice) / regPrice) * 100).toFixed(2));
    const totalPct = Number((((latestPrice - prev) / prev) * 100).toFixed(2));
    const hasExt = Math.abs(extPct) >= 0.15;

    return {
      ...item,
      price: Number(latestPrice.toFixed(2)),
      regPct,
      extPct,
      totalPct,
      hasExt,
    };
  } catch (_) {
    return null;
  }
}

async function buildUsTwLinkageFlex(quickReply) {
  const results = (await Promise.all(US_TW_MAP.map(fetchUsQuoteWithExt))).filter(Boolean);
  if (!results.length) {
    return {
      type: "text",
      text: "⚠️ 暫時無法取得美股即時/延長交易報價，請稍後再試。",
      quickReply,
    };
  }

  const gainers = [...results]
    .filter((x) => x.totalPct > 0)
    .sort((a, b) => b.totalPct - a.totalPct)
    .slice(0, 6);
  const losers = [...results]
    .filter((x) => x.totalPct < 0)
    .sort((a, b) => a.totalPct - b.totalPct)
    .slice(0, 6);

  const nowTw = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ");
  const extCnt = results.filter((x) => x.hasExt).length;

  const makeCard = (title, sub, bg, titleCol, list, isBull) => {
    const rows = list.length
      ? list.map((x, i) => {
          const sign = x.totalPct >= 0 ? "+" : "";
          const extTag = x.hasExt
            ? ` (正規${x.regPct >= 0 ? "+" : ""}${x.regPct}%｜盤後${x.extPct >= 0 ? "+" : ""}${x.extPct}%)`
            : "";
          const pills = x.tw.map(([code, nm]) => ({
            type: "box",
            layout: "vertical",
            backgroundColor: isBull ? "#FEE2E2" : "#DCFCE7",
            cornerRadius: "5px",
            paddingAll: "4px",
            flex: 1,
            action: { type: "message", label: nm, text: code },
            contents: [
              {
                type: "text",
                text: `${nm} ${code}`,
                size: "xxs",
                weight: "bold",
                color: isBull ? "#B91C1C" : "#15803D",
                align: "center",
                wrap: false,
              },
            ],
          }));

          return {
            type: "box",
            layout: "vertical",
            margin: i === 0 ? "none" : "sm",
            paddingAll: "7px",
            backgroundColor: "#F8FAFC",
            cornerRadius: "8px",
            contents: [
              {
                type: "box",
                layout: "horizontal",
                contents: [
                  {
                    type: "text",
                    text: `${x.sym} ${x.name}｜${x.theme}`,
                    size: "xs",
                    weight: "bold",
                    color: "#0F172A",
                    flex: 5,
                    wrap: false,
                    action: { type: "message", label: x.sym, text: x.sym },
                  },
                  {
                    type: "text",
                    text: `${sign}${x.totalPct}%`,
                    size: "xs",
                    weight: "bold",
                    color: isBull ? "#DC2626" : "#16A34A",
                    align: "end",
                    flex: 2,
                  },
                ],
              },
              {
                type: "text",
                text: `$${x.price}${extTag}`,
                size: "xxs",
                color: "#64748B",
                wrap: true,
                margin: "xs",
              },
              {
                type: "box",
                layout: "horizontal",
                spacing: "xs",
                margin: "xs",
                contents: pills,
              },
            ],
          };
        })
      : [{ type: "text", text: isBull ? "目前無顯著上漲美股指標" : "目前無顯著下跌美股指標", size: "xs", color: "#64748B", align: "center" }];

    return {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: bg,
        paddingAll: "12px",
        contents: [
          { type: "text", text: title, color: titleCol, weight: "bold", size: "md", wrap: true },
          { type: "text", text: `${sub}｜台灣時間 ${nowTw}`, color: "#CBD5E1", size: "xxs", margin: "xs", wrap: true },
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
            text: `已掃描 ${results.length}/24 檔 (${extCnt}檔含延長交易)｜點台股開診股卡`,
            size: "xxs",
            color: "#64748B",
            align: "center",
          },
        ],
      },
    };
  };

  return {
    type: "flex",
    altText: `🌉 台美即時連動（含盤後/盤前）：漲${gainers.length} 跌${losers.length}`,
    quickReply,
    contents: {
      type: "carousel",
      contents: [
        makeCard(
          "🔥 美股大漲領軍 ➔ 台股偏多留意",
          "含正規盤＋盤後/盤前總漲幅 TOP 6",
          "#450A0A",
          "#FCA5A5",
          gainers,
          true
        ),
        makeCard(
          "🩸 美股重挫警戒 ➔ 台股空方/避雷",
          "含正規盤＋盤後/盤前總跌幅 TOP 6",
          "#064E3B",
          "#6EE7B7",
          losers,
          false
        ),
      ],
    },
  };
}

async function fetchLiveUsTwLinkageData() {
  const results = (await Promise.all(US_TW_MAP.map(fetchUsQuoteWithExt))).filter(Boolean);
  const gainers = [...results]
    .filter((x) => x.totalPct > 0)
    .sort((a, b) => b.totalPct - a.totalPct);
  const losers = [...results]
    .filter((x) => x.totalPct < 0)
    .sort((a, b) => a.totalPct - b.totalPct);
  const nowTw = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  return {
    ok: results.length > 0,
    updated_at: nowTw,
    total_scanned: results.length,
    ext_active_count: results.filter((x) => x.hasExt).length,
    gainers: gainers.slice(0, 10),
    losers: losers.slice(0, 10),
    all: results,
  };
}

module.exports = { buildUsTwLinkageFlex, fetchLiveUsTwLinkageData };
