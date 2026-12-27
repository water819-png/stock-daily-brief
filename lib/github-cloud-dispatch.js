const fs = require("fs");
const path = require("path");

const OWNER = "water819-png";
const REPO = "stock-hq-core";
const WORKFLOW_FILE = "cloud_reports.yml";

function loadLocalLedger() {
  try {
    const p = path.join(process.cwd(), "data", "cloud_run_ledger.json");
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf-8"));
    }
  } catch (_) {}
  return { runs: {}, history: [] };
}

async function dispatchCloudReport({ mode = "auto", force = false, triggerSource = "vercel_dispatch", ghToken = "" }) {
  const token = String(ghToken || process.env.GH_PAT || process.env.GITHUB_PAT || "").trim();
  if (!token) {
    return {
      ok: false,
      needs_token: true,
      error: "尚未設定 GH_PAT（可在 Vercel 環境變數新增 GH_PAT，或在總裁網頁直接貼上一次 GitHub Token 即可秒級遙控）",
    };
  }

  const url = `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "MagicBall-Cloud-HQ",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      ref: "main",
      inputs: {
        mode: String(mode || "auto"),
        force: force ? "true" : "false",
        trigger_source: String(triggerSource || "vercel_dispatch"),
      },
    }),
  });

  if (resp.status === 204 || resp.status === 200) {
    const modeLabel =
      mode === "morning"
        ? "台美雙早報"
        : mode === "afterhours"
        ? "台股盤後全套戰報"
        : mode === "margin"
        ? "21:30 獨立融資融券＆軋空同步"
        : mode;
    return {
      ok: true,
      dispatched: true,
      mode,
      force: Boolean(force),
      trigger_source: triggerSource,
      message:
        mode === "margin"
          ? `🚀 已成功秒級點火雲端 [${modeLabel}]！約 40 秒內將自動更新上市櫃融資融券、券資比軋空榜並同步雙網與雙 LINE（不重複寄信）。`
          : `🚀 已成功秒級點火雲端 [${modeLabel}]！約 2～4 分鐘內將自動寄信至您的信箱並更新全站。`,
    };
  }

  const errTxt = await resp.text();
  return {
    ok: false,
    status: resp.status,
    error: `GitHub API 回傳 (${resp.status}): ${errTxt.slice(0, 240)}`,
  };
}

async function getCloudReportStatus({ ghToken = "" } = {}) {
  const ledger = loadLocalLedger();
  const token = String(ghToken || process.env.GH_PAT || process.env.GITHUB_PAT || "").trim();
  let recentRuns = [];

  if (token) {
    try {
      const url = `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`;
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "MagicBall-Cloud-HQ",
        },
      });
      if (resp.ok) {
        const data = await resp.json();
        recentRuns = (data.workflow_runs || []).map((r) => ({
          id: r.id,
          status: r.status, // queued | in_progress | completed
          conclusion: r.conclusion, // success | failure | skipped
          event: r.event,
          created_at: r.created_at,
          updated_at: r.updated_at,
          html_url: r.html_url,
        }));
      }
    } catch (_) {}
  }

  return {
    ok: true,
    has_server_token: Boolean((process.env.GH_PAT || process.env.GITHUB_PAT || "").trim()),
    ledger_updated_at: ledger.updated_at || "",
    runs: ledger.runs || {},
    history: (ledger.history || []).slice(0, 8),
    gh_runs: recentRuns,
  };
}

module.exports = {
  dispatchCloudReport,
  getCloudReportStatus,
};
