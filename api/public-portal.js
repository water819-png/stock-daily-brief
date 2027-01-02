const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ROLE_META, verifyWebAccess } = require("../lib/member-auth");
const { fetchRecentStockNews } = require("../lib/stock-why-mover");

let _cachedPortal = null;
let _cachedMtime = 0;
let _cachedChainMap = null;
let _cachedChainMtime = 0;

function loadPublicPortalData() {
  const p = path.join(process.cwd(), "data", "ogdl_public_portal.json");
  const stat = fs.statSync(p);
  if (!_cachedPortal || stat.mtimeMs !== _cachedMtime) {
    _cachedPortal = JSON.parse(fs.readFileSync(p, "utf-8"));
    _cachedMtime = stat.mtimeMs;
  }
  return _cachedPortal;
}

function loadPublicSupplyChainMap() {
  const p = path.join(process.cwd(), "data", "supply_chain_public.json");
  if (!fs.existsSync(p)) return null;
  const stat = fs.statSync(p);
  if (!_cachedChainMap || stat.mtimeMs !== _cachedChainMtime) {
    _cachedChainMap = JSON.parse(fs.readFileSync(p, "utf-8"));
    _cachedChainMtime = stat.mtimeMs;
  }
  return _cachedChainMap;
}

function filterSupplyChainForTier(rawMap, perms) {
  if (!rawMap) return null;
  const allowFullChains = Boolean(perms.supply_chain_full);
  const allowDeepChips = Boolean(perms.stock_deep_charts);

  const overviewDomains = (rawMap.overview_domains || []).map((dom) => ({
    ...dom,
    clusters: (dom.clusters || []).map((cl) => ({
      ...cl,
      avg_yoy: allowDeepChips ? cl.avg_yoy : 0,
      avg_whale: allowDeepChips ? cl.avg_whale : 0,
    })),
  }));

  const chains = (rawMap.chains || []).map((ch) => {
    const unlocked = allowFullChains || Boolean(ch.free_preview);
    if (!unlocked) {
      return {
        id: ch.id,
        name: ch.name,
        full_title: ch.full_title,
        domain: ch.domain,
        free_preview: false,
        locked: true,
        summary: ch.summary,
        tw_stock_count: ch.tw_stock_count,
        avg_chg: ch.avg_chg,
        nodes: [],
        edges: [],
      };
    }
    const nodes = (ch.nodes || []).map((nd) => ({
      ...nd,
      avg_yoy: allowDeepChips ? nd.avg_yoy : 0,
      avg_whale: allowDeepChips ? nd.avg_whale : 0,
      companies: (nd.companies || []).map((c) => {
        if (!c.is_tw || allowDeepChips) return c;
        const { w_d10, w10, fl, tl, ...rest } = c;
        return rest;
      }),
    }));
    return {
      ...ch,
      locked: false,
      nodes,
    };
  });

  return {
    ...rawMap,
    overview_domains: overviewDomains,
    chains,
  };
}

