/**
 * lib/sbl-insider-bot.js — 👑 總裁私人專線 (`@977zfqcm`) 專屬「🩸 借券軋空＆當沖比」＋「🏛️ 董監內部人申報轉讓＆設質」卡片小模組
 */

const fs = require("fs");
const path = require("path");

let _sblCache = null;
let _sblMtime = 0;
let _insCache = null;
let _insMtime = 0;

function loadSblBoss() {
  try {
    const p = path.join(process.cwd(), "data", "sbl_daytrade_boss.json");
    if (!fs.existsSync(p)) return {};
    const st = fs.statSync(p);
    if (!_sblCache || st.mtimeMs !== _sblMtime) {
      _sblCache = JSON.parse(fs.readFileSync(p, "utf-8"));
      _sblMtime = st.mtimeMs;
    }
    return _sblCache || {};
  } catch (_) {
    return {};
  }
}

function loadInsiderCloud() {
  try {
    const p = path.join(process.cwd(), "data", "insider_radar.json");
    if (!fs.existsSync(p)) return {};
    const st = fs.statSync(p);
    if (!_insCache || st.mtimeMs !== _insMtime) {
      _insCache = JSON.parse(fs.readFileSync(p, "utf-8"));
      _insMtime = st.mtimeMs;
    }
    return _insCache || {};
  } catch (_) {
    return {};
  }
}

function getStockSblInsiderLines(code) {
  const lines = [];
  const sbl = (loadSblBoss().by_code || {})[code];
  if (sbl) {
    const parts = [];
    if (sbl.sm >= 8) parts.push(`券資比 ${sbl.sm}%${sbl.sm >= 25 ? "🔥軋空" : ""}`);
    if (sbl.sb > 0 || sbl.sd !== 0) {
      const sdStr = sbl.sd > 0 ? `+${sbl.sd.toLocaleString()}` : `${sbl.sd.toLocaleString()}`;
      parts.push(`借券空單 ${(sbl.sb || 0).toLocaleString()}張 (${sdStr})`);
    }
    if (sbl.dt > 0) parts.push(`當沖比 ${sbl.dt}%${sbl.dt >= 55 ? "⚡隔日沖熱" : ""}`);
    if (parts.length) lines.push(`🩸 空單與當沖：${parts.join("｜")}`);
  }

  const ins = (loadInsiderCloud().by_code || {})[code];
  if (ins) {
    const iParts = [];
    if (ins.hp !== null && ins.hp !== undefined) iParts.push(`董監持股 ${ins.hp}%`);
    if (ins.pp >= 35) iParts.push(`💣高設質 ${ins.pp}%`);
    if (ins.tr) {
      iParts.push(`🚨${ins.tr.date.slice(5)} ${ins.tr.role}${ins.tr.person}申報轉讓 ${ins.tr.lots}張(${ins.tr.method})`);
    } else if (Math.abs(ins.dl || 0) >= 500) {
      iParts.push(`選任後${ins.dl > 0 ? "+" : ""}${Number(ins.dl).toLocaleString()}張`);
    }
    if (iParts.length) lines.push(`🏛️ 內部人雷達：${iParts.join("｜")}`);
  }
  return lines;
}

