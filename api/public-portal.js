const fs = require("fs");
const path = require("path");
const { ROLE_META, verifyWebAccess } = require("../lib/member-auth");

let _cachedPortal = null;
let _cachedMtime = 0;

function loadPublicPortalData() {
  const p = path.join(process.cwd(), "data", "ogdl_public_portal.json");
  const stat = fs.statSync(p);
  if (!_cachedPortal || stat.mtimeMs !== _cachedMtime) {
    _cachedPortal = JSON.parse(fs.readFileSync(p, "utf-8"));
    _cachedMtime = stat.mtimeMs;
  }
  return _cachedPortal;
}

function getTierMatrix(role) {
  return {
    role,
    label: (ROLE_META[role] || ROLE_META.free).label,
    heatmap_5d: role === "basic" || role === "vip",
    heatmap_20d: role === "partner" || role === "basic" || role === "vip",
    punish_detail: role === "basic" || role === "vip",
    rebalance_exdiv: role === "partner" || role === "basic" || role === "vip",
    stock_deep_chip: role === "partner" || role === "basic" || role === "vip",
    cb_screener: role === "vip",
    watchlist_wall: role === "partner" || role === "vip",
  };
}

function formatStockForTier(code, s, perms) {
  if (!s) return null;
  const base = {
    code,
    n: s.n,
    m: s.m,
    ind: s.ind,
    p: s.p,
    c: s.c,
    pe: s.pe,
    pb: s.pb,
    yd: s.yd,
    h1: s.h1,
    l1: s.l1,
    h3: s.h3,
    l3: s.l3,
    m20: s.m20,
    m60: s.m60,
    pa: s.pa || "",
    locked_deep: !perms.stock_deep_chip,
  };
  if (perms.stock_deep_chip) {
    base.rev_ym = s.rev_ym;
    base.rev_yi = s.rev_yi;
    base.mom = s.mom;
    base.yoy = s.yoy;
    base.fl = s.fl;
    base.tl = s.tl;
    base.md = s.md;
    base.w = s.w;
    base.er = s.er || [];
  }
  return base;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let body = {};
  if (req.method === "POST") {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  } else {
    body = req.query || {};
  }

  const action = String(body.action || "init");
  const rawToken = String(body.token || req.headers["x-member-token"] || "").trim();
  const agreeTerms = Boolean(body.agree_terms);

  try {
    const d = loadPublicPortalData();
    let auth = { ok: true, role: "free", role_label: ROLE_META.free.label, expires_at: "" };

    if (action === "login") {
      auth = await verifyWebAccess(rawToken, agreeTerms);
      if (!auth.ok) {
        return res.status(200).json({ ok: false, error: auth.error, need_terms: Boolean(auth.need_terms) });
      }
    } else if (rawToken) {
      const chk = await verifyWebAccess(rawToken, false);
      if (chk.ok) auth = chk;
    }

    const perms = getTierMatrix(auth.role || "free");

    if (action === "stock") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = d.stocks[q] ? q : (d.name_to_code[body.code] || "");
      if (!code || !d.stocks[code]) {
        return res.status(200).json({ ok: false, error: `查無「${body.code || ""}」之官方上市櫃盤後資料` });
      }
      return res.status(200).json({
        ok: true,
        trade_date: d.trade_date,
        perms,
        stock: formatStockForTier(code, d.stocks[code], perms),
      });
    }

    if (action === "watchlist") {
      if (!perms.watchlist_wall) {
        return res.status(200).json({ ok: false, locked: true, error: "個人自選股追蹤牆為 VIP ／ 股東專屬功能" });
      }
      const codes = Array.isArray(body.codes) ? body.codes.slice(0, 15) : [];
      const items = codes
        .map((c) => String(c || "").trim().toUpperCase())
        .filter((c) => d.stocks[c])
        .map((c) => formatStockForTier(c, d.stocks[c], perms));
      return res.status(200).json({ ok: true, trade_date: d.trade_date, items });
    }

    // action === "init" or "login": 回傳首頁總覽（依權限嚴格後端遮罩未解鎖數據）
    const searchList = Object.entries(d.stocks).map(([c, s]) => [c, s.n, s.ind, s.p, s.c]);
    const ps = d.punish_summary || {};

    return res.status(200).json({
      ok: true,
      updated_at: d.updated_at,
      trade_date: d.trade_date,
      stock_count: d.stock_count,
      attribution: d.attribution,
      member: {
        role: auth.role,
        label: perms.label,
        expires_at: auth.expires_at || "",
      },
      perms,
      market: d.market,
      heatmaps: {
        d1: d.heatmaps?.d1 || { sectors: [] },
        d5: perms.heatmap_5d ? d.heatmaps?.d5 : { locked: true, count: (d.heatmaps?.d5?.sectors || []).length },
        d20: perms.heatmap_20d ? d.heatmaps?.d20 : { locked: true, count: (d.heatmaps?.d20?.sectors || []).length },
      },
      calendar_events: d.calendar_events || [],
      punish_summary: {
        date: ps.date || d.trade_date,
        punish_count: ps.punish_count || 0,
        releasing_count: ps.releasing_count || 0,
        attention_count: ps.attention_count || 0,
        locked: !perms.punish_detail,
        punish: perms.punish_detail ? ps.punish : [],
        releasing_soon: perms.punish_detail ? ps.releasing_soon : [],
        attention: perms.punish_detail ? ps.attention : [],
      },
      official_rebalances: perms.rebalance_exdiv ? (d.official_rebalances || []) : [],
      rebalance_count: (d.official_rebalances || []).length,
      ex_dividends: perms.rebalance_exdiv ? (d.ex_dividends || []) : [],
      ex_div_count: (d.ex_dividends || []).length,
      cb_terms: perms.cb_screener ? (d.cb_terms || []) : [],
      cb_count: (d.cb_terms || []).length,
      search_index: searchList,
      default_stock: formatStockForTier("2330", d.stocks["2330"], perms),
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
