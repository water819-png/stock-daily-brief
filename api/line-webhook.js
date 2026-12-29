const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  ROLE_META,
  touchUser,
  getMember,
  redeemLicense,
  buildMemberStatusFlex,
} = require("../lib/member-auth");

const PORTAL_URL = "https://stock-daily-brief.vercel.app/portal";

let _cachedIndex = null;
let _cachedIndexMtime = 0;
let _cachedPortal = null;
let _cachedPortalMtime = 0;

function loadIndex() {
  const indexPath = path.join(process.cwd(), "data", "line_bot_index.json");
  const stat = fs.statSync(indexPath);
  if (_cachedIndex && _cachedIndexMtime === stat.mtimeMs) {
    return _cachedIndex;
  }
  _cachedIndex = JSON.parse(fs.readFileSync(indexPath, "utf-8"));
  _cachedIndexMtime = stat.mtimeMs;
  return _cachedIndex;
}

function loadPortalData() {
  const portalPath = path.join(process.cwd(), "data", "ogdl_public_portal.json");
  const stat = fs.statSync(portalPath);
  if (_cachedPortal && _cachedPortalMtime === stat.mtimeMs) {
    return _cachedPortal;
  }
  _cachedPortal = JSON.parse(fs.readFileSync(portalPath, "utf-8"));
  _cachedPortalMtime = stat.mtimeMs;
  return _cachedPortal;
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

function isBasicOrAbove(role) {
  return role === "basic" || role === "vip" || role === "partner";
}

function isVipOrAbove(role) {
  return role === "vip" || role === "partner";
}

/**
 * 依會員等級動態變身底部漂浮按鈕 (Quick Reply)
 * - free  (6 顆)：今日早報 ｜ 盤後大盤 ｜ 股票抽籤 ｜ 近期焦點 ｜ 我的權限 ｜ 功能說明(?)
 * - basic (9 顆)：+ 處置注意股 ｜ 官方換股公告 ｜ 除權息預告 ｜ 開啟網頁戰情
 * - vip   (12顆)：+ 大戶籌碼異動 ｜ 高券資比排行 ｜ 董監持股雷達
 */
function quickReplyItems(role = "free") {
  const msgBtn = (label, text) => ({
    type: "action",
    action: { type: "message", label, text },
  });
  const uriBtn = (label, uri) => ({
    type: "action",
    action: { type: "uri", label, uri },
  });

  if (isVipOrAbove(role)) {
    return {
      items: [
        msgBtn("🌅 今日早報", "早報"),
        msgBtn("📊 盤後大盤", "大盤"),
        msgBtn("🐋 大戶籌碼異動", "大戶籌碼"),
        msgBtn("🔥 高券資比排行", "高券資比"),
        msgBtn("🏛️ 董監持股雷達", "董監持股"),
        msgBtn("🎟️ 股票抽籤", "股票抽籤"),
        msgBtn("🚨 處置注意股", "處置股"),
        msgBtn("🔄 官方換股公告", "換股公告"),
        msgBtn("💰 除權息預告", "除權息"),
        msgBtn("📅 近期焦點", "近期焦點"),
        uriBtn("🌐 開啟網頁戰情", PORTAL_URL),
        msgBtn("❓ 功能說明", "?"),
      ],
    };
  }

  if (isBasicOrAbove(role)) {
    return {
      items: [
        msgBtn("🌅 今日早報", "早報"),
        msgBtn("📊 盤後大盤", "大盤"),
        msgBtn("🎟️ 股票抽籤", "股票抽籤"),
        msgBtn("🚨 處置注意股", "處置股"),
        msgBtn("🔄 官方換股公告", "換股公告"),
        msgBtn("💰 除權息預告", "除權息"),
        msgBtn("📅 近期焦點", "近期焦點"),
        uriBtn("🌐 開啟網頁戰情", PORTAL_URL),
        msgBtn("❓ 功能說明", "?"),
      ],
    };
  }

  return {
    items: [
      msgBtn("🌅 今日早報", "早報"),
      msgBtn("📊 盤後大盤", "大盤"),
      msgBtn("🎟️ 股票抽籤", "股票抽籤"),
      msgBtn("📅 近期焦點", "近期焦點"),
      msgBtn("🔑 我的權限", "我的權限"),
      msgBtn("❓ 功能說明", "?"),
    ],
  };
}

function fmtSigned(val, unit = "") {
  const n = Number(val || 0);
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toLocaleString("en-US")}${unit}`;
}

function getTwTodayIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 計算近 20 日外資／投信累計買賣超與連買／連賣天數（來源：ogdl_public_portal.json 之 ib 20 日陣列）
 */
function calcInst20dStats(ibArr) {
  if (!Array.isArray(ibArr) || !ibArr.length) return null;
  let fSum = 0;
  let tSum = 0;
  for (const row of ibArr) {
    fSum += Number(row?.[0] || 0);
    tSum += Number(row?.[1] || 0);
  }
  const calcStreak = (colIdx) => {
    let streak = 0;
    let dir = 0;
    for (let i = ibArr.length - 1; i >= 0; i--) {
      const v = Number(ibArr[i]?.[colIdx] || 0);
      if (v === 0) break;
      const curDir = v > 0 ? 1 : -1;
      if (dir === 0) {
        dir = curDir;
        streak = 1;
      } else if (curDir === dir) {
        streak++;
      } else {
        break;
      }
    }
    if (streak === 0) return "當日持平";
    return dir > 0 ? `連買 ${streak} 日` : `連賣 ${streak} 日`;
  };
  return {
    days: ibArr.length,
    fSum: Math.round(fSum),
    tSum: Math.round(tSum),
    fStreak: calcStreak(0),
    tStreak: calcStreak(1),
  };
}

function buildLockedFeatureFlex(featureTitle, requiredTierLabel, role) {
  return {
    type: "flex",
    altText: `🔒 ${featureTitle} 為 ${requiredTierLabel} 專屬公開數據模組`,
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "kilo",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E293B",
        paddingAll: "14px",
        contents: [
          { type: "text", text: `🔒 ${featureTitle}`, color: "#FBBF24", weight: "bold", size: "md", wrap: true },
          { type: "text", text: `${requiredTierLabel} 專屬自動化公開數據模組`, color: "#CBD5E1", size: "xxs", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: `您目前為【${(ROLE_META[role] || ROLE_META.free).label}】。升級至 ${requiredTierLabel} 後，即可於 LINE 與網頁戰情網同步調閱此項官方公開統計數據。`,
            size: "xs",
            color: "#334155",
            wrap: true,
          },
          {
            type: "text",
            text: "💡 若您已取得授權序號（MB-...），直接貼入本對話框即可立即開通並自動切換專屬選單按鈕！",
            size: "xxs",
            color: "#64748B",
            wrap: true,
          },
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
            color: "#2563EB",
            height: "sm",
            action: { type: "uri", label: "🌐 開啟網頁數據戰情網", uri: PORTAL_URL },
          },
        ],
      },
    },
  };
}

/**
 * 三層分級個股官方盤後公開數據卡（100% 政府開放資料 OGDL、零買賣建議或評價字眼）
 * - free ：收盤價、PE/PB/殖利率/營收YoY、公開均線與高低區間、三大法人當日買賣超
 * - basic：+ 處置/注意股與官方指數換股公告 + 近 20 日外資/投信累計買賣超與連買天數
 * - vip  ：+ 集保(TDCC) 400張/千張大戶與股東人數週變化 + 官方券資比/借券 + 董監持股/設質/申報轉讓 + 掛牌CB條款
 */
function buildStockFlex(code, og, idxStock, cbMatches, tradeDate, role = "free") {
  const s = og || idxStock || {};
  const price = s.p ?? "--";
  const chg = Number(s.c || 0);
  const chgColor = chg > 0 ? "#DC2626" : chg < 0 ? "#16A34A" : "#475569";
  const headerBg = isVipOrAbove(role) ? "#1E1B4B" : isBasicOrAbove(role) ? "#0F2942" : "#0F172A";
  const tierBadge = isVipOrAbove(role) ? "👑 VIP 深度版" : isBasicOrAbove(role) ? "🔵 普通會員" : `${s.m || "上市"}`;

  const bodyContents = [
    {
      type: "box",
      layout: "baseline",
      contents: [
        { type: "text", text: `${price} 元`, size: "xxl", weight: "bold", color: chgColor, flex: 0 },
        { type: "text", text: ` (${fmtSigned(chg, "%")})`, size: "md", weight: "bold", color: chgColor, margin: "sm", flex: 0 },
        { type: "text", text: `📅 官方收盤 (${tradeDate})`, size: "xxs", color: "#64748B", align: "end" },
      ],
    },
  ];

  // 基本面財報（PE / PB / 殖利率 / 最新月營收 YoY）
  const fundParts = [];
  if (s.pe) fundParts.push(`PE ${s.pe}x`);
  if (s.pb) fundParts.push(`PB ${s.pb}x`);
  if (s.yd) fundParts.push(`殖利率 ${s.yd}%`);
  if (s.yoy !== undefined && s.yoy !== null) fundParts.push(`月營收 YoY ${fmtSigned(s.yoy, "%")}`);
  if (fundParts.length) {
    bodyContents.push({
      type: "text",
      text: fundParts.join(" ｜ "),
      size: "xs",
      color: "#475569",
      margin: "sm",
      wrap: true,
    });
  }

  // 普通會員 / VIP 解鎖：處置／注意股標記 & 進行中官方指數定審換股公告
  if (isBasicOrAbove(role)) {
    if (s.pa) {
      bodyContents.push({
        type: "box",
        layout: "vertical",
        margin: "md",
        paddingAll: "8px",
        backgroundColor: "#FEF2F2",
        borderColor: "#FCA5A5",
        borderWidth: "1px",
        cornerRadius: "8px",
        contents: [
          { type: "text", text: `🚨 官方交易警示公告：${s.pa}`, size: "xxs", weight: "bold", color: "#B91C1C", wrap: true },
        ],
      });
    }
    const twTodayIso = getTwTodayIso();
    const activeReb = (s.er || []).filter((x) => !x.end_iso || twTodayIso <= x.end_iso);
    for (const rb of activeReb) {
      const isDel = rb.act === "del";
      const dayNote = rb.days > 1 ? `過渡期 ${rb.days} 交易日` : "單日生效";
      bodyContents.push({
        type: "box",
        layout: "vertical",
        margin: "sm",
        paddingAll: "8px",
        backgroundColor: isDel ? "#FEF2F2" : "#EFF6FF",
        borderColor: isDel ? "#FCA5A5" : "#93C5FD",
        borderWidth: "1px",
        cornerRadius: "8px",
        contents: [
          {
            type: "text",
            text: isDel ? `📢 指數定審公告：${rb.etf} 成分股刪除` : `📢 指數定審公告：${rb.etf} 成分股納入`,
            size: "xs",
            weight: "bold",
            color: isDel ? "#B91C1C" : "#1D4ED8",
            wrap: true,
          },
          {
            type: "text",
            text: `公告調整期間 ${rb.start}～${rb.end}（${dayNote}）`,
            size: "xxs",
            color: isDel ? "#991B1B" : "#1E40AF",
            margin: "xs",
            wrap: true,
          },
        ],
      });
    }
  }

  // 公開均線與歷史高低區間（所有等級皆可查看純客觀均線與區間）
  const sp = Array.isArray(s.sp) ? s.sp : [];
  let ma5 = 0;
  let ma20 = Number(s.m20 || idxStock?.ta?.m20 || 0);
  const ma60 = Number(s.m60 || idxStock?.ta?.m60 || 0);
  if (sp.length >= 5) {
    ma5 = Number((sp.slice(-5).reduce((a, b) => a + Number(b || 0), 0) / 5).toFixed(2));
  }
  if (!ma20 && sp.length >= 20) {
    ma20 = Number((sp.slice(-20).reduce((a, b) => a + Number(b || 0), 0) / 20).toFixed(2));
  }
  const l1 = s.l1 || idxStock?.hr?.l1 || 0;
  const h1 = s.h1 || idxStock?.hr?.h1 || 0;
  const l3 = s.l3 || idxStock?.hr?.l3 || 0;
  const h3 = s.h3 || idxStock?.hr?.h3 || 0;

  const coordRows = [];
  if (ma5 || ma20 || ma60) {
    const maParts = [];
    if (ma5) maParts.push(`5MA ${ma5}`);
    if (ma20) maParts.push(`20MA ${ma20}`);
    if (ma60) maParts.push(`60MA ${ma60}`);
    coordRows.push({
      type: "box",
      layout: "horizontal",
      contents: [
        { type: "text", text: "公開均線數值", size: "xxs", color: "#64748B", flex: 4 },
        { type: "text", text: maParts.join(" / "), size: "xxs", weight: "bold", color: "#059669", align: "end", flex: 6, adjustMode: "shrink-to-fit" },
      ],
    });
  }
  if (l1 > 0 && h1 > 0) {
    coordRows.push({
      type: "box",
      layout: "horizontal",
      contents: [
        { type: "text", text: "近 1 月高低區間", size: "xxs", color: "#64748B", flex: 4 },
        { type: "text", text: `${l1} ~ ${h1} 元`, size: "xxs", weight: "bold", color: "#0F172A", align: "end", flex: 6 },
      ],
    });
  }
  if (l3 > 0 && h3 > 0) {
    coordRows.push({
      type: "box",
      layout: "horizontal",
      contents: [
        { type: "text", text: "近 3 月高低區間", size: "xxs", color: "#64748B", flex: 4 },
        { type: "text", text: `${l3} ~ ${h3} 元`, size: "xxs", weight: "bold", color: "#1E40AF", align: "end", flex: 6 },
      ],
    });
  }
  if (coordRows.length) {
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: "📐 公開均線與歷史高低區間",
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

  // 三大法人買賣超（免費版：當日；普通／VIP：額外附上近 20 日累計買賣超與連買天數）
  bodyContents.push({ type: "separator", margin: "md" });
  bodyContents.push({
    type: "text",
    text: isBasicOrAbove(role) ? "🏦 三大法人當日 ＆ 近 20 日累計統計" : "🏦 三大法人當日公開買賣超",
    size: "xs",
    weight: "bold",
    color: "#0369A1",
    margin: "md",
  });
  const chipLines = [
    `當日買賣超：外資 ${fmtSigned(s.fl, "張")} ｜ 投信 ${fmtSigned(s.tl, "張")}`,
  ];
  if (s.md !== undefined && s.md !== null) {
    chipLines.push(`融資單日增減：${fmtSigned(s.md, "張")}`);
  }
  if (isBasicOrAbove(role) && Array.isArray(s.ib) && s.ib.length) {
    const st20 = calcInst20dStats(s.ib);
    if (st20) {
      chipLines.push(`近 ${st20.days} 日外資：累計 ${fmtSigned(st20.fSum, "張")}（${st20.fStreak}）`);
      chipLines.push(`近 ${st20.days} 日投信：累計 ${fmtSigned(st20.tSum, "張")}（${st20.tStreak}）`);
    }
  }
  bodyContents.push({
    type: "text",
    text: chipLines.join("\n"),
    size: "xs",
    color: "#334155",
    margin: "xs",
    wrap: true,
  });

  // VIP 會員專屬深度籌碼層：TDCC 集保大戶週變化 + 券資比/借券 + 董監事持股設質 + 掛牌 CB
  if (isVipOrAbove(role)) {
    if (s.w && (s.w.w4 || s.w.w10 || s.w.h)) {
      bodyContents.push({ type: "separator", margin: "md" });
      bodyContents.push({
        type: "text",
        text: `🐋 集保 (TDCC) 大戶與股東週變化 (${s.w.d || "最新"})`,
        size: "xs",
        weight: "bold",
        color: "#6D28D9",
        margin: "md",
      });
      const whaleLines = [
        `400張大戶：${s.w.w4 ?? "--"}%（週變化 ${fmtSigned(s.w.d4, "%")}）`,
        `千張大戶：${s.w.w10 ?? "--"}%（週變化 ${fmtSigned(s.w.d10, "%")}）`,
        `總股東數：${Number(s.w.h || 0).toLocaleString("en-US")} 人（週變化 ${fmtSigned(s.w.dh, "人")}）`,
      ];
      bodyContents.push({
        type: "text",
        text: whaleLines.join("\n"),
        size: "xs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    }

    const creditLines = [];
    if (s.mg_bal || s.sh_bal || s.sm) {
      const sblPart = s.otc_sbl !== undefined && s.otc_sbl !== null
        ? ` ｜ 櫃買借券 ${Number(s.otc_sbl).toLocaleString("en-US")}張`
        : "";
      creditLines.push(`官方券資比：${s.sm ?? 0}%（券 ${Number(s.sh_bal || 0).toLocaleString("en-US")} / 資 ${Number(s.mg_bal || 0).toLocaleString("en-US")} 張${sblPart}）`);
    }
    if (s.ins) {
      creditLines.push(`董監持股 (${s.ins.ym || "最新"})：${s.ins.hp ?? "--"}%（較選任 ${fmtSigned(s.ins.dl, "張")}）｜ 設質比 ${s.ins.pp ?? 0}%`);
      if (Array.isArray(s.ins.tr) && s.ins.tr.length) {
        const t0 = s.ins.tr[0];
        creditLines.push(`📢 內部人申報轉讓：${t0.date} ${t0.role}${t0.person} 申報 ${t0.lots} 張 (${t0.method})`);
      }
    }
    if (s.rev_ym && s.rev_yi) {
      creditLines.push(`月營收 (${s.rev_ym})：${s.rev_yi} 億（MoM ${fmtSigned(s.mom, "%")} / 累計YoY ${fmtSigned(s.cum_yoy, "%")}）`);
    }
    if (Array.isArray(cbMatches) && cbMatches.length) {
      const cbTxt = cbMatches.slice(0, 3).map((c) => `${c.cb_name}(${c.cb_code}) 收${c.cb_close}`).join("、");
      creditLines.push(`💎 掛牌可轉債：${cbTxt}`);
    }
    if (creditLines.length) {
      bodyContents.push({ type: "separator", margin: "md" });
      bodyContents.push({
        type: "text",
        text: "🏛️ 信用券資比・董監設質・月營收與 CB",
        size: "xs",
        weight: "bold",
        color: "#B45309",
        margin: "md",
      });
      bodyContents.push({
        type: "text",
        text: creditLines.join("\n"),
        size: "xs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    }
  } else {
    const lockHint = role === "basic"
      ? "🔒 升級 VIP 可解鎖：集保千張大戶週變化、官方券資比、董監持股設質與掛牌可轉債"
      : "🔒 升級普通／VIP會員可解鎖：近20日法人連買統計、集保大戶週變化、券資比與董監設質";
    bodyContents.push({ type: "separator", margin: "md" });
    bodyContents.push({
      type: "text",
      text: lockHint,
      size: "xxs",
      color: "#64748B",
      margin: "sm",
      wrap: true,
    });
  }

  const footerContents = [];
  if (isBasicOrAbove(role)) {
    footerContents.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: { type: "uri", label: "🌐 開啟網頁看 20 日法人與大戶圖表", uri: PORTAL_URL },
    });
  }
  footerContents.push({
    type: "text",
    text: "資料來源：證交所／櫃買中心／集保結算所／公開資訊觀測站開放資料 (OGDL)，僅供客觀統計參考，無買賣推介之意",
    size: "xxs",
    color: "#94A3B8",
    align: "center",
    wrap: true,
  });

  return {
    type: "flex",
    altText: `${s.n}(${code}) ${price}元 (${fmtSigned(chg, "%")})｜官方盤後公開數據統計`,
    quickReply: quickReplyItems(role),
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
              { type: "text", text: tierBadge, color: "#FDE68A", size: "xs", weight: "bold", align: "end", gravity: "center", flex: 3 },
            ],
          },
          {
            type: "text",
            text: s.ind ? `官方盤後公開統計 ｜ ${s.ind}` : "官方盤後公開統計",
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
        contents: bodyContents,
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        spacing: "xs",
        contents: footerContents,
      },
    },
  };
}

function buildPunishFlex(ogdl, role) {
  const ps = ogdl.punish_summary || {};
  const punishList = (ps.punish || []).slice(0, 5);
  const attList = (ps.attention || []).slice(0, 6);
  const contents = [
    {
      type: "text",
      text: `統計基準日：${ps.date || ogdl.trade_date} ｜ 分盤處置 ${ps.punish_count || 0} 檔・注意股 ${ps.attention_count || 0} 檔`,
      size: "xxs",
      color: "#64748B",
      wrap: true,
    },
  ];

  contents.push({ type: "separator", margin: "sm" });
  contents.push({ type: "text", text: "⛔ 目前分盤處置股與出關日程", size: "xs", weight: "bold", color: "#B91C1C", margin: "sm" });
  if (!punishList.length) {
    contents.push({ type: "text", text: "• 目前無分盤處置中個股", size: "xs", color: "#475569", margin: "xs" });
  } else {
    punishList.forEach((p) => {
      contents.push({
        type: "box",
        layout: "vertical",
        margin: "xs",
        paddingAll: "8px",
        backgroundColor: "#FEF2F2",
        cornerRadius: "6px",
        action: { type: "message", label: `${p.n}(${p.c})`, text: String(p.c) },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${p.n} (${p.c})`, size: "xs", weight: "bold", color: "#991B1B", flex: 6 },
              { type: "text", text: `剩 ${p.days_left ?? "--"} 日 (${p.end}迄)`, size: "xxs", weight: "bold", color: "#DC2626", align: "end", flex: 4 },
            ],
          },
          { type: "text", text: `${p.interval || "分盤處置"} ｜ ${p.reason || "官方處置公告"}`, size: "xxs", color: "#7F1D1D", margin: "xs", wrap: true },
        ],
      });
    });
  }

  if (attList.length) {
    contents.push({ type: "separator", margin: "md" });
    contents.push({ type: "text", text: "⚠️ 最新官方注意股摘要（點選可查個股）", size: "xs", weight: "bold", color: "#B45309", margin: "sm" });
    attList.forEach((a) => {
      contents.push({
        type: "box",
        layout: "horizontal",
        margin: "xs",
        action: { type: "message", label: `${a.n}(${a.c})`, text: String(a.c) },
        contents: [
          { type: "text", text: `• ${a.n} (${a.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5 },
          { type: "text", text: `${a.m || ""} 注意公告`, size: "xxs", color: "#B45309", align: "end", flex: 5 },
        ],
      });
    });
  }

  return {
    type: "flex",
    altText: `🚨 證交所／櫃買官方處置與注意股公告 (${ps.date || ogdl.trade_date})`,
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#7F1D1D",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🚨 官方處置出關與注意股雷達", color: "#FEE2E2", weight: "bold", size: "md" },
          { type: "text", text: "證交所／櫃買中心公開交易警示資訊彙整", color: "#FECACA", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "純官方處置與注意交易資訊彙整，無任何買賣建議", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildRebalanceFlex(ogdl, role) {
  const twToday = getTwTodayIso();
  const active = (ogdl.official_rebalances || []).filter((r) => !r.end_iso || r.end_iso >= twToday);
  const contents = [];
  if (!active.length) {
    contents.push({
      type: "text",
      text: "目前無處於過渡調整期間之臺灣指數公司／官方已公告 ETF 定審換股事件。",
      size: "xs",
      color: "#475569",
      wrap: true,
    });
  } else {
    active.slice(0, 4).forEach((r, idx) => {
      const adds = (r.adds || []).map((x) => `${x.n}(${x.c})`).join("、") || "無";
      const dels = (r.deletes || r.dels || []).map((x) => `${x.n}(${x.c})`).join("、");
      if (idx > 0) contents.push({ type: "separator", margin: "md" });
      contents.push({
        type: "text",
        text: `📢 ${r.etf_code} ${r.etf_name}（${r.start}～${r.end}｜${r.days || 1}日過渡）`,
        size: "xs",
        weight: "bold",
        color: "#1D4ED8",
        margin: idx === 0 ? "none" : "md",
        wrap: true,
      });
      contents.push({
        type: "text",
        text: `➕ 公告納入：${adds}`,
        size: "xxs",
        color: "#0F172A",
        margin: "xs",
        wrap: true,
      });
      if (dels) {
        contents.push({
          type: "text",
          text: `➖ 公告刪除：${dels}`,
          size: "xxs",
          color: "#64748B",
          margin: "xs",
          wrap: true,
        });
      }
    });
  }

  return {
    type: "flex",
    altText: "🔄 官方已公告 ETF 定期審核換股日程",
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1E3A8A",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🔄 官方已公告 ETF 換股過渡期", color: "#FFFFFF", weight: "bold", size: "md" },
          { type: "text", text: "臺灣指數公司公開定審公告（到期自動下架）", color: "#BFDBFE", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "僅揭示官方已公開發布之指數成分股異動事實，無買賣推介之意", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildWhaleTopFlex(ogdl, role) {
  const entries = Object.entries(ogdl.stocks || {})
    .filter(([, s]) => s.w && typeof s.w.d10 === "number" && (s.w.h || 0) >= 1500 && s.p > 0)
    .sort((a, b) => (b[1].w.d10 || 0) - (a[1].w.d10 || 0))
    .slice(0, 8);

  const whaleDate = entries[0]?.[1]?.w?.d || ogdl.trade_date;
  const rows = entries.map(([code, s], i) => ({
    type: "box",
    layout: "vertical",
    margin: i === 0 ? "none" : "sm",
    paddingAll: "8px",
    backgroundColor: "#F8FAFC",
    cornerRadius: "6px",
    action: { type: "message", label: `${s.n}(${code})`, text: String(code) },
    contents: [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: `${i + 1}. ${s.n} (${code})`, size: "xs", weight: "bold", color: "#0F172A", flex: 6 },
          { type: "text", text: `千張 ${fmtSigned(s.w.d10, "%")}`, size: "xs", weight: "bold", color: "#6D28D9", align: "end", flex: 4 },
        ],
      },
      {
        type: "text",
        text: `千張持股 ${s.w.w10}% ｜ 股東數 ${fmtSigned(s.w.dh, "人")} ｜ 收盤 ${s.p}元`,
        size: "xxs",
        color: "#475569",
        margin: "xs",
        wrap: true,
      },
    ],
  }));

  return {
    type: "flex",
    altText: `🐋 集保 (TDCC) 千張大戶週持股增加排行 (${whaleDate})`,
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#4C1D95",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🐋 集保千張大戶週增幅客觀統計", color: "#F3E8FF", weight: "bold", size: "md" },
          { type: "text", text: `集保結算所基準日：${whaleDate} ｜ 點選任一列看深度卡`, color: "#DDD6FE", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: rows },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "資料來源：TDCC 集保結算所股權分散表開放資料，純歷史統計排序", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildShortRatioFlex(ogdl, role) {
  const topSm = Object.entries(ogdl.stocks || {})
    .filter(([, s]) => (s.sm || 0) > 0 && (s.sh_bal || 0) >= 300)
    .sort((a, b) => (b[1].sm || 0) - (a[1].sm || 0))
    .slice(0, 7);

  const contents = [];
  topSm.forEach(([code, s], i) => {
    contents.push({
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "sm",
      paddingAll: "8px",
      backgroundColor: "#FFFBEB",
      cornerRadius: "6px",
      action: { type: "message", label: `${s.n}(${code})`, text: String(code) },
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${i + 1}. ${s.n} (${code})`, size: "xs", weight: "bold", color: "#0F172A", flex: 6 },
            { type: "text", text: `券資比 ${s.sm}%`, size: "xs", weight: "bold", color: "#B45309", align: "end", flex: 4 },
          ],
        },
        {
          type: "text",
          text: `融券 ${Number(s.sh_bal || 0).toLocaleString("en-US")} 張 ／ 融資 ${Number(s.mg_bal || 0).toLocaleString("en-US")} 張 ｜ 收 ${s.p}元`,
          size: "xxs",
          color: "#475569",
          margin: "xs",
          wrap: true,
        },
      ],
    });
  });

  const fc = (ogdl.forced_covers || []).slice(0, 4);
  if (fc.length) {
    contents.push({ type: "separator", margin: "md" });
    contents.push({ type: "text", text: "📅 近期官方停資停券／融券回補日程", size: "xs", weight: "bold", color: "#9A3412", margin: "sm" });
    fc.forEach((f) => {
      contents.push({
        type: "text",
        text: `• ${f.n}(${f.c})：${f.start} 起停券（事由：${f.reason || "官方公告"}）`,
        size: "xxs",
        color: "#334155",
        margin: "xs",
        wrap: true,
      });
    });
  }

  return {
    type: "flex",
    altText: `🔥 官方高券資比與停資停券統計 (${ogdl.trade_date})`,
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#9A3412",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🔥 官方高券資比與停券回補統計", color: "#FFEDD5", weight: "bold", size: "md" },
          { type: "text", text: `基準日：${ogdl.trade_date}（融券餘額 ≥ 300 張客觀排序）`, color: "#FED7AA", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "資料來源：證交所／櫃買中心信用交易開放資料，無買賣推介之意", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildInsiderFlex(ogdl, role) {
  const list = (ogdl.insider_transfers || []).slice(0, 8);
  const contents = [];
  if (!list.length) {
    contents.push({ type: "text", text: "近期無最新公開資訊觀測站內部人持股轉讓事前申報紀錄。", size: "xs", color: "#475569", wrap: true });
  } else {
    list.forEach((t, i) => {
      contents.push({
        type: "box",
        layout: "vertical",
        margin: i === 0 ? "none" : "sm",
        paddingAll: "8px",
        backgroundColor: "#F8FAFC",
        cornerRadius: "6px",
        action: { type: "message", label: `${t.n}(${t.c})`, text: String(t.c) },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${t.n} (${t.c})`, size: "xs", weight: "bold", color: "#0F172A", flex: 5 },
              { type: "text", text: `申報 ${Number(t.lots || 0).toLocaleString("en-US")} 張`, size: "xs", weight: "bold", color: t.is_market_sell ? "#DC2626" : "#0369A1", align: "end", flex: 5 },
            ],
          },
          {
            type: "text",
            text: `[${t.date}] ${t.role} ${t.person} ｜ 方式：${t.method}（期間 ${t.period || "--"}）`,
            size: "xxs",
            color: "#475569",
            margin: "xs",
            wrap: true,
          },
        ],
      });
    });
  }

  return {
    type: "flex",
    altText: "🏛️ 公開資訊觀測站・董監與內部人申報轉讓雷達",
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F766E",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🏛️ 董監與內部人申報轉讓公告", color: "#CCFBF1", weight: "bold", size: "md" },
          { type: "text", text: "公開資訊觀測站 (MOPS) 事前申報彙整 ｜ 點選查個股設質比", color: "#99F6E4", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "純官方公開申報資訊彙整，無任何買賣建議", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildIpoFlex(ogdl, role) {
  const ipos = (ogdl.ipo_public || []).slice(0, 8);
  const contents = [
    {
      type: "text",
      text: "證交所／櫃買公開申購公告（點選任一檔可查個股收盤統計）",
      size: "xxs",
      color: "#64748B",
      wrap: true,
    },
  ];

  if (!ipos.length) {
    contents.push({ type: "text", text: "• 近期無公開申購（新股抽籤）日程", size: "xs", color: "#475569", margin: "sm" });
  } else {
    ipos.forEach((p) => {
      const diffTxt = p.market_price && p.offer_price
        ? `承銷 ${p.offer_price} / 收盤 ${p.market_price} 元 (${fmtSigned(p.roi_pct, "%")})`
        : `承銷價 ${p.offer_price || "--"} 元`;
      const stColor = p.status === "open" ? "#DC2626" : "#2563EB";
      contents.push({
        type: "box",
        layout: "vertical",
        margin: "sm",
        paddingAll: "8px",
        backgroundColor: p.status === "open" ? "#FEF2F2" : "#EFF6FF",
        cornerRadius: "6px",
        action: { type: "message", label: `${p.name}(${p.code})`, text: String(p.code) },
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              { type: "text", text: `${p.name} (${p.code})`, size: "xs", weight: "bold", color: "#0F172A", flex: 6 },
              { type: "text", text: String(p.status_text || `抽籤 ${p.draw_date || "--"}`), size: "xxs", weight: "bold", color: stColor, align: "end", flex: 4, adjustMode: "shrink-to-fit" },
            ],
          },
          {
            type: "text",
            text: `申購 ${p.sub_period || "--"} ｜ 抽籤 ${p.draw_date || "--"} ｜ 撥券 ${p.allot_date || "--"}`,
            size: "xxs",
            color: "#334155",
            margin: "xs",
            wrap: true,
          },
          {
            type: "text",
            text: `${diffTxt}${p.profit_twd !== null && p.profit_twd !== undefined ? ` ｜ 客觀差額 ${fmtSigned(p.profit_twd, "元")}` : ""}`,
            size: "xxs",
            weight: "bold",
            color: (p.profit_twd || 0) >= 0 ? "#B91C1C" : "#15803D",
            margin: "xs",
            wrap: true,
          },
        ],
      });
    });
  }

  return {
    type: "flex",
    altText: "🎟️ 官方新股公開申購（股票抽籤）日程表",
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#1D4ED8",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🎟️ 官方新股公開申購（股票抽籤）", color: "#FFFFFF", weight: "bold", size: "md" },
          { type: "text", text: "證交所／櫃買中心公開承銷日程與客觀市價差額（免費公開）", color: "#DBEAFE", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "純官方公開承銷公告與收盤價差試算，不含任何申購建議", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildExDivFlex(ogdl, role) {
  const exs = (ogdl.ex_dividends || []).slice(0, 10);
  const contents = [
    { type: "text", text: "證交所／櫃買官方除權息預告日程（點選可查個股）", size: "xxs", color: "#64748B", wrap: true },
  ];
  if (!exs.length) {
    contents.push({ type: "text", text: "• 近期無官方除權息預告日程", size: "xs", color: "#475569", margin: "sm" });
  } else {
    exs.forEach((e) => {
      const divInfo = e.cash_div > 0 ? `現金股利 ${e.cash_div} 元` : `除${e.type || "權息"}公告`;
      contents.push({
        type: "box",
        layout: "horizontal",
        margin: "sm",
        paddingAll: "7px",
        backgroundColor: "#ECFDF5",
        cornerRadius: "6px",
        action: { type: "message", label: `${e.name}(${e.code})`, text: String(e.code) },
        contents: [
          { type: "text", text: `${e.ex_date}｜${e.name}(${e.code})`, size: "xs", weight: "bold", color: "#064E3B", flex: 6 },
          { type: "text", text: divInfo, size: "xxs", weight: "bold", color: "#047857", align: "end", flex: 4, adjustMode: "shrink-to-fit" },
        ],
      });
    });
  }

  return {
    type: "flex",
    altText: "💰 官方近期除權息預告日程表",
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#065F46",
        paddingAll: "14px",
        contents: [
          { type: "text", text: "💰 官方近期除權息預告日程", color: "#ECFDF5", weight: "bold", size: "md" },
          { type: "text", text: "證交所／櫃買中心除權除息預告表彙整", color: "#A7F3D0", size: "xxs", margin: "xs" },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          { type: "text", text: "純官方公開除權息預告統計，無任何買賣建議", size: "xxs", color: "#94A3B8", align: "center", wrap: true },
        ],
      },
    },
  };
}

function buildHelpFlex(mInfo, uid, role) {
  const meta = ROLE_META[role] || ROLE_META.free;
  const expText = role !== "free" && mInfo?.expires_at ? `（有效至 ${mInfo.expires_at}）` : "";
  const headerBg = isVipOrAbove(role) ? "#3B0764" : isBasicOrAbove(role) ? "#1E3A8A" : "#0F172A";

  const unlockedLines = [
    "• 輸入代號或名稱（如 2330、鴻海）：查官方收盤、PE/殖利率/營收YoY、公開均線與當日法人",
    "• 早報 ／ 大盤：今日國際早報快訊、盤後加權與三大法人統計",
    "• 股票抽籤：官方新股公開申購日程與客觀市價差額表",
    "• 近期焦點：台美股總經與指標龍頭法說會行事曆",
    "• 我的權限 ／ 我的ID：查看會員到期日與網頁登入識別碼",
  ];

  if (isBasicOrAbove(role)) {
    unlockedLines.push(
      "• 查個股進階解鎖：自動附上「近 20 日外資／投信累計買賣超與連買天數」＋處置/換股提醒",
      "• 處置股：官方分盤處置股「出關倒數」與最新注意股明細",
      "• 換股公告：臺灣指數公司進行中 ETF 定審換股名單",
      "• 除權息：近期官方除權息預告日程",
      "• 網頁戰情網：同步解鎖 5日(週)／20日(月) 28 大產業輪動熱力圖與重大事件衝擊簿"
    );
  }

  if (isVipOrAbove(role)) {
    unlockedLines.push(
      "• 查個股 VIP 深度全覽卡：自動展開「集保 400張/千張大戶與股東數週變化、官方券資比/借券、董監持股與設質比、月營收 MoM/累計YoY、掛牌可轉債 CB」",
      "• 大戶籌碼：集保 (TDCC) 全市場千張大戶週增幅排行",
      "• 高券資比：官方高券資比排行與停資停券回補日程",
      "• 董監持股：公開資訊觀測站內部人申報轉讓公告雷達",
      "• 網頁戰情網 VIP 全開：20日法人紅綠柱狀圖、大戶剪刀口圖、AI 公開事實摘要、CB 篩選表、15 檔自選追蹤牆"
    );
  }

  const contents = [
    {
      type: "text",
      text: "✅ 您目前「已解鎖可用」的功能與指令",
      size: "xs",
      weight: "bold",
      color: "#047857",
    },
    {
      type: "text",
      text: unlockedLines.join("\n"),
      size: "xxs",
      color: "#1E293B",
      margin: "xs",
      wrap: true,
    },
  ];

  if (!isVipOrAbove(role)) {
    contents.push({ type: "separator", margin: "md" });
    const lockTitle = role === "basic"
      ? "🔒 升級【👑 VIP 會員】可額外解鎖"
      : "🔒 升級【🔵 普通會員 ／ 👑 VIP】可額外解鎖";
    const lockLines = role === "basic"
      ? [
          "• 個股集保千張大戶週變化、官方券資比、董監持股設質與掛牌 CB",
          "• 全市場千張大戶增幅排行、高券資比排行、董監申報轉讓雷達",
          "• 網頁版 20 日法人柱狀圖、大戶剪刀口圖、AI 事實摘要與 15 檔自選牆",
        ]
      : [
          "• 🔵 普通會員：個股近 20 日法人連買統計、處置股出關倒數、官方 ETF 換股、除權息預告、網頁週/月產業熱力圖",
          "• 👑 VIP 會員：集保千張大戶週變化、高券資比與借券、董監持股設質與申報轉讓、掛牌 CB、網頁大戶剪刀口圖與 15 檔自選牆",
        ];
    contents.push({
      type: "text",
      text: lockTitle,
      size: "xs",
      weight: "bold",
      color: "#B45309",
      margin: "sm",
    });
    contents.push({
      type: "text",
      text: lockLines.join("\n"),
      size: "xxs",
      color: "#475569",
      margin: "xs",
      wrap: true,
    });
  } else {
    contents.push({ type: "separator", margin: "md" });
    contents.push({
      type: "text",
      text: "🎉 您已完整解鎖全站最高等級（LINE 機器人 ＋ 網頁版戰情網）所有公開數據工具！",
      size: "xxs",
      weight: "bold",
      color: "#6D28D9",
      margin: "sm",
      wrap: true,
    });
  }

  return {
    type: "flex",
    altText: `📖 魔球公開數據工具｜${meta.label}專屬功能清單`,
    quickReply: quickReplyItems(role),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: headerBg,
        paddingAll: "14px",
        contents: [
          { type: "text", text: "📖 您的會員專屬功能與指令導覽", color: "#FFFFFF", weight: "bold", size: "md" },
          { type: "text", text: `目前身分：${meta.label} ${expText}`.trim(), color: "#FDE68A", size: "xs", weight: "bold", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "14px", contents },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        spacing: "xs",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#2563EB",
            height: "sm",
            action: { type: "uri", label: "🌐 開啟網頁版視覺化數據戰情網", uri: PORTAL_URL },
          },
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: { type: "message", label: "🔑 查看我的權限效期與識別碼", text: "我的權限" },
          },
        ],
      },
    },
  };
}

function buildMarketFlex(idx, role) {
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
    quickReply: quickReplyItems(role),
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
            action: { type: "uri", label: "🌐 開啟視覺化數據戰情網", uri: PORTAL_URL },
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

function buildMorningFlex(idx, role) {
  const mb = idx.morning_brief || {};
  if (!mb.date && !(mb.headlines || []).length) {
    return { type: "text", text: "尚無最新早盤國際行情摘要，請稍後再試。", quickReply: quickReplyItems(role) };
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
    quickReply: quickReplyItems(role),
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

function buildCalendarFlex(idx, role) {
  const evs = idx.calendar_events || [];
  if (!evs.length) {
    return { type: "text", text: "尚無近期公開財經行事曆資料。", quickReply: quickReplyItems(role) };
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
    quickReply: quickReplyItems(role),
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

function resolveStockCode(rawQuery, ogdl, idx) {
  const cleaned = String(rawQuery || "")
    .replace(/\s*(大戶|籌碼|法人|財報|營收|券資比|借券|董監|設質|CB|可轉債)\s*$/i, "")
    .trim();
  if (!cleaned) return "";
  const upper = cleaned.toUpperCase();
  if (/^[0-9]{4,6}[A-Z]?$/.test(upper)) return upper;
  const nameMap = ogdl.name_to_code || idx.name_to_code || {};
  if (nameMap[cleaned]) return nameMap[cleaned];
  if (cleaned.length >= 2) {
    const hit = Object.keys(nameMap).find((n) => n.includes(cleaned));
    if (hit) return nameMap[hit];
  }
  return "";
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
  const bossUid = (process.env.LINE_HQ_ALLOWED_USER_ID || "").trim();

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
  const ogdl = loadPortalData();

  for (const ev of events) {
    if (ev.type !== "message" || ev.message?.type !== "text" || !ev.replyToken) {
      continue;
    }
    const uid = ev.source?.userId || "";
    const q = String(ev.message.text || "").trim();
    const qUpper = q.toUpperCase();

    await touchUser(uid, accessToken);
    const mInfo = await getMember(uid);
    let role = mInfo.role || "free";
    if (bossUid && uid === bossUid && role === "free") {
      role = "vip";
      mInfo.role = "vip";
      mInfo.expires_at = mInfo.expires_at || "總裁無限期";
    }

    let msgObj;

    if (
      ["?", "？", "HELP", "功能", "功能說明", "說明", "使用說明", "指令", "選單", "目錄"].includes(qUpper) ||
      ["?", "？", "功能", "功能說明", "說明", "使用說明", "指令", "選單", "目錄"].includes(q)
    ) {
      msgObj = buildHelpFlex(mInfo, uid, role);
    } else if (["MYID", "我的ID", "UID"].includes(qUpper)) {
      msgObj = {
        type: "text",
        text: `🔑 您的 LINE 專屬識別碼：\n${uid}\n\n（可複製貼至網頁版數據戰情網 ${PORTAL_URL} 登入；在 LINE 對話內系統已自動辨識您的身分，無須重複貼回此識別碼。）`,
        quickReply: quickReplyItems(role),
      };
    } else if (
      ["我的權限", "會員狀態", "會員權限", "權限", "會員", "VIP", "開通", "登入"].includes(qUpper) ||
      ["我的權限", "會員狀態", "會員權限", "權限", "會員", "開通", "登入"].includes(q)
    ) {
      msgObj = buildMemberStatusFlex(mInfo, uid, quickReplyItems(role));
    } else if (/^(開通\s*|ID\s*)?(U[0-9A-F]{32})$/i.test(q)) {
      const pastedUid = q.match(/(U[0-9A-F]{32})/i)[1];
      const isSame = uid && pastedUid.toLowerCase() === uid.toLowerCase();
      const noteTop = isSame
        ? "✅ LINE 已自動辨識您的帳號（在 LINE 聊天室內無須重複貼上 ID）！您目前的專屬選單已於下方自動啟用："
        : "ℹ️ 您貼上的是另一組識別碼；LINE 會自動以您目前對話的帳號辨識權限，您目前的會員狀態如下：";
      msgObj = buildMemberStatusFlex(mInfo, uid, quickReplyItems(role), { noteTop });
    } else if (/^(開通\s*|序號\s*)?(MB-[A-Z0-9]+-[A-Z0-9]+)$/.test(qUpper)) {
      const mLic = qUpper.match(/(MB-[A-Z0-9]+-[A-Z0-9]+)/);
      const rRes = await redeemLicense(uid, mLic[1], accessToken);
      if (rRes.ok && rRes.role) role = rRes.role;
      msgObj = {
        type: "text",
        text: rRes.ok
          ? `🎉 序號開通成功！\n• 目前身分：【${rRes.role_label}】\n• 有效期限：至 ${rRes.expires_at}（${rRes.days} 天）\n\n👇 下方漂浮按鈕已立即切換為您的專屬會員工具組！`
          : `⚠️ ${rRes.error}`,
        quickReply: quickReplyItems(role),
      };
    } else if (["早報", "今日早報", "美股", "開盤"].some((k) => q === k || q.startsWith(k))) {
      msgObj = buildMorningFlex(idx, role);
    } else if (["大盤", "盤勢", "市場", "行情", "盤後大盤"].includes(q)) {
      msgObj = buildMarketFlex(idx, role);
    } else if (["近期焦點", "行事曆", "大事", "焦點"].some((k) => q.includes(k))) {
      msgObj = buildCalendarFlex(idx, role);
    } else if (["處置", "處置股", "注意股", "處置注意股", "出關"].includes(q)) {
      msgObj = isBasicOrAbove(role)
        ? buildPunishFlex(ogdl, role)
        : buildLockedFeatureFlex("官方處置出關與注意股雷達", "🔵 普通會員 ／ 👑 VIP 會員", role);
    } else if (["換股", "換股公告", "官方換股", "官方換股公告", "ETF換股"].includes(qUpper) || ["換股", "換股公告", "官方換股", "官方換股公告"].includes(q)) {
      msgObj = isBasicOrAbove(role)
        ? buildRebalanceFlex(ogdl, role)
        : buildLockedFeatureFlex("官方已公告 ETF 定審換股過渡期", "🔵 普通會員 ／ 👑 VIP 會員", role);
    } else if (["大戶", "大戶籌碼", "大戶異動", "大戶籌碼異動", "集保", "千張大戶"].includes(q)) {
      msgObj = isVipOrAbove(role)
        ? buildWhaleTopFlex(ogdl, role)
        : buildLockedFeatureFlex("集保 (TDCC) 千張大戶週增幅排行", "👑 VIP 會員", role);
    } else if (["券資比", "高券資比", "高券資比排行", "軋空", "借券", "停資停券", "強制回補"].includes(q)) {
      msgObj = isVipOrAbove(role)
        ? buildShortRatioFlex(ogdl, role)
        : buildLockedFeatureFlex("官方高券資比與停資停券回補統計", "👑 VIP 會員", role);
    } else if (["董監", "董監持股", "董監持股雷達", "內部人", "申報轉讓", "設質"].includes(q)) {
      msgObj = isVipOrAbove(role)
        ? buildInsiderFlex(ogdl, role)
        : buildLockedFeatureFlex("董監與內部人持股轉讓公告雷達", "👑 VIP 會員", role);
    } else if (["抽籤", "股票抽籤", "申購", "新股抽籤", "公開申購", "新股申購"].includes(q)) {
      msgObj = buildIpoFlex(ogdl, role);
    } else if (["除權息", "除息", "除權", "除權息預告", "除權息抽籤", "除權息/抽籤"].includes(q)) {
      msgObj = isBasicOrAbove(role)
        ? buildExDivFlex(ogdl, role)
        : buildLockedFeatureFlex("官方近期除權息預告日程", "🔵 普通會員 ／ 👑 VIP 會員", role);
    } else if (["多因子", "多因子快篩", "條件篩選", "量價快篩", "量價異動", "量價異動快篩", "量價", "選股", "推薦"].includes(q)) {
      msgObj = {
        type: "text",
        text:
          `ℹ️ 本公開數據工具僅提供「主動輸入個股查詢」與「官方公開統計彙整」，不提供任何個股篩選推介或買賣建議。\n\n` +
          `📌 請直接輸入股票代號或名稱（例如：2330、鴻海、文曄），或點選下方您的會員專屬數據按鈕查詢。`,
        quickReply: quickReplyItems(role),
      };
    } else if (/^(00\d{2,4}[A-Z]?)\s*(成分股|持股|配息|除息|股利)/i.test(qUpper)) {
      msgObj = {
        type: "text",
        text:
          `📋 依政府開放資料與商用合規規範，公開版不透過第三方網站抓取 ETF 成分股明細。\n\n` +
          `📌 若需查閱最新指數定審換股公告，普通／VIP 會員可直接點選下方「🔄 官方換股公告」按鈕，或前往臺灣證券交易所公開資訊觀測站查閱。`,
        quickReply: quickReplyItems(role),
      };
    } else {
      const code = resolveStockCode(q, ogdl, idx);
      const ogStock = code ? ogdl.stocks?.[code] : null;
      const idxStock = code ? idx.stocks?.[code] : null;

      if (code && (ogStock || idxStock)) {
        const cbMatches = isVipOrAbove(role)
          ? (ogdl.cb_terms || []).filter((c) => String(c.stock_code) === code)
          : [];
        msgObj = buildStockFlex(code, ogStock, idxStock, cbMatches, ogdl.trade_date || idx.trade_date, role);
      } else if (/^[0-9]{4,6}[A-Z]?$/.test(qUpper)) {
        msgObj = {
          type: "text",
          text: `查無代號「${qUpper}」之官方上市櫃盤後開放資料，請確認代號是否正確（例如：2330、2317、3036）。`,
          quickReply: quickReplyItems(role),
        };
      } else {
        const roleLabel = (ROLE_META[role] || ROLE_META.free).label;
        const unlockLine = isVipOrAbove(role)
          ? `👑 您已啟用【${roleLabel}】完整權限：查個股自動附帶 20 日法人連買、集保大戶週變化、券資比、董監設質與掛牌 CB，並可使用下方 11 顆專屬工具按鈕！`
          : isBasicOrAbove(role)
          ? `🔵 您目前為【${roleLabel}】：已解鎖近 20 日法人連買統計、處置注意股與官方換股公告（見下方 7 顆專屬按鈕）。`
          : `⚪ 您目前為【${roleLabel}】：提供基礎盤後個股數據與大盤行事曆查詢。`;
        msgObj = {
          type: "text",
          text:
            `📊 魔球公開數據查詢工具（已收錄 ${ogdl.stock_count || idx.stock_count} 檔上市櫃個股，盤後基準日 ${ogdl.trade_date || idx.trade_date}）\n` +
            `${unlockLine}\n\n` +
            `📌 直接輸入股票代號或名稱（如：2330、鴻海、3036），或點擊下方按鈕即可調閱官方公開數據。\n` +
            `🌐 視覺化數據戰情網：${PORTAL_URL}\n\n` +
            `※ 資料來源：證交所、櫃買中心、集保結算所、公開資訊觀測站開放資料 (OGDL)，無任何買賣推介之意。`,
          quickReply: quickReplyItems(role),
        };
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