function safeMatch(input, secret) {
  if (!input || !secret) return false;
  const a = Buffer.from(String(input));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function checkIsBoss(bossKey) {
  if (!bossKey) return false;
  const customPass = (process.env.BOSS_WEB_PASS || "").trim();
  const bossUid = (process.env.LINE_HQ_ALLOWED_USER_ID || "").trim();
  return (customPass && safeMatch(bossKey, customPass)) || (bossUid && safeMatch(bossKey, bossUid));
}

/**
 * 黃金三層級（＋股東組）權限矩陣：
 * - free (免費版)：大盤法人、今日熱力圖、總經與法說行事曆、個股基礎盤後卡(含15日走勢與3M區間條)
 * - basic (普通會員)：解鎖 5日週/20日月熱力圖、處置出關倒數與注意股明細、官方已公告換股＆除權息、重大事件(純產業因果版)
 * - vip (VIP會員)：全解鎖！新增 個股TDCC多週大戶vs股東人數剪刀口圖、月營收三期柱狀圖、AI公開事實摘要、15檔自選股牆
 * - partner (股東專屬)：20日月熱力圖、官方換股＆除權息、個股TDCC大戶圖＆月營收柱狀圖、15檔自選股牆
 */
function getTierMatrix(role) {
  return {
    role,
    label: (ROLE_META[role] || ROLE_META.free).label,
    supply_chain_full: role === "basic" || role === "vip" || role === "partner",
    heatmap_5d: role === "basic" || role === "vip",
    heatmap_20d: role === "basic" || role === "vip" || role === "partner",
    major_events: role === "basic" || role === "vip",
    punish_detail: role === "basic" || role === "vip",
    rebalance_exdiv: role === "basic" || role === "vip" || role === "partner",
    ipo_schedule: true,
    stock_deep_charts: role === "vip" || role === "partner",
    ai_fact_summary: role === "vip",
    insider_sbl_public: role === "vip",
    watchlist_wall: role === "vip" || role === "partner",
  };
}

function getTwTodayIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function filterActiveEr(erArr) {
  const twToday = getTwTodayIso();
  return (erArr || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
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
    sp: s.sp || [],
    pa: s.pa || "",
    locked_deep: !perms.stock_deep_charts,
    locked_ai: !perms.ai_fact_summary,
  };
  if (perms.stock_deep_charts) {
    base.rev_ym = s.rev_ym;
    base.rev_yi = s.rev_yi;
    base.rev_pm = s.rev_pm;
    base.rev_py = s.rev_py;
    base.cum_yi = s.cum_yi;
    base.cum_yoy = s.cum_yoy;
    base.mom = s.mom;
    base.yoy = s.yoy;
    base.fl = s.fl;
    base.tl = s.tl;
    base.md = s.md;
    base.w = s.w;
    base.wh = s.wh || [];
    base.ib = s.ib || [];
    base.er = filterActiveEr(s.er);
    base.sm = s.sm || 0;
    base.mg_bal = s.mg_bal || 0;
    base.sh_bal = s.sh_bal || 0;
    base.otc_sbl = s.otc_sbl;
    base.ins = s.ins || null;
  }
  return base;
}

// 合規防踩線：輸入端先濾除含券商喊盤／目標價字眼的新聞標題，輸出端再跑禁用詞黑名單過濾
const BROKER_TITLE_NOISE_RE = /(目標價|喊買|喊進|買進評等|優於大盤|劣於大盤|中立評等|重申買進|調升評等|調降評等|潛在漲幅)/i;
const FORBIDDEN_OUTPUT_RE = /(目標價|買進|賣出|建議|推薦|布局|加碼|減碼|停損|停利|續抱|觀望|進場|出場|支撐位?|壓力位?|看多|看空|低估|高估|便宜價|昂貴價|合理價|黑馬|飆股|勝率|逢低|追高|後市看俏)/g;

function sanitizeFactOutput(txt) {
  return String(txt || "").replace(FORBIDDEN_OUTPUT_RE, "〔依合規略〕");
}

async function generateCompliantFactSummary(code, s) {
  const rawNews = await fetchRecentStockNews(code, s.n);
  const cleanNews = rawNews.filter((n) => !BROKER_TITLE_NOISE_RE.test(n.title)).slice(0, 6);

  const facts = [
    `收盤價 ${s.p} 元 (單日 ${s.c >= 0 ? "+" : ""}${s.c}%)，近3月高低區間 ${s.l3 || "--"}~${s.h3 || "--"} 元`,
    `盤後法人單日統計：外資 ${s.fl >= 0 ? "+" : ""}${s.fl || 0} 張、投信 ${s.tl >= 0 ? "+" : ""}${s.tl || 0} 張、融資增減 ${s.md >= 0 ? "+" : ""}${s.md || 0} 張`,
    s.w ? `集保大戶 (${s.w.d || "最新週"})：400張以上持股 ${s.w.w4}% (週變動 ${s.w.d4 >= 0 ? "+" : ""}${s.w.d4}%)，股東人數週變動 ${s.w.dh >= 0 ? "+" : ""}${s.w.dh} 人` : "",
    s.rev_yi ? `最新月營收 (${s.rev_ym || ""})：${s.rev_yi} 億元，月增率 ${s.mom}%、年增率 ${s.yoy}%` : "",
    filterActiveEr(s.er).length ? `官方已公告 ETF 成分股異動：${filterActiveEr(s.er).map((r) => `${r.etf} ${r.act === "del" ? "剔除" : "納入"} (${r.start}~${r.end})`).join("；")}` : "",
  ].filter(Boolean);

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  let aiText = "";
  if (apiKey) {
    const sysPrompt =
      "你是嚴格遵守台灣《投信投顧法》的「公開財經數據與新聞事實摘要助手」。" +
      "僅能將提供的公開新聞與數據整理為冷靜、客觀、中立的歷史事實條列（200字內，分3點：1.公開新聞與公告摘要 2.公開籌碼統計 3.營收與官方事件）。" +
      "絕對禁止提供任何投資建議、未來預測、主觀評價或因果臆測；嚴禁出現：買進、賣出、建議、推薦、目標價、支撐、壓力、看多、看空、低估、高估、布局、觀望等詞彙。不要使用 ** 星號。";
    const userPrompt =
      `標的：${code} ${s.n} (${s.ind})\n=== 公開數據 ===\n${facts.join("\n")}\n=== 近30日公開新聞(已排除券商目標價報導) ===\n` +
      (cleanNews.length ? cleanNews.map((n) => `- [${n.date}] ${n.title}`).join("\n") : "近30日無重大單一公開新聞");

    for (const model of ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite"]) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      try {
        const resp = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ model, input: userPrompt, system_instruction: sysPrompt, store: false }),
          signal: ctrl.signal,
        });
        clearTimeout(t);
        if (!resp.ok) continue;
        const data = await resp.json();
        let out = data.output_text || "";
        if (!out) {
          const parts = [];
          for (const st of data.steps || []) if (st.type === "model_output") for (const c of st.content || []) if (c.type === "text" && c.text) parts.push(c.text);
          for (const o of data.outputs || []) if (o.type === "text" && o.text) parts.push(o.text);
          out = parts.join("\n").trim();
        }
        if (out) {
          aiText = sanitizeFactOutput(out.replace(/\*\*/g, "").trim());
          break;
        }
      } catch (_) {
        clearTimeout(t);
      }
    }
  }

  return {
    ai_summary: aiText,
    facts,
    news: cleanNews.slice(0, 5),
    disclaimer: "⚠️ 以上內容均為公開市場歷史數據與新聞之自動化事實重述，不代表任何投資建議或未來走勢預測。",
  };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = req.method === "POST"
    ? (typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {}))
    : (req.query || {});

  const action = String(body.action || "init");
  const rawToken = String(body.token || req.headers["x-member-token"] || "").trim();
  const bossKey = String(body.boss_key || req.headers["x-boss-key"] || "").trim();
  const previewRole = String(body.preview_role || "").trim();
  const agreeTerms = Boolean(body.agree_terms);
  const isBoss = checkIsBoss(bossKey) || checkIsBoss(rawToken);

  try {
    const d = loadPublicPortalData();
    let auth = { ok: true, role: "free", role_label: ROLE_META.free.label, expires_at: "" };

    if (isBoss) {
      const targetRole = ROLE_META[previewRole] ? previewRole : "vip";
      auth = {
        ok: true,
        role: targetRole,
        role_label: `${ROLE_META[targetRole].label} (總裁視角預覽)`,
        expires_at: "總裁無限期",
      };
    } else if (action === "login") {
      auth = await verifyWebAccess(rawToken, agreeTerms);
      if (!auth.ok) {
        return res.status(200).json({ ok: false, error: auth.error, need_terms: Boolean(auth.need_terms) });
      }
    } else if (rawToken) {
      const chk = await verifyWebAccess(rawToken, false);
      if (chk.ok) auth = chk;
    }

    const perms = getTierMatrix(auth.role || "free");

    if (action === "supply_chain_map") {
      const rawMap = loadPublicSupplyChainMap();
      if (!rawMap) {
        return res.status(200).json({ ok: false, error: "產業鏈地圖資料包尚未就緒" });
      }
      return res.status(200).json({
        ok: true,
        perms,
        map: filterSupplyChainForTier(rawMap, perms),
      });
    }

    if (action === "stock") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = d.stocks[q] ? q : (d.name_to_code[body.code] || "");
      if (!code || !d.stocks[code]) {
        return res.status(200).json({ ok: false, error: `查無「${body.code || ""}」之官方上市櫃盤後資料` });
      }
      return res.status(200).json({
        ok: true,
        trade_date: d.trade_date,
        spark_dates: d.spark_dates || [],
        perms,
        stock: formatStockForTier(code, d.stocks[code], perms),
      });
    }

    if (action === "ai_facts") {
      if (!perms.ai_fact_summary) {
        return res.status(200).json({ ok: false, locked: true, error: "AI 公開新聞與籌碼事實摘要為 VIP 會員專屬功能" });
      }
      const q = String(body.code || "").trim().toUpperCase();
      const code = d.stocks[q] ? q : (d.name_to_code[body.code] || "");
      if (!code || !d.stocks[code]) {
        return res.status(200).json({ ok: false, error: "查無該股資料" });
      }
      const summary = await generateCompliantFactSummary(code, d.stocks[code]);
      return res.status(200).json({ ok: true, code, ...summary });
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

    const searchList = Object.entries(d.stocks).map(([c, s]) => [c, s.n, s.ind, s.p, s.c]);
    const ps = d.punish_summary || {};
    const meList = d.major_events_public || [];

    return res.status(200).json({
      ok: true,
      is_boss: isBoss,
      updated_at: d.updated_at,
      trade_date: d.trade_date,
      stock_count: d.stock_count,
      attribution: d.attribution,
      member: {
        role: auth.role,
        label: auth.role_label || perms.label,
        expires_at: auth.expires_at || "",
      },
      perms,
      spark_dates: d.spark_dates || [],
      market: d.market,
      heatmaps: {
        d1: d.heatmaps?.d1 || { sectors: [] },
        d5: perms.heatmap_5d ? d.heatmaps?.d5 : { locked: true, count: (d.heatmaps?.d5?.sectors || []).length },
        d20: perms.heatmap_20d ? d.heatmaps?.d20 : { locked: true, count: (d.heatmaps?.d20?.sectors || []).length },
      },
      major_events: perms.major_events ? meList : [],
      major_events_count: meList.length,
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
      official_rebalances: perms.rebalance_exdiv ? (d.official_rebalances || []).filter((r) => !r.end_iso || r.end_iso >= getTwTodayIso()) : [],
      rebalance_count: (d.official_rebalances || []).filter((r) => !r.end_iso || r.end_iso >= getTwTodayIso()).length,
      ex_dividends: perms.rebalance_exdiv ? (d.ex_dividends || []) : [],
      ex_div_count: (d.ex_dividends || []).length,
      ipo_public: perms.ipo_schedule ? (d.ipo_public || []) : [],
      ipo_count: (d.ipo_public || []).length,
      insider_transfers: perms.insider_sbl_public ? (d.insider_transfers || []) : [],
      insider_transfer_count: (d.insider_transfers || []).length,
      forced_covers: perms.insider_sbl_public ? (d.forced_covers || []) : [],
      forced_cover_count: (d.forced_covers || []).length,
      search_index: searchList,
      default_stock: formatStockForTier("2330", d.stocks["2330"], perms),
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
