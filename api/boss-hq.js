const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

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

    if (action === "stock") {
      const q = String(body.code || "").trim().toUpperCase();
      const code = idx.stocks?.[q] ? q : (idx.name_to_code?.[body.code] || "");
      if (!code || !idx.stocks?.[code]) {
        return res.status(200).json({ ok: false, error: `查無台股「${body.code || ""}」` });
      }
      return res.status(200).json({
        ok: true,
        trade_date: idx.trade_date,
        code,
        stock: idx.stocks[code],
      });
    }

    const bundle = loadBossBundle();
    const twSearch = Object.entries(idx.stocks || {}).map(([c, s]) => [c, s.n, s.ind, s.p, s.c, s.st || 0]);
    return res.status(200).json({
      ...bundle,
      tw_search: twSearch,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
