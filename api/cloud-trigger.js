const crypto = require("crypto");
const { dispatchCloudReport } = require("../lib/github-cloud-dispatch");

function safeEqual(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const authHeader = String(req.headers["authorization"] || "").trim();
  const cronSecret = String(process.env.CRON_SECRET || "").trim();
  const bossPass = String(process.env.BOSS_WEB_PASS || "").trim();
  const bossLineUid = String(process.env.LINE_HQ_ALLOWED_USER_ID || "").trim();
  const queryKey = String((req.query && req.query.key) || req.headers["x-boss-key"] || "").trim();
  const ua = String(req.headers["user-agent"] || "");

  let authorized = false;
  // 1. Vercel 官方 Cron 驗證（若有設 CRON_SECRET 則驗 Bearer，若未設則驗 vercel-cron User-Agent）
  if (cronSecret && safeEqual(authHeader, `Bearer ${cronSecret}`)) {
    authorized = true;
  } else if (!cronSecret && ua.includes("vercel-cron")) {
    authorized = true;
  } else if (cronSecret && safeEqual(queryKey, cronSecret)) {
    authorized = true;
  } else if (bossPass && safeEqual(queryKey, bossPass)) {
    authorized = true;
  } else if (bossLineUid && safeEqual(queryKey, bossLineUid)) {
    authorized = true;
  }

  if (!authorized) {
    return res.status(401).json({ ok: false, error: "Unauthorized cloud trigger" });
  }

  const mode = String((req.query && req.query.mode) || "auto").trim();
  const force = String((req.query && req.query.force) || "false") === "true";

  // 若 Vercel 尚未設定 GH_PAT，優雅返回 200（交由 GitHub Actions 自身雙波段離峰排程執行）
  if (!(process.env.GH_PAT || process.env.GITHUB_PAT)) {
    return res.status(200).json({
      ok: true,
      dispatched: false,
      note: "GH_PAT not set on Vercel; GitHub Actions native dual-wave schedule handles execution.",
    });
  }

  try {
    const out = await dispatchCloudReport({
      mode,
      force,
      triggerSource: "vercel_cron_punctual",
    });
    return res.status(200).json(out);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
};
