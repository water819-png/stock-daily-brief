/**
 * lib/member-auth.js
 * 零相依 Firebase Firestore 會員權限與序號引擎（支援 free / partner / basic / vip 四身分）
 *
 * 使用 Node 原生 crypto 簽發 RS256 JWT 換取 Google OAuth2 Token，直連 Firestore REST API。
 * 環境變數：
 *   - FIREBASE_PROJECT_ID
 *   - FIREBASE_CLIENT_EMAIL
 *   - FIREBASE_PRIVATE_KEY
 */

const crypto = require("crypto");

const ROLE_META = {
  free: { label: "公開免費版", badge: "⚪ 公開免費版", color: "#64748B", bg: "#334155" },
  partner: { label: "股東專屬版", badge: "🏛️ 股東專屬版", color: "#1D4ED8", bg: "#1E3A8A" },
  basic: { label: "普通會員", badge: "🔵 普通會員", color: "#0369A1", bg: "#0C4A6E" },
  vip: { label: "VIP 會員", badge: "👑 VIP 會員", color: "#B45309", bg: "#78350F" },
};

// 集中式權限開關表（後續敲定 4 組菜單後，只需在此打勾即可即時切換）
const ROLE_PERMISSIONS = {
  free: { basic_quote: true, macro_brief: true, calendar: true },
  partner: { basic_quote: true, macro_brief: true, calendar: true, value_metrics: true, official_rebalance: true },
  basic: { basic_quote: true, macro_brief: true, calendar: true, value_metrics: true, official_rebalance: true, tdcc_whale: true },
  vip: { basic_quote: true, macro_brief: true, calendar: true, value_metrics: true, official_rebalance: true, tdcc_whale: true, active_etf: true, cb_lookup: true },
};

let _cachedAccessToken = null;
let _cachedTokenExp = 0;
const _touchedUsers = new Map(); // userId -> timestamp (避免同一實例短時間重複寫入)

function isFirebaseConfigured() {
  return Boolean(
    (process.env.FIREBASE_PROJECT_ID || "").trim() &&
    (process.env.FIREBASE_CLIENT_EMAIL || "").trim() &&
    (process.env.FIREBASE_PRIVATE_KEY || "").trim()
  );
}

function getTaipeiTodayISO(addDays = 0) {
  const ms = Date.now() + 8 * 3600 * 1000 + addDays * 86400 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function getTaipeiNowStr() {
  const ms = Date.now() + 8 * 3600 * 1000;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
}

function parseRoleInput(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (["vip", "v", "尊榮"].includes(s)) return "vip";
  if (["basic", "b", "普通", "一般會員", "進階"].includes(s)) return "basic";
  if (["partner", "p", "股東", "股東專屬", "姐夫", "親友"].includes(s)) return "partner";
  if (["free", "f", "免費", "公開"].includes(s)) return "free";
  return null;
}

function b64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function getGoogleAccessToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (_cachedAccessToken && nowSec < _cachedTokenExp - 120) {
    return _cachedAccessToken;
  }
  const email = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const rawKey = (process.env.FIREBASE_PRIVATE_KEY || "").trim().replace(/\\n/g, "\n");
  if (!email || !rawKey) throw new Error("Firebase 環境變數未設定");

  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({
      iss: email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const sign = crypto.createSign("RSA-SHA256");
  sign.update(`${header}.${claim}`);
  const sig = b64url(sign.sign(rawKey));
  const jwt = `${header}.${claim}.${sig}`;

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  });
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(`OAuth2 失敗: ${data.error_description || data.error || resp.status}`);
  }
  _cachedAccessToken = data.access_token;
  _cachedTokenExp = nowSec + Number(data.expires_in || 3600);
  return _cachedAccessToken;
}

function encodeFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) {
      fields[k] = { nullValue: null };
    } else if (typeof v === "boolean") {
      fields[k] = { booleanValue: v };
    } else if (typeof v === "number" && Number.isInteger(v)) {
      fields[k] = { integerValue: String(v) };
    } else if (typeof v === "number") {
      fields[k] = { doubleValue: v };
    } else {
      fields[k] = { stringValue: String(v) };
    }
  }
  return { fields };
}

function decodeFsDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    if ("stringValue" in v) out[k] = v.stringValue;
    else if ("integerValue" in v) out[k] = Number(v.integerValue);
    else if ("doubleValue" in v) out[k] = Number(v.doubleValue);
    else if ("booleanValue" in v) out[k] = Boolean(v.booleanValue);
    else out[k] = null;
  }
  if (doc.name) {
    out._id = doc.name.split("/").pop();
  }
  return out;
}