function makeSimpleRows(list, rowFormatter, emptyTxt) {
  if (!list || !list.length) {
    return [{ type: "text", text: emptyTxt, size: "xs", color: "#64748B", align: "center" }];
  }
  return list.slice(0, 10).map((x, i) => {
    const { left, right, sub, bg, rightCol } = rowFormatter(x, i);
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "7px",
      backgroundColor: bg || "#F8FAFC",
      cornerRadius: "7px",
      action: { type: "message", label: x.n || x.c, text: String(x.c) },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${i + 1}. ${left}`, size: "xs", weight: "bold", color: "#0F172A", flex: 6, wrap: false },
            { type: "text", text: right, size: "xs", weight: "bold", color: rightCol || "#B91C1C", align: "end", flex: 4, wrap: false },
          ],
        },
        ...(sub ? [{ type: "text", text: sub, size: "xxs", color: "#475569", margin: "xs", wrap: true }] : []),
      ],
    };
  });
}

function buildSblSqueezeFlex(quickReply, firstTab = "squeeze") {
  const d = loadSblBoss();
  const dt = d.trade_date || "";

  const cSqueeze = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#7F1D1D",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "🚀 高券資比 ＋ 外資還券軋空點火榜", color: "#FECACA", weight: "bold", size: "sm" },
        { type: "text", text: `${dt}｜券資比>20% 或 借券大舉還券＋多頭強勢`, color: "#FCA5A5", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.squeeze_leaders,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `$${x.p} (${x.chg >= 0 ? "+" : ""}${x.chg}%)`,
          sub: (x.tags || []).join(" · ") || `券資比 ${x.sm_ratio}%`,
          bg: "#FEF2F2",
          rightCol: "#B91C1C",
        }),
        "本日無符合軋空點火條件標的"
      ),
    },
  };

  const cShort = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#064E3B",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "🩸 外資借券大舉偷空排雷榜", color: "#A7F3D0", weight: "bold", size: "sm" },
        { type: "text", text: `${dt}｜單日借券賣出激增 >=500 張・防外資真空單`, color: "#6EE7B7", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.sbl_short_warnings,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `借券+${Number(x.sbl_diff || 0).toLocaleString()}張`,
          sub: `借券總空單 ${Number(x.sbl_bal || 0).toLocaleString()} 張｜外資現貨 ${x.fl >= 0 ? "+" : ""}${Number(x.fl || 0).toLocaleString()} 張`,
          bg: "#ECFDF5",
          rightCol: "#047857",
        }),
        "本日無異常借券大舉偷空標的"
      ),
    },
  };

  const cDaytrade = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#78350F",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "⚡ 當沖過熱 (>55%) 隔日沖警戒榜", color: "#FDE68A", weight: "bold", size: "sm" },
        { type: "text", text: `${dt}｜成交 >=3億 且當沖占比過高・慎防開高走低`, color: "#FCD34D", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.daytrade_overheat,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `當沖比 ${x.dt_pct}%`,
          sub: `當沖 ${Number(x.dt_lots || 0).toLocaleString()} 張｜總成交 ${x.amt_yi} 億｜收盤 $${x.p} (${x.chg >= 0 ? "+" : ""}${x.chg}%)`,
          bg: "#FFFBEB",
          rightCol: "#B45309",
        }),
        "本日無當沖過熱標的"
      ),
    },
  };

  let cards = [cSqueeze, cShort, cDaytrade];
  if (firstTab === "sbl") cards = [cShort, cSqueeze, cDaytrade];
  else if (firstTab === "daytrade") cards = [cDaytrade, cSqueeze, cShort];

  return {
    type: "flex",
    altText: `🩸 借券軋空＆當沖比雷達 (${dt})`,
    quickReply,
    contents: { type: "carousel", contents: cards },
  };
}

function buildInsiderFlex(quickReply) {
  const d = loadInsiderCloud();
  const ym = d.data_ym || "";

  const cTrans = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#881337",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "🚨 近期內部人持股申報轉讓警報", color: "#FFE4E6", weight: "bold", size: "sm" },
        { type: "text", text: "100% 證交所＆櫃買每日事前申報滾動追蹤 (近60日)", color: "#FDA4AF", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.recent_transfers,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `${x.lots} 張 (${x.method})`,
          sub: `[${x.date}] ${x.role} ${x.person}｜期間 ${x.period || "--"}`,
          bg: x.is_market_sell ? "#FEF2F2" : "#FFFBEB",
          rightCol: x.is_market_sell ? "#B91C1C" : "#B45309",
        }),
        "近期尚無新增內部人申報轉讓紀錄"
      ),
    },
  };

  const cAccum = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#1E3A8A",
      paddingAll: "13px",
      contents: [
        { type: "text", text: `🛡️ 董監事選任後大舉增持護城河榜`, color: "#DBEAFE", weight: "bold", size: "sm" },
        { type: "text", text: `資料期別 ${ym}｜低設質(<30%)＋自家董監加碼市值排行`, color: "#93C5FD", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.insider_accum_top,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `董監持股 ${x.hold_pct ?? "--"}%`,
          sub: `較選任時 +${Number(x.diff_lots || 0).toLocaleString()} 張 (+${x.diff_pct}%)｜設質比 ${x.pledge_pct}%`,
          bg: "#EFF6FF",
          rightCol: "#1D4ED8",
        }),
        "尚無董監增持統計"
      ),
    },
  };

  const cPledge = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#3B0764",
      paddingAll: "13px",
      contents: [
        { type: "text", text: "💣 董監事高設質 (>50%) 財務警戒榜", color: "#F3E8FF", weight: "bold", size: "sm" },
        { type: "text", text: `資料期別 ${ym}｜大股東質押過高遇崩盤易有斷頭壓力`, color: "#D8B4FE", size: "xxs", margin: "xs", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "10px",
      contents: makeSimpleRows(
        d.high_pledge_warnings,
        (x) => ({
          left: `${x.n} (${x.c})`,
          right: `設質比 ${x.pledge_pct}%`,
          sub: `董監設質 ${Number(x.pledge_lots || 0).toLocaleString()} 張 / 總持股 ${Number(x.cur_lots || 0).toLocaleString()} 張`,
          bg: "#FAF5FF",
          rightCol: "#7E22CE",
        }),
        "目前無高設質警戒公司"
      ),
    },
  };

  return {
    type: "flex",
    altText: `🏛️ 董監事內部人申報轉讓＆設質雷達 (${ym})`,
    quickReply,
    contents: { type: "carousel", contents: [cTrans, cAccum, cPledge] },
  };
}

module.exports = { getStockSblInsiderLines, buildSblSqueezeFlex, buildInsiderFlex };
