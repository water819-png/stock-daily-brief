const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { analyzeStockWhyMoverData } = require("../lib/stock-why-mover");
const { fetchLiveUsTwLinkageData } = require("../lib/us-tw-linkage");
const { fetchLiveTwIntradayBoard, fetchSingleTwLiveQuote } = require("../lib/tw-intraday-live");
const {
  isFirebaseConfigured,
  listMembers,
  createLicense,
  grantRole,
  revokeRole,
} = require("../lib/member-auth");
const {
  dispatchCloudReport,
  getCloudReportStatus,
} = require("../lib/github-cloud-dispatch");
const {
  extractAndVerifySource,
  listGuruTracksWithLivePerf,
  removeGuruTrack,
} = require("../lib/guru-alchemist");
const { loadUsIndex } = require("../lib/us-hq-bot");

function safeMatch(input, secret) {
  if (!input || !secret) return false;
  const a = Buffer.from(String(input));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAuthorized(pw) {
  const customPass = (process.env.BOSS_WEB_PASS || "").trim();
  const bossLineUid = (process.env.LINE_HQ_ALLOWED_USER_ID || "").trim();
  if (customPass && safeMatch(pw, customPass)) return true;
  if (bossLineUid && safeMatch(pw, bossLineUid)) return true;
  return false;
}

let _bossCache = null;
let _bossMtime = 0;
let _idxCache = null;
let _idxMtime = 0;
let _ogdlCache = null;
let _ogdlMtime = 0;
let _sblBossCache = null;
let _sblBossMtime = 0;
let _bossChainCache = null;
let _bossChainMtime = 0;

function loadBossSupplyChainMap() {
  const p = path.join(process.cwd(), "data", "supply_chain_boss.json");
  if (!fs.existsSync(p)) return null;
  const st = fs.statSync(p);
  if (!_bossChainCache || st.mtimeMs !== _bossChainMtime) {
    _bossChainCache = JSON.parse(fs.readFileSync(p, "utf-8"));
    _bossChainMtime = st.mtimeMs;
  }
  return _bossChainCache;
}

function loadSblBossMap() {
  const p = path.join(process.cwd(), "data", "sbl_daytrade_boss.json");
  if (!fs.existsSync(p)) return {};
  const st = fs.statSync(p);
  if (!_sblBossCache || st.mtimeMs !== _sblBossMtime) {
    _sblBossCache = JSON.parse(fs.readFileSync(p, "utf-8")).by_code || {};
    _sblBossMtime = st.mtimeMs;
  }
  return _sblBossCache;
}

function loadBossBundle() {
  const p = path.join(__dirname, "_boss_data.json");
  const st = fs.statSync(p);
  if (!_bossCache || st.mtimeMs !== _bossMtime) {
    _bossCache = JSON.parse(fs.readFileSync(p, "utf-8"));
    _bossMtime = st.mtimeMs;
  }
  return _bossCache;
}

function loadFullTwIndex() {
  const p = path.join(process.cwd(), "data", "line_bot_index.json");
  const st = fs.statSync(p);
  if (!_idxCache || st.mtimeMs !== _idxMtime) {
    _idxCache = JSON.parse(fs.readFileSync(p, "utf-8"));
    _idxMtime = st.mtimeMs;
  }
  return _idxCache;
}

function loadOgdlChartsMap() {
  const p = path.join(process.cwd(), "data", "ogdl_public_portal.json");
  if (!fs.existsSync(p)) return { stocks: {}, spark_dates: [] };
  const st = fs.statSync(p);
  if (!_ogdlCache || st.mtimeMs !== _ogdlMtime) {
    const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
    _ogdlCache = { stocks: parsed.stocks || {}, spark_dates: parsed.spark_dates || [] };
    _ogdlMtime = st.mtimeMs;
  }
  return _ogdlCache;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const pw = String(body.password || req.headers["x-boss-key"] || "").trim();

  if (!isAuthorized(pw)) {
    return res.status(401).json({
      ok: false,
      error: "總裁專屬密碼驗證失敗（可使用 BOSS_WEB_PASS 或您的總裁 LINE UID 登入）",
    });
  }

  try {
    const action = String(body.action || "dashboard");
    const idx = loadFullTwIndex();

    // 0. 🗺️ 總裁全武裝版「台股 13 大黃金上下游產業鏈地圖 ＋ 美股巨頭連動 ＋ 主動ETF鎖碼與買點位階」
    if (action === "supply_chain_map") {
      const map = loadBossSupplyChainMap();
      if (!map) return res.status(200).json({ ok: false, error: "總裁版產業鏈地圖資料尚未建立" });
      return res.status(200).json({ ok: true, map });
    }

    // 1. 全武裝個股診斷卡（合併買賣目標價 + 15日收盤走勢 + TDCC 8週大戶剪刀口序列 + 月營收三期柱狀圖）
    if (action === "stock") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = idx.stocks?.[q] ? q : (idx.name_to_code?.[body.code] || "");
      if (!code || !idx.stocks?.[code]) {
        return res.status(200).json({ ok: false, error: `查無台股「${body.code || ""}」` });
      }
      const base = idx.stocks[code];
      const ogdl = loadOgdlChartsMap();
      const chartSrc = (ogdl.stocks || {})[code] || {};
      const sblBoss = loadSblBossMap()[code] || {};
      const twToday = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const activeEr = (base.er || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
      return res.status(200).json({
        ok: true,
        trade_date: idx.trade_date,
        spark_dates: ogdl.spark_dates || [],
        code,
        stock: {
          ...base,
          er: activeEr,
          sp: chartSrc.sp || [],
          ib: chartSrc.ib || [],
          wh: chartSrc.wh || [],
          pa: chartSrc.pa || "",
          pb: chartSrc.pb || 0,
          rev_ym: chartSrc.rev_ym || "",
          rev_yi: chartSrc.rev_yi || 0,
          rev_pm: chartSrc.rev_pm || 0,
          rev_py: chartSrc.rev_py || 0,
          cum_yi: chartSrc.cum_yi || 0,
          cum_yoy: chartSrc.cum_yoy || 0,
          mom: chartSrc.mom || 0,
          sm_ratio: sblBoss.sm ?? chartSrc.sm ?? 0,
          mg_bal: chartSrc.mg_bal || 0,
          sh_bal: chartSrc.sh_bal || 0,
          sbl_bal: sblBoss.sb ?? chartSrc.otc_sbl ?? 0,
          sbl_diff: sblBoss.sd ?? 0,
          dt_pct: sblBoss.dt ?? 0,
          ins: chartSrc.ins || null,
        },
      });
    }

    // 2. 🕵️ 總裁完整實戰版「在漲／跌什麼？」AI 歸因偵探（不套公開版閹割遮罩）
    if (action === "why_mover") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = idx.stocks?.[q] ? q : (idx.name_to_code?.[body.code] || "");
      if (!code || !idx.stocks?.[code]) {
        return res.status(200).json({ ok: false, error: `查無台股「${body.code || ""}」` });
      }
      const out = await analyzeStockWhyMoverData(code, idx.stocks[code], idx, body.direction || "auto");
      return res.status(200).json(out);
    }

    // 3. ⚡ 即時抓取美股 24 檔（含盤前／盤後 23 小時延長交易）➔ 台股多空連動
    if (action === "live_us_tw") {
      const live = await fetchLiveUsTwLinkageData();
      return res.status(200).json(live);
    }

    // 3.5 ⚡ 台股盤中即時榜（0050 前 50 大權值股點數貢獻 ＆ 18 大概念族群即時資金流 ＆ 單股即時價）
    if (action === "live_tw_intraday") {
      const board = await fetchLiveTwIntradayBoard(idx);
      return res.status(200).json(board);
    }
    if (action === "live_tw_quote") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = idx.stocks?.[q] ? q : (idx.name_to_code?.[body.code] || q);
      const mStr = (idx.stocks?.[code] || {}).m || "";
      const quote = await fetchSingleTwLiveQuote(code, mStr);
      return res.status(200).json(quote);
    }

    // 4. 🔑 Firebase 會員名單與序號雲端管理台（僅限總裁密碼通過後執行）
    if (action === "members_list") {
      const out = await listMembers(60);
      return res.status(200).json({ ...out, firebase_ready: isFirebaseConfigured() });
    }
    if (action === "create_license") {
      const out = await createLicense(String(body.role || "vip"), Number(body.days || 30), String(body.note || ""));
      return res.status(200).json(out);
    }
    if (action === "grant_member") {
      const out = await grantRole(
        String(body.user_id || ""),
        String(body.role || "vip"),
        Number(body.days || 30),
        String(body.note || ""),
        "boss_cloud_hq"
      );
      return res.status(200).json(out);
    }
    if (action === "revoke_member") {
      const out = await revokeRole(String(body.user_id || ""));
      return res.status(200).json(out);
    }

    // 5. ☁️ 零開機雲端無人排程狀態查詢與手機一鍵秒級點火 (GitHub Actions workflow_dispatch)
    if (action === "cloud_status") {
      const out = await getCloudReportStatus({ ghToken: String(body.gh_token || "") });
      return res.status(200).json(out);
    }
    if (action === "cloud_trigger") {
      const out = await dispatchCloudReport({
        mode: String(body.mode || "auto"),
        force: Boolean(body.force),
        triggerSource: "boss_mobile_remote",
        ghToken: String(body.gh_token || ""),
      });
      return res.status(200).json(out);
    }

    // 6. 🎙️ 2027 論壇／YouTube／名家文章 AI 煉金爐 ＋ 魔球籌碼驗屍官 ＋ 名家勝率追蹤庫（僅總裁私用）
    if (action === "guru_analyze") {
      const usIdx = loadUsIndex();
      const out = await extractAndVerifySource({
        url: String(body.url || ""),
        rawText: String(body.raw_text || ""),
        idx,
        usIdx,
        saveTrack: body.save_track !== false,
      });
      return res.status(200).json(out);
    }
    if (action === "guru_list") {
      const usIdx = loadUsIndex();
      const out = await listGuruTracksWithLivePerf(idx, usIdx, 50);
      return res.status(200).json(out);
    }
    if (action === "guru_delete") {
      const out = await removeGuruTrack(String(body.track_id || ""));
      return res.status(200).json(out);
    }

    const bundle = loadBossBundle();
    const twSearch = Object.entries(idx.stocks || {}).map(([c, s]) => [
      c,
      s.n,
      s.ind,
      s.p,
      s.c,
      s.st || 0,
      s.sc || 0,
      s.fl || 0,
      s.tl || 0,
      s.w && s.w.d4 !== undefined ? s.w.d4 : null,
      s.vz || "",
    ]);
    const twToday = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const activeOffReb = (bundle.official_rebalances || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
    return res.status(200).json({
      ...bundle,
      official_rebalances: activeOffReb,
      firebase_ready: isFirebaseConfigured(),
      tw_search: twSearch,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