function fsBaseUrl() {
  const pid = (process.env.FIREBASE_PROJECT_ID || "").trim();
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(pid)}/databases/(default)/documents`;
}

async function fsGet(col, docId) {
  const token = await getGoogleAccessToken();
  const url = `${fsBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Firestore GET ${resp.status}`);
  return decodeFsDoc(await resp.json());
}

async function fsPatch(col, docId, fieldsObj) {
  const token = await getGoogleAccessToken();
  const keys = Object.keys(fieldsObj);
  const mask = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const url = `${fsBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?${mask}`;
  const resp = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(encodeFsFields(fieldsObj)),
  });
  if (!resp.ok) throw new Error(`Firestore PATCH ${resp.status}: ${await resp.text()}`);
  return decodeFsDoc(await resp.json());
}

async function fsList(col, pageSize = 50) {
  const token = await getGoogleAccessToken();
  const url = `${fsBaseUrl()}/${encodeURIComponent(col)}?pageSize=${pageSize}`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (resp.status === 404) return [];
  if (!resp.ok) throw new Error(`Firestore LIST ${resp.status}`);
  const data = await resp.json();
  return (data.documents || []).map(decodeFsDoc).filter(Boolean);
}

async function fsDelete(col, docId) {
  const token = await getGoogleAccessToken();
  const url = `${fsBaseUrl()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 404) return true;
  if (!resp.ok) throw new Error(`Firestore DELETE ${resp.status}`);
  return true;
}

async function fetchLineDisplayName(userId, accessToken) {
  if (!userId || !accessToken) return "";
  try {
    const resp = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return "";
    const d = await resp.json();
    return String(d.displayName || "").trim();
  } catch (_) {
    return "";
  }
}

async function touchUser(userId, accessToken = "") {
  if (!userId || !isFirebaseConfigured()) return;
  const lastMs = _touchedUsers.get(userId) || 0;
  if (Date.now() - lastMs < 6 * 3600 * 1000) return;
  _touchedUsers.set(userId, Date.now());
  try {
    const existing = await fsGet("users", userId);
    const nowStr = getTaipeiNowStr();
    const displayName = (existing && existing.display_name) || (await fetchLineDisplayName(userId, accessToken)) || "";
    if (!existing) {
      await fsPatch("users", userId, {
        user_id: userId,
        display_name: displayName,
        role: "free",
        expires_at: "",
        note: "",
        first_seen: nowStr,
        last_seen: nowStr,
      });
    } else {
      const upd = { last_seen: nowStr };
      if (displayName && !existing.display_name) upd.display_name = displayName;
      await fsPatch("users", userId, upd);
    }
  } catch (e) {
    console.warn("touchUser skipped:", e.message);
  }
}

async function getMember(userId) {
  if (!userId || !isFirebaseConfigured()) {
    return { user_id: userId || "", role: "free", raw_role: "free", expires_at: "", expired: false, note: "", display_name: "" };
  }
  const doc = await fsGet("users", userId);
  if (!doc) {
    return { user_id: userId, role: "free", raw_role: "free", expires_at: "", expired: false, note: "", display_name: "" };
  }
  const rawRole = ROLE_META[doc.role] ? doc.role : "free";
  const exp = String(doc.expires_at || "").trim();
  const today = getTaipeiTodayISO();
  const isExpired = rawRole !== "free" && Boolean(exp) && today > exp;
  return {
    user_id: userId,
    display_name: doc.display_name || "",
    role: isExpired ? "free" : rawRole,
    raw_role: rawRole,
    expires_at: exp,
    expired: isExpired,
    note: doc.note || "",
    last_seen: doc.last_seen || "",
  };
}

async function grantRole(userId, role, days = 30, note = "", grantedBy = "ceo") {
  if (!isFirebaseConfigured()) return { ok: false, error: "Firebase 環境變數尚未設定" };
  if (!ROLE_META[role]) return { ok: false, error: `未知身分：${role}` };
  const uid = String(userId || "").trim();
  if (!uid) return { ok: false, error: "缺少 userId" };

  const existing = await fsGet("users", uid);
  const today = getTaipeiTodayISO();
  const dNum = Math.max(1, Math.min(3650, parseInt(days, 10) || 30));

  let expIso = "";
  if (role !== "free") {
    // 若原本已是同身分且尚未到期，從原到期日續加天數
    const curExp = existing && existing.role === role ? String(existing.expires_at || "") : "";
    if (curExp && curExp >= today) {
      const baseMs = Date.parse(`${curExp}T00:00:00Z`) + dNum * 86400 * 1000;
      expIso = new Date(baseMs).toISOString().slice(0, 10);
    } else {
      expIso = getTaipeiTodayISO(dNum);
    }
  }

  const nowStr = getTaipeiNowStr();
  const upd = {
    user_id: uid,
    role,
    expires_at: expIso,
    updated_at: nowStr,
    granted_by: grantedBy,
  };
  if (note) upd.note = note;
  if (!existing) {
    upd.display_name = "";
    upd.first_seen = nowStr;
    upd.last_seen = nowStr;
  }
  await fsPatch("users", uid, upd);
  return { ok: true, user_id: uid, role, role_label: ROLE_META[role].label, expires_at: expIso, note: note || existing?.note || "" };
}

async function revokeRole(userId) {
  if (!isFirebaseConfigured()) return { ok: false, error: "Firebase 環境變數尚未設定" };
  const uid = String(userId || "").trim();
  await fsPatch("users", uid, {
    user_id: uid,
    role: "free",
    expires_at: "",
    updated_at: getTaipeiNowStr(),
  });
  return { ok: true, user_id: uid };
}

async function listMembers(limit = 30) {
  if (!isFirebaseConfigured()) return { ok: false, error: "Firebase 環境變數尚未設定", members: [] };
  const docs = await fsList("users", 100);
  const today = getTaipeiTodayISO();
  const rankOrder = { vip: 1, partner: 2, basic: 3, free: 4 };
  const members = docs.map((d) => {
    const rawRole = ROLE_META[d.role] ? d.role : "free";
    const exp = String(d.expires_at || "");
    const expired = rawRole !== "free" && Boolean(exp) && today > exp;
    const effRole = expired ? "free" : rawRole;
    return {
      user_id: d.user_id || d._id || "",
      display_name: d.display_name || "",
      role: effRole,
      raw_role: rawRole,
      expires_at: exp,
      expired,
      note: d.note || "",
      last_seen: d.last_seen || "",
    };
  });
  members.sort((a, b) => (rankOrder[a.role] || 9) - (rankOrder[b.role] || 9) || String(b.last_seen).localeCompare(String(a.last_seen)));
  return { ok: true, total: members.length, members: members.slice(0, limit) };
}

async function createLicense(role, days = 30, note = "") {
  if (!isFirebaseConfigured()) return { ok: false, error: "Firebase 環境變數尚未設定" };
  if (!ROLE_META[role] || role === "free") return { ok: false, error: "序號身分須為 普通 / VIP / 股東" };
  const dNum = Math.max(1, Math.min(3650, parseInt(days, 10) || 30));
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let rnd = "";
  for (let i = 0; i < 6; i++) rnd += chars[crypto.randomInt(0, chars.length)];
  const prefix = role === "partner" ? "SH" : role.toUpperCase();
  const code = `MB-${prefix}-${rnd}`;
  await fsPatch("licenses", code, {
    code,
    role,
    days: dNum,
    note: note || "",
    used: false,
    used_by: "",
    created_at: getTaipeiNowStr(),
  });
  return { ok: true, code, role, role_label: ROLE_META[role].label, days: dNum, note };
}

async function redeemLicense(userId, rawCode, accessToken = "") {
  if (!isFirebaseConfigured()) return { ok: false, error: "會員系統維護中，請稍後再試。" };
  const code = String(rawCode || "").trim().toUpperCase();
  const lic = await fsGet("licenses", code);
  if (!lic) return { ok: false, error: `查無序號「${code}」，請確認是否輸入正確。` };
  if (lic.used) {
    return {
      ok: false,
      error: lic.used_by === userId
        ? `序號「${code}」已綁定於您的帳號，無需重複輸入。`
        : `序號「${code}」已被其他帳號使用。`,
    };
  }
  const grant = await grantRole(userId, lic.role, lic.days || 30, lic.note || `序號:${code}`, `license:${code}`);
  if (!grant.ok) return grant;
  await fsPatch("licenses", code, {
    used: true,
    used_by: userId,
    used_at: getTaipeiNowStr(),
  });
  await touchUser(userId, accessToken);
  return { ok: true, code, role: grant.role, role_label: grant.role_label, expires_at: grant.expires_at, days: lic.days || 30 };
}

/**
 * 網頁端 (portal.html) 會員序號或 LINE 識別碼驗證／開通：
 * 1. 若輸入未使用之 MB-... 序號：須勾選服務條款 (agreeTerms=true)，自動建立 web_<CODE> 會員並記錄條款同意時間戳。
 * 2. 若輸入已使用之 MB-... 序號（例如已在 LINE 開通）：自動查驗綁定帳號之有效等級與到期日，實現 LINE × Web 雙端共權！
 * 3. 若輸入 LINE userId (U開頭33碼，如總裁直接手機授權之股東/VIP)：直接查驗 users 表回傳對應權限！
 */
async function verifyWebAccess(rawToken, agreeTerms = false) {
  const token = String(rawToken || "").trim();
  if (!token) {
    return { ok: true, role: "free", role_label: ROLE_META.free.label, expires_at: "" };
  }
  if (!isFirebaseConfigured()) {
    return { ok: false, role: "free", error: "會員驗證服務尚未設定 Firebase 環境變數" };
  }

  const upper = token.toUpperCase();
  if (upper.startsWith("MB-")) {
    const lic = await fsGet("licenses", upper);
    if (!lic) {
      return { ok: false, role: "free", error: `查無序號「${upper}」，請確認是否輸入正確。` };
    }
    if (!lic.used) {
      if (!agreeTerms) {
        return { ok: false, need_terms: true, role: "free", error: "首次啟用序號前，請先勾選同意《服務條款暨純數據工具聲明》。" };
      }
      const webUid = `web_${upper}`;
      const grant = await grantRole(webUid, lic.role, lic.days || 30, lic.note || `網頁開通:${upper}`, `web_license:${upper}`);
      if (!grant.ok) return { ok: false, role: "free", error: grant.error };
      const nowStr = getTaipeiNowStr();
      await fsPatch("users", webUid, {
        agree_terms: true,
        terms_version: "v1.0_202612",
        agreed_at: nowStr,
      });
      await fsPatch("licenses", upper, {
        used: true,
        used_by: webUid,
        used_at: nowStr,
      });
      return { ok: true, role: grant.role, role_label: grant.role_label, expires_at: grant.expires_at, token: upper };
    }
    // 已開通序號：查詢綁定之會員效期（支援 LINE 開通後直接拿同組序號登入網頁！）
    const boundUid = String(lic.used_by || "").trim();
    if (!boundUid) return { ok: false, role: "free", error: "序號狀態異常，請聯繫管理員。" };
    if (agreeTerms) {
      await fsPatch("users", boundUid, {
        agree_terms: true,
        terms_version: "v1.0_202612",
        agreed_at: getTaipeiNowStr(),
      }).catch(() => {});
    }
    const mem = await getMember(boundUid);
    if (mem.role === "free") {
      return { ok: false, role: "free", error: mem.expired ? `此序號權限已於 ${mem.expires_at} 到期。` : "此序號目前無有效進階權限。" };
    }
    return { ok: true, role: mem.role, role_label: ROLE_META[mem.role]?.label || mem.role, expires_at: mem.expires_at, token: upper };
  }

  // 直接以 LINE userId (U...) 登入（適用於管理員直接手機授權之股東／VIP）
  const mem = await getMember(token);
  if (mem.role === "free") {
    return { ok: false, role: "free", error: mem.expired ? `您的會員權限已於 ${mem.expires_at} 到期。` : "查無此識別碼之有效進階權限（請確認已在官方 LINE 輸入「我的ID」取得正確識別碼）。" };
  }
  if (agreeTerms) {
    await fsPatch("users", token, {
      agree_terms: true,
      terms_version: "v1.0_202612",
      agreed_at: getTaipeiNowStr(),
    }).catch(() => {});
  }
  return { ok: true, role: mem.role, role_label: ROLE_META[mem.role]?.label || mem.role, expires_at: mem.expires_at, token };
}

function buildMemberStatusFlex(member, userId, quickReply, opts = {}) {
  const meta = ROLE_META[member.role] || ROLE_META.free;
  const statusLine = member.role !== "free"
    ? `有效期限：至 ${member.expires_at || "長期有效"}`
    : (member.expired ? `原【${ROLE_META[member.raw_role]?.label || member.raw_role}】已於 ${member.expires_at} 到期，目前為公開免費版` : "目前使用公開免費版客觀查詢功能");

  return {
    type: "flex",
    altText: `🔑 我的會員權限：${meta.label}`,
    ...(quickReply ? { quickReply } : {}),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: meta.bg,
        paddingAll: "14px",
        contents: [
          { type: "text", text: "🔑 魔球數據工具・會員權限狀態", color: "#E2E8F0", size: "xs", weight: "bold" },
          { type: "text", text: meta.badge, color: "#FFFFFF", size: "xl", weight: "bold", margin: "xs" },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "14px",
        spacing: "sm",
        contents: [
          ...(opts.noteTop ? [{ type: "text", text: opts.noteTop, size: "xs", weight: "bold", color: "#059669", wrap: true }] : []),
          { type: "text", text: statusLine, size: "sm", weight: "bold", color: "#0F172A", wrap: true },
          ...(member.note ? [{ type: "text", text: `備註：${member.note}`, size: "xs", color: "#475569", wrap: true }] : []),
          { type: "separator", margin: "md" },
          { type: "text", text: "您的 LINE 專屬識別碼（可傳給管理員開通，或用於登入網頁版數據戰情網）：", size: "xxs", color: "#64748B", margin: "sm", wrap: true },
          { type: "text", text: userId || "--", size: "xxs", color: "#334155", wrap: true },
          { type: "text", text: "💡 若已有開通序號，直接貼上序號（如 MB-VIP-XXXXXX）傳送即可自動開通。", size: "xxs", color: "#0369A1", margin: "sm", wrap: true },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        spacing: "sm",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#1E40AF",
            height: "sm",
            action: { type: "uri", label: "🌐 開啟視覺化數據戰情網", uri: "https://stock-daily-brief.vercel.app/portal" },
          },
          {
            type: "text",
            text: "隱私聲明：本服務僅以 LINE 頻道識別碼辨識權限效期，不收集其他個資；如需刪除紀錄請聯繫管理員。",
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

function buildMemberListFlex(res, quickReply) {
  if (!res || !res.ok) {
    return { type: "text", text: `⚠️ 無法讀取會員名單：${res?.error || "Firebase 未設定"}`, ...(quickReply ? { quickReply } : {}) };
  }
  const list = res.members || [];
  if (!list.length) {
    return { type: "text", text: "📋 目前 Firebase 尚無公開版互動用戶紀錄。", ...(quickReply ? { quickReply } : {}) };
  }
  const rows = list.slice(0, 15).map((m, i) => {
    const meta = ROLE_META[m.role] || ROLE_META.free;
    const title = [m.display_name, m.note].filter(Boolean).join(" · ") || `${m.user_id.slice(0, 10)}...`;
    const expStr = m.role !== "free" ? `至 ${m.expires_at || "長期"}` : (m.expired ? "已過期" : "免費");
    return {
      type: "box",
      layout: "vertical",
      margin: i === 0 ? "none" : "xs",
      paddingAll: "8px",
      backgroundColor: m.role !== "free" ? "#EFF6FF" : "#F8FAFC",
      cornerRadius: "6px",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            { type: "text", text: `${i + 1}. ${title}`, weight: "bold", size: "xs", color: "#0F172A", flex: 6, adjustMode: "shrink-to-fit" },
            { type: "text", text: `${meta.label} (${expStr})`, weight: "bold", size: "xxs", color: meta.color, align: "end", flex: 4, adjustMode: "shrink-to-fit" },
          ],
        },
        { type: "text", text: m.user_id, size: "xxs", color: "#64748B", margin: "xs", wrap: true },
      ],
    };
  });

  return {
    type: "flex",
    altText: `👥 公開版會員權限名單（共 ${res.total} 人）`,
    ...(quickReply ? { quickReply } : {}),
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#0F172A",
        paddingAll: "13px",
        contents: [
          { type: "text", text: `👥 公開版會員名單 (顯示 ${rows.length}/${res.total} 人)`, color: "#FDE68A", weight: "bold", size: "sm" },
          { type: "text", text: "指令：授權 <ID> <股東|普通|VIP> <天數> [備註] ｜ 撤銷 <ID>", color: "#CBD5E1", size: "xxs", margin: "xs", wrap: true },
        ],
      },
      body: { type: "box", layout: "vertical", paddingAll: "10px", contents: rows },
    },
  };
}

module.exports = {
  ROLE_META,
  ROLE_PERMISSIONS,
  isFirebaseConfigured,
  parseRoleInput,
  touchUser,
  getMember,
  grantRole,
  revokeRole,
  listMembers,
  createLicense,
  redeemLicense,
  verifyWebAccess,
  buildMemberStatusFlex,
  buildMemberListFlex,
  fsGet,
  fsPatch,
  fsList,
  fsDelete,
};
