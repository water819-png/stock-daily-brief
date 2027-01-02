/**
 * supply-chain-map.js — 🗺️ 魔球雙門共用「台股互動上下游產業鏈地圖 ＆ 白話角色與大戶籌碼抽屜」元件
 * -----------------------------------------------------------------------------------------------
 * 同時服務：
 *   1. /boss   (mode: 'boss')  ：全解鎖 13 條黃金供應鏈 ＋ 美股巨頭即時漲跌連動 ＋ 主動ETF鎖碼與買點位階燈號
 *   2. /portal (mode: 'portal')：100% 純 OGDL 公開產業知識與客觀統計（免費開放全圖＋3條示範鏈；普通解鎖全13鏈；VIP解鎖大戶/營收溫度與同業籌碼PK表）
 */
(function () {
  let _styleInjected = false;

  function injectMapStyles() {
    if (_styleInjected) return;
    _styleInjected = true;
    const css = `
      .scm-wrap { color:#e2e8f0; font-family:system-ui,-apple-system,"Noto Sans TC",sans-serif; }
      .scm-topbar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; background:#09101f; border:1px solid rgba(148,163,184,0.2); border-radius:12px; padding:10px 12px; margin-bottom:10px; }
      .scm-search-box { position:relative; flex:1; min-width:230px; max-width:380px; display:flex; gap:6px; }
      .scm-inp { flex:1; background:#0f172a; border:1px solid rgba(96,165,250,0.38); border-radius:8px; padding:7px 11px; color:#f8fafc; font-size:13px; outline:none; }
      .scm-inp:focus { border-color:#38bdf8; box-shadow:0 0 0 2px rgba(56,189,248,0.2); }
      .scm-dd { position:absolute; top:105%; left:0; right:0; background:#0f172a; border:1px solid #38bdf8; border-radius:10px; max-height:310px; overflow-y:auto; z-index:80; display:none; box-shadow:0 14px 32px rgba(0,0,0,0.7); }
      .scm-dd-item { padding:8px 12px; font-size:12.5px; cursor:pointer; border-bottom:1px solid rgba(148,163,184,0.12); display:flex; justify-content:space-between; align-items:center; gap:8px; }
      .scm-dd-item:hover { background:rgba(56,189,248,0.16); }
      .scm-pills { display:flex; gap:6px; overflow-x:auto; padding:4px 2px 8px; scrollbar-width:thin; }
      .scm-pill { white-space:nowrap; padding:6px 12px; border-radius:8px; font-size:12.5px; font-weight:800; cursor:pointer; background:#0d1628; border:1px solid rgba(148,163,184,0.25); color:#cbd5e1; transition:0.15s; }
      .scm-pill:hover { border-color:#60a5fa; color:#fff; }
      .scm-pill.active { background:linear-gradient(135deg,#2563eb,#0284c7); border-color:#7dd3fc; color:#fff; box-shadow:0 0 12px rgba(56,189,248,0.35); }
      .scm-body { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; align-items:start; }
      .scm-body.has-drawer { grid-template-columns:minmax(0,1fr) 390px; }
      @media (max-width: 1024px) { .scm-body.has-drawer { grid-template-columns:minmax(0,1fr); } }
      .scm-canvas { background:#070c17; border:1px solid rgba(148,163,184,0.18); border-radius:14px; padding:16px; min-height:460px; position:relative; overflow:auto; }
      .scm-bento-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(290px,1fr)); gap:12px; }
      .scm-domain-box { background:#0b1324; border:1px solid rgba(148,163,184,0.2); border-radius:12px; padding:12px; }
      .scm-domain-title { font-size:13px; font-weight:900; margin-bottom:9px; display:flex; align-items:center; gap:6px; }
      .scm-cluster-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(135px,1fr)); gap:7px; }
      .scm-cluster-tile { border-radius:8px; padding:9px 10px; cursor:pointer; border:1px solid rgba(255,255,255,0.1); transition:transform 0.14s,border-color 0.14s; }
      .scm-cluster-tile:hover { transform:translateY(-2px); border-color:#7dd3fc; }
      .scm-flow-stage { max-width:920px; margin:0 auto; }
      .scm-row-label { text-align:center; font-size:11px; font-weight:800; color:#94a3b8; letter-spacing:1px; margin-bottom:6px; }
      .scm-row-nodes { display:flex; justify-content:center; gap:14px; flex-wrap:wrap; }
      .scm-node-card { flex:1; min-width:250px; max-width:440px; border-radius:12px; padding:12px 14px; background:#0d172a; border:1.5px solid rgba(148,163,184,0.28); cursor:pointer; transition:0.16s; position:relative; }
      .scm-node-card:hover { border-color:#60a5fa; }
      .scm-node-card.selected { border:2px solid #38bdf8; background:linear-gradient(160deg,rgba(14,116,144,0.34),rgba(15,23,42,0.96)); box-shadow:0 0 22px rgba(56,189,248,0.35); }
      .scm-node-card.rel-up { border:1.5px dashed #fbbf24; }
      .scm-node-card.rel-down { border:1.5px dashed #34d399; }
      .scm-arrow-row { text-align:center; color:#38bdf8; font-size:12px; font-weight:800; margin:9px 0; opacity:0.85; user-select:none; }
      .scm-comp-wrap { display:flex; flex-wrap:wrap; gap:6px; margin-top:9px; }
      .scm-comp-chip { padding:5px 9px; border-radius:7px; font-size:12px; background:rgba(15,23,42,0.88); border:1px solid rgba(148,163,184,0.26); cursor:pointer; transition:0.14s; display:inline-flex; align-items:center; gap:5px; }
      .scm-comp-chip:hover { border-color:#fbbf24; transform:translateY(-1px); }
      .scm-comp-chip.active-stock { background:linear-gradient(135deg,#0284c7,#2563eb); border-color:#bae6fd; color:#fff; font-weight:900; box-shadow:0 0 12px rgba(56,189,248,0.55); }
      .scm-comp-chip.intl { border-style:dashed; border-color:rgba(167,139,250,0.45); color:#ddd6fe; }
      .scm-drawer { background:#0b1324; border:1px solid rgba(56,189,248,0.42); border-radius:14px; padding:16px; position:sticky; top:74px; max-height:calc(100vh - 96px); overflow-y:auto; box-shadow:0 12px 32px rgba(0,0,0,0.45); }
      .scm-tag { display:inline-block; padding:2px 8px; border-radius:5px; font-size:11px; font-weight:800; border:1px solid rgba(148,163,184,0.3); background:rgba(30,41,59,0.7); color:#cbd5e1; }
      .scm-up { color:#fb7185; font-weight:800; }
      .scm-dn { color:#34d399; font-weight:800; }
      .scm-btn { padding:6px 11px; border-radius:7px; font-size:12px; font-weight:800; cursor:pointer; border:1px solid rgba(96,165,250,0.4); background:rgba(37,99,235,0.22); color:#dbeafe; }
      .scm-btn:hover { background:rgba(37,99,235,0.38); }
      .scm-tbl { width:100%; border-collapse:collapse; font-size:11.5px; margin-top:6px; }
      .scm-tbl th { text-align:left; padding:6px 5px; color:#94a3b8; border-bottom:1px solid rgba(148,163,184,0.2); font-weight:700; }
      .scm-tbl td { padding:6px 5px; border-bottom:1px solid rgba(148,163,184,0.1); }
    `;
    const st = document.createElement("style");
    st.textContent = css;
    document.head.appendChild(st);
  }

  function esc(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function heatBg(val, heatMode) {
    const n = Number(val || 0);
    if (heatMode === "yoy") {
      if (n >= 40) return "linear-gradient(145deg,rgba(190,18,60,0.52),rgba(136,19,55,0.38))";
      if (n >= 10) return "linear-gradient(145deg,rgba(225,29,72,0.30),rgba(30,41,59,0.85))";
      if (n <= -10) return "linear-gradient(145deg,rgba(5,150,105,0.36),rgba(15,23,42,0.9))";
      return "linear-gradient(145deg,rgba(30,41,59,0.85),rgba(15,23,42,0.95))";
    }
    if (heatMode === "whale") {
      if (n >= 0.4) return "linear-gradient(145deg,rgba(190,18,60,0.52),rgba(109,40,217,0.35))";
      if (n > 0.02) return "linear-gradient(145deg,rgba(225,29,72,0.28),rgba(30,41,59,0.85))";
      if (n <= -0.3) return "linear-gradient(145deg,rgba(5,150,105,0.38),rgba(15,23,42,0.9))";
      return "linear-gradient(145deg,rgba(30,41,59,0.85),rgba(15,23,42,0.95))";
    }
    // default: chg %
    if (n >= 2.5) return "linear-gradient(145deg,rgba(190,18,60,0.55),rgba(127,29,29,0.4))";
    if (n > 0.1) return "linear-gradient(145deg,rgba(225,29,72,0.28),rgba(30,41,59,0.88))";
    if (n <= -2.0) return "linear-gradient(145deg,rgba(4,120,87,0.5),rgba(6,78,59,0.38))";
    if (n < -0.1) return "linear-gradient(145deg,rgba(16,185,129,0.25),rgba(30,41,59,0.88))";
    return "linear-gradient(145deg,rgba(30,41,59,0.85),rgba(15,23,42,0.95))";
  }

  function fmtSigned(v, suffix) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return "--";
    const n = Number(v);
    return (n > 0 ? "+" : "") + n + (suffix || "");
  }

  window.initSupplyChainMap = function (containerId, mapData, opts) {
    injectMapStyles();
    const root = document.getElementById(containerId);
    if (!root || !mapData || !mapData.chains) return;

    const options = opts || {};
    const isBoss = options.mode === "boss";
    const perms = options.perms || {
      full_chains: isBoss,
      chip_heat: isBoss,
      peer_pk: isBoss,
    };

    // 建立快速查詢索引（合併 13 條黃金供應鏈內所有個股 + 宿主頁面 2,168 檔全市場清單）
    const chainMap = {};
    const nodeLookup = {};
    const companyInNodeLookup = {};
    (mapData.chains || []).forEach((ch) => {
      chainMap[ch.id] = ch;
      (ch.nodes || []).forEach((nd) => {
        nodeLookup[ch.id + "::" + nd.id] = { chain: ch, node: nd };
        (nd.companies || []).forEach((c) => {
          const key = String(c.code).toUpperCase();
          if (!companyInNodeLookup[key]) companyInNodeLookup[key] = [];
          companyInNodeLookup[key].push({ chain: ch, node: nd, comp: c });
        });
      });
    });

    // 全市場補充搜尋清單 [[code, name, ind, price, chg], ...]
    const fullMarketList = options.fullSearchList || [];
    const fullMarketByCode = {};
    fullMarketList.forEach((arr) => {
      if (arr && arr[0]) fullMarketByCode[String(arr[0]).toUpperCase()] = arr;
    });

    const state = {
      activeChainId: "overview", // 'overview' | chain.id | 'official_ind'
      selectedNodeId: "",
      selectedStockCode: "",
      selectedOfficialInd: "",
      heatMode: "chg", // 'chg' | 'yoy' | 'whale'
      zoom: 1.0,
      drawerOpen: false,
    };

    function isChainUnlocked(ch) {
      if (!ch) return false;
      if (isBoss || perms.full_chains || ch.free_preview) return true;
      return false;
    }

    function renderShell() {
      const chains = mapData.chains || [];
      root.innerHTML = `
        <div class="scm-wrap">
          <div class="scm-topbar">
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:15px;font-weight:900;color:#fde68a;">🗺️ 台股上下游產業鏈地圖</span>
              <span style="font-size:11px;color:#94a3b8;">基準 ${esc(mapData.trade_date || "--")}</span>
            </div>
            <div class="scm-search-box">
              <input id="${containerId}_inp" class="scm-inp" type="text" placeholder="輸入代號或名稱，例如 3081、2383、台積電、奇鋐..." autocomplete="off" />
              <button id="${containerId}_findBtn" class="scm-btn">找</button>
              <div id="${containerId}_dd" class="scm-dd"></div>
            </div>
            <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-left:auto;">
              <span style="font-size:11px;color:#94a3b8;">方塊溫度：</span>
              <button class="scm-btn" data-heat="chg" style="padding:4px 9px;font-size:11.5px;">今日漲跌</button>
              <button class="scm-btn" data-heat="yoy" style="padding:4px 9px;font-size:11.5px;">${perms.chip_heat ? "月營收YoY" : "🔒營收YoY"}</button>
              <button class="scm-btn" data-heat="whale" style="padding:4px 9px;font-size:11.5px;">${perms.chip_heat ? "🐋大戶週變" : "🔒大戶週變"}</button>
              <button class="scm-btn" id="${containerId}_zmOut" title="縮小" style="padding:4px 8px;">−</button>
              <button class="scm-btn" id="${containerId}_zmReset" title="重置縮放" style="padding:4px 8px;font-size:11px;">100%</button>
              <button class="scm-btn" id="${containerId}_zmIn" title="放大" style="padding:4px 8px;">+</button>
            </div>
          </div>

          <div class="scm-pills" id="${containerId}_pills">
            <button class="scm-pill active" data-chain="overview">🗺️ 全圖總覽</button>
            ${chains
              .map((ch) => {
                const unlocked = isChainUnlocked(ch);
                const cCls = ch.avg_chg > 0 ? "scm-up" : ch.avg_chg < 0 ? "scm-dn" : "";
                return `<button class="scm-pill" data-chain="${esc(ch.id)}">${unlocked ? "" : "🔒 "}${esc(ch.name)} <span class="${cCls}" style="font-size:11px;margin-left:2px;">${fmtSigned(ch.avg_chg, "%")}</span></button>`;
              })
              .join("")}
          </div>

          <div class="scm-body" id="${containerId}_body">
            <div class="scm-canvas" id="${containerId}_canvas"></div>
            <aside class="scm-drawer" id="${containerId}_drawer" style="display:none;"></aside>
          </div>
          ${
            !isBoss
              ? `<div style="margin-top:10px;padding:9px 12px;border-radius:9px;background:rgba(15,23,42,0.75);border:1px solid rgba(148,163,184,0.18);font-size:11.5px;color:#94a3b8;line-height:1.55;">
                  ⚠️ <strong>公開資料彙整聲明</strong>：本產業鏈分類與公司業務簡介係依公開資訊觀測站（MOPS）、公司年報及公開法說會資料整理，僅供產業上下游結構查詢參考，不代表特定客戶訂單保證；所有價格、月營收與集保數值均源自 TWSE / TPEx / TDCC 政府開放資料（OGDL），不構成任何有價證券之買賣建議或投資價值評估。
                </div>`
              : ""
          }
        </div>
      `;

      bindShellEvents();
      refreshView();
    }

    function bindShellEvents() {
      // Chain pills
      root.querySelectorAll("[data-chain]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cid = btn.getAttribute("data-chain");
          state.activeChainId = cid;
          state.selectedStockCode = "";
          state.selectedOfficialInd = "";
          if (cid === "overview") {
            state.selectedNodeId = "";
            state.drawerOpen = false;
          } else {
            const ch = chainMap[cid];
            state.selectedNodeId = ch && ch.nodes && ch.nodes[0] ? ch.nodes[0].id : "";
            state.drawerOpen = Boolean(ch && isChainUnlocked(ch));
          }
          refreshView();
        });
      });

      // Heat mode buttons
      root.querySelectorAll("[data-heat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const hm = btn.getAttribute("data-heat");
          if ((hm === "yoy" || hm === "whale") && !perms.chip_heat) {
            if (options.onUnlockClick) options.onUnlockClick();
            return;
          }
          state.heatMode = hm;
          refreshView();
        });
      });

      // Zoom
      document.getElementById(`${containerId}_zmOut`).onclick = () => {
        state.zoom = Math.max(0.75, Math.round((state.zoom - 0.1) * 100) / 100);
        refreshView();
      };
      document.getElementById(`${containerId}_zmIn`).onclick = () => {
        state.zoom = Math.min(1.3, Math.round((state.zoom + 0.1) * 100) / 100);
        refreshView();
      };
      document.getElementById(`${containerId}_zmReset`).onclick = () => {
        state.zoom = 1.0;
        refreshView();
      };

      // Search input & autocomplete
      const inp = document.getElementById(`${containerId}_inp`);
      const dd = document.getElementById(`${containerId}_dd`);
      const findBtn = document.getElementById(`${containerId}_findBtn`);

      function getSearchHits(raw) {
        const q = String(raw || "").trim().toUpperCase();
        if (!q) return [];
        const hits = [];
        const seen = new Set();

        // 1. 優先搜尋 13 條黃金供應鏈內有精準上下游定位的公司
        Object.entries(companyInNodeLookup).forEach(([code, arr]) => {
          const first = arr[0];
          const nm = String(first.comp.name || "").toUpperCase();
          if (code.includes(q) || nm.includes(q)) {
            seen.add(code);
            hits.push({
              code,
              name: first.comp.name,
              inChain: true,
              chainId: first.chain.id,
              nodeId: first.node.id,
              badge: `🔗 ${first.chain.name} ➔ ${first.node.name}`,
              chg: first.comp.chg,
            });
          }
        });

        // 2. 補充全市場 2,168 檔官方產業搜尋
        for (const item of fullMarketList) {
          if (hits.length >= 14) break;
          const c = String(item[0] || "").toUpperCase();
          const nm = String(item[1] || "");
          if (seen.has(c)) continue;
          if (c.includes(q) || nm.toUpperCase().includes(q)) {
            seen.add(c);
            hits.push({
              code: c,
              name: nm,
              inChain: false,
              ind: item[2] || "上市櫃個股",
              badge: `🏭 官方分類：${item[2] || "台股"}`,
              chg: item[4],
            });
          }
        }
        return hits.slice(0, 14);
      }

      function selectSearchHit(h) {
        dd.style.display = "none";
        inp.value = `${h.name} (${h.code})`;
        if (h.inChain) {
          state.activeChainId = h.chainId;
          state.selectedNodeId = h.nodeId;
          state.selectedStockCode = h.code;
          state.drawerOpen = true;
        } else {
          state.activeChainId = "official_ind";
          state.selectedOfficialInd = h.ind;
          state.selectedStockCode = h.code;
          state.drawerOpen = true;
        }
        refreshView();
      }

      inp.addEventListener("input", () => {
        const hits = getSearchHits(inp.value);
        if (!hits.length) {
          dd.style.display = "none";
          return;
        }
        dd.innerHTML = hits
          .map(
            (h, idx) => `
          <div class="scm-dd-item" data-hidx="${idx}">
            <div>
              <strong>${esc(h.name)}</strong> <span style="color:#94a3b8;">${esc(h.code)}</span>
              <div style="font-size:11px;color:#7dd3fc;margin-top:1px;">${esc(h.badge)}</div>
            </div>
            ${h.chg !== undefined && h.chg !== null ? `<span class="${h.chg >= 0 ? "scm-up" : "scm-dn"}">${fmtSigned(h.chg, "%")}</span>` : ""}
          </div>`
          )
          .join("");
        dd.style.display = "block";
        dd.querySelectorAll("[data-hidx]").forEach((el) => {
          el.onclick = () => selectSearchHit(hits[Number(el.getAttribute("data-hidx"))]);
        });
      });

      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          const hits = getSearchHits(inp.value);
          if (hits.length) selectSearchHit(hits[0]);
        }
      });

      findBtn.onclick = () => {
        const hits = getSearchHits(inp.value);
        if (hits.length) selectSearchHit(hits[0]);
      };

      document.addEventListener("click", (e) => {
        if (!e.target.closest(".scm-search-box")) dd.style.display = "none";
      });
    }

    function refreshView() {
      // 更新頂部按鈕狀態
      root.querySelectorAll("[data-chain]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-chain") === state.activeChainId);
      });
      root.querySelectorAll("[data-heat]").forEach((b) => {
        const active = b.getAttribute("data-heat") === state.heatMode;
        b.style.borderColor = active ? "#fbbf24" : "rgba(96,165,250,0.4)";
        b.style.background = active ? "rgba(245,158,11,0.25)" : "rgba(37,99,235,0.18)";
        b.style.color = active ? "#fef3c7" : "#dbeafe";
      });
      document.getElementById(`${containerId}_zmReset`).textContent = Math.round(state.zoom * 100) + "%";

      const bodyEl = document.getElementById(`${containerId}_body`);
      const canvasEl = document.getElementById(`${containerId}_canvas`);
      const drawerEl = document.getElementById(`${containerId}_drawer`);

      const showDrawer = state.drawerOpen && state.activeChainId !== "overview";
      bodyEl.classList.toggle("has-drawer", showDrawer);
      drawerEl.style.display = showDrawer ? "block" : "none";

      if (state.activeChainId === "overview") {
        renderOverviewCanvas(canvasEl);
      } else if (state.activeChainId === "official_ind") {
        renderOfficialIndustryCanvas(canvasEl, drawerEl);
      } else {
        const ch = chainMap[state.activeChainId];
        renderChainFlowCanvas(canvasEl, ch);
        if (showDrawer) renderRightDrawer(drawerEl, ch);
      }
    }

    function metricValAndLabel(obj) {
      if (state.heatMode === "yoy") {
        const v = obj.avg_yoy !== undefined ? obj.avg_yoy : obj.yoy;
        return { val: v, txt: v !== null && v !== undefined ? `YoY ${fmtSigned(v, "%")}` : "YoY --" };
      }
      if (state.heatMode === "whale") {
        const v = obj.avg_whale !== undefined ? obj.avg_whale : obj.w_d10;
        return { val: v, txt: v !== null && v !== undefined ? `大戶 ${fmtSigned(v, "%")}` : "大戶 --" };
      }
      const v = obj.avg_chg !== undefined ? obj.avg_chg : obj.chg;
      return { val: v, txt: v !== null && v !== undefined ? fmtSigned(v, "%") : "--" };
    }

    function renderOverviewCanvas(canvasEl) {
      const blocks = mapData.overview_blocks || [];
      const offSecs = mapData.official_sectors || [];

      const bentoHtml = blocks
        .map(
          (b) => `
        <div class="scm-domain-box" style="border-top:3px solid ${esc(b.color || "#3b82f6")};">
          <div class="scm-domain-title" style="color:${esc(b.color || "#93c5fd")};">
            <span>◆ ${esc(b.domain)}</span>
          </div>
          <div class="scm-cluster-grid">
            ${(b.clusters || [])
              .map((cl) => {
                const m = metricValAndLabel(cl);
                const ch = chainMap[cl.chain_id];
                const unlocked = isChainUnlocked(ch);
                return `
                  <div class="scm-cluster-tile" data-jump-chain="${esc(cl.chain_id)}" data-jump-node="${esc(cl.node_id || "")}" style="background:${heatBg(m.val, state.heatMode)};">
                    <div style="font-size:12.5px;font-weight:900;color:#f8fafc;line-height:1.35;">${unlocked ? "" : "🔒 "}${esc(cl.label)}</div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11.5px;">
                      <span style="color:#cbd5e1;">${cl.count} 檔</span>
                      <span class="${(m.val || 0) >= 0 ? "scm-up" : "scm-dn"}">${esc(m.txt)}</span>
                    </div>
                    <div style="font-size:10.5px;color:#94a3b8;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc((cl.leaders || []).join("・"))}</div>
                  </div>`;
              })
              .join("")}
          </div>
        </div>`
        )
        .join("");

      const secHtml = offSecs
        .map(
          (s) => `
        <div class="scm-cluster-tile" data-off-sec="${esc(s.sector)}" style="background:${heatBg(s.avg_ret, "chg")};padding:8px 10px;">
          <div style="font-size:12px;font-weight:800;color:#e2e8f0;">${esc(s.sector)}</div>
          <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:4px;">
            <span style="color:#94a3b8;">${s.count} 檔</span>
            <span class="${(s.avg_ret || 0) >= 0 ? "scm-up" : "scm-dn"}">${fmtSigned(s.avg_ret, "%")}</span>
          </div>
        </div>`
        )
        .join("");

      canvasEl.innerHTML = `
        <div style="transform:scale(${state.zoom});transform-origin:top left;width:${(100 / state.zoom).toFixed(2)}%;">
          <div style="font-size:12px;color:#93c5fd;margin-bottom:10px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
            <span>💡 點擊任一核心次族群方塊，即可展開「上游 ➔ 中游 ➔ 下游」供應鏈傳導流向圖與公司白話角色抽屜！</span>
            <span style="color:#94a3b8;">核心供應鏈收錄 ${mapData.chain_count} 條 ｜ 全市場覆蓋 28 大類股</span>
          </div>
          <div class="scm-bento-grid">${bentoHtml}</div>
          <div style="margin-top:16px;border-top:1px solid rgba(148,163,184,0.18);padding-top:12px;">
            <div style="font-size:12px;font-weight:800;color:#94a3b8;margin-bottom:8px;">🏛️ 全市場 28 大官方產業分類底圖（點擊可檢視該類股同業清單）</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:6px;">${secHtml}</div>
          </div>
        </div>
      `;

      canvasEl.querySelectorAll("[data-jump-chain]").forEach((el) => {
        el.onclick = () => {
          const cid = el.getAttribute("data-jump-chain");
          const nid = el.getAttribute("data-jump-node");
          const ch = chainMap[cid];
          state.activeChainId = cid;
          state.selectedNodeId = nid || (ch && ch.nodes[0] ? ch.nodes[0].id : "");
          state.selectedStockCode = "";
          state.drawerOpen = Boolean(ch && isChainUnlocked(ch));
          refreshView();
        };
      });

      canvasEl.querySelectorAll("[data-off-sec]").forEach((el) => {
        el.onclick = () => {
          state.activeChainId = "official_ind";
          state.selectedOfficialInd = el.getAttribute("data-off-sec");
          state.selectedStockCode = "";
          state.drawerOpen = true;
          refreshView();
        };
      });
    }

    function renderChainFlowCanvas(canvasEl, ch) {
      if (!ch) return;
      if (!isChainUnlocked(ch)) {
        canvasEl.innerHTML = `
          <div style="padding:46px 20px;text-align:center;max-width:520px;margin:30px auto;background:rgba(15,23,42,0.85);border:1px solid rgba(96,165,250,0.4);border-radius:14px;">
            <div style="font-size:12px;font-weight:900;color:#93c5fd;margin-bottom:6px;">🔵 普通會員 ／ 👑 VIP 會員解鎖供應鏈</div>
            <div style="font-size:18px;font-weight:900;color:#fde68a;margin-bottom:8px;">🔒 ${esc(ch.full_title)}</div>
            <div style="font-size:13px;color:#cbd5e1;line-height:1.65;margin-bottom:16px;">${esc(ch.summary)}<br><span style="color:#94a3b8;font-size:12px;">（免費版已開放「AI 伺服器鏈」、「矽光子鏈」、「先進封裝鏈」3 條完整上下游地圖供查詢！）</span></div>
            <button class="scm-btn" id="${containerId}_unlockBtn" style="background:linear-gradient(135deg,#f59e0b,#d97706);border:none;color:#0f172a;padding:9px 18px;font-size:13px;">🔑 輸入會員序號 / LINE ID 解鎖全部 13 條上下游產業鏈地圖</button>
          </div>`;
        const ub = document.getElementById(`${containerId}_unlockBtn`);
        if (ub && options.onUnlockClick) ub.onclick = options.onUnlockClick;
        return;
      }

      // 計算與目前選中節點直接相連的上游 / 下游節點 ID
      const selNid = state.selectedNodeId || (ch.nodes[0] && ch.nodes[0].id) || "";
      const directUp = new Set();
      const directDown = new Set();
      (ch.edges || []).forEach(([u, v]) => {
        if (v === selNid) directUp.add(u);
        if (u === selNid) directDown.add(v);
      });

      // 依 row 分層排列：上游 (row 0) ➔ 中游 (row 1..2) ➔ 下游 (row 3+)
      const rowsMap = {};
      (ch.nodes || []).forEach((nd) => {
        const r = nd.row || 0;
        if (!rowsMap[r]) rowsMap[r] = [];
        rowsMap[r].push(nd);
      });
      const sortedRows = Object.keys(rowsMap)
        .map(Number)
        .sort((a, b) => a - b);

      const flowHtml = sortedRows
        .map((rKey, rIdx) => {
          const rowNodes = rowsMap[rKey];
          const tierNames = [...new Set(rowNodes.map((n) => n.tier))].join(" ／ ");
          const nodesHtml = rowNodes
            .map((nd) => {
              const isSel = nd.id === selNid;
              const isUp = directUp.has(nd.id);
              const isDown = directDown.has(nd.id);
              const m = metricValAndLabel(nd);
              const relBadge = isSel
                ? `<span class="scm-tag" style="background:#0284c7;border-color:#7dd3fc;color:#fff;">🎯 目前檢視位置</span>`
                : isUp
                ? `<span class="scm-tag" style="background:rgba(245,158,11,0.22);border-color:#fbbf24;color:#fef3c7;">⬆️ 直接上游位置</span>`
                : isDown
                ? `<span class="scm-tag" style="background:rgba(16,185,129,0.22);border-color:#34d399;color:#a7f3d0;">⬇️ 直接下游位置</span>`
                : `<span class="scm-tag">${esc(nd.tier)}</span>`;

              const chipsHtml = (nd.companies || [])
                .map((c) => {
                  const isActStock = state.selectedStockCode && String(c.code).toUpperCase() === state.selectedStockCode;
                  const cMetric =
                    c.is_tw || (isBoss && c.p)
                      ? state.heatMode === "yoy" && c.yoy !== null && c.yoy !== undefined
                        ? `YoY ${fmtSigned(c.yoy, "%")}`
                        : state.heatMode === "whale" && c.w_d10 !== null && c.w_d10 !== undefined
                        ? `大戶${fmtSigned(c.w_d10, "%")}`
                        : c.chg !== undefined && c.chg !== null
                        ? fmtSigned(c.chg, "%")
                        : ""
                      : "非台股";
                  const valNum =
                    state.heatMode === "yoy" ? c.yoy : state.heatMode === "whale" ? c.w_d10 : c.chg;
                  const cColor = !c.is_tw && !(isBoss && c.p)
                    ? "color:#c4b5fd;"
                    : (valNum || 0) > 0
                    ? "color:#fda4af;"
                    : (valNum || 0) < 0
                    ? "color:#6ee7b7;"
                    : "color:#cbd5e1;";
                  return `<span class="scm-comp-chip ${isActStock ? "active-stock" : ""} ${c.is_tw ? "" : "intl"}" data-pick-node="${esc(nd.id)}" data-pick-code="${esc(c.code)}">
                    <span>${esc(c.name)}</span>
                    ${c.is_tw ? `<span style="opacity:0.72;font-size:11px;">${esc(c.code)}</span>` : ""}
                    <span style="font-size:11px;font-weight:800;${isActStock ? "color:#fef08a;" : cColor}">${esc(cMetric)}</span>
                  </span>`;
                })
                .join("");

              return `
                <div class="scm-node-card ${isSel ? "selected" : ""} ${isUp ? "rel-up" : ""} ${isDown ? "rel-down" : ""}" data-node-id="${esc(nd.id)}" style="${isSel ? "" : "background:" + heatBg(m.val, state.heatMode)}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                    ${relBadge}
                    <span style="font-size:11.5px;color:#cbd5e1;">台股 ${nd.tw_count} 家${nd.total_count > nd.tw_count ? ` (含海外 ${nd.total_count - nd.tw_count} 家)` : ""} ｜ <strong class="${(m.val || 0) >= 0 ? "scm-up" : "scm-dn"}">${esc(m.txt)}</strong></span>
                  </div>
                  <div style="font-size:15px;font-weight:900;color:#fff;margin-top:6px;">${esc(nd.name)}</div>
                  <div style="font-size:11.5px;color:#cbd5e1;margin-top:3px;line-height:1.45;">${esc(nd.desc)}</div>
                  <div class="scm-comp-wrap">${chipsHtml}</div>
                </div>`;
            })
            .join("");

          return `
            ${rIdx > 0 ? `<div class="scm-arrow-row">▼ 上游材料／晶片供應傳導至下游 ▼</div>` : ""}
            <div class="scm-row-label">【 ${esc(tierNames)} 】</div>
            <div class="scm-row-nodes">${nodesHtml}</div>
          `;
        })
        .join("");

      canvasEl.innerHTML = `
        <div class="scm-flow-stage" style="transform:scale(${state.zoom});transform-origin:top center;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid rgba(148,163,184,0.18);">
            <div>
              <div style="font-size:16px;font-weight:900;color:#fde68a;">🔗 ${esc(ch.full_title)}</div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:3px;line-height:1.5;">${esc(ch.summary)}</div>
            </div>
            <button class="scm-btn" id="${containerId}_backAll">← 返回全圖總覽</button>
          </div>
          ${flowHtml}
        </div>
      `;

      document.getElementById(`${containerId}_backAll`).onclick = () => {
        state.activeChainId = "overview";
        state.drawerOpen = false;
        refreshView();
      };

      canvasEl.querySelectorAll("[data-node-id]").forEach((card) => {
        card.addEventListener("click", (e) => {
          if (e.target.closest("[data-pick-code]")) return;
          state.selectedNodeId = card.getAttribute("data-node-id");
          state.selectedStockCode = "";
          state.drawerOpen = true;
          refreshView();
        });
      });

      canvasEl.querySelectorAll("[data-pick-code]").forEach((chip) => {
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          state.selectedNodeId = chip.getAttribute("data-pick-node");
          state.selectedStockCode = String(chip.getAttribute("data-pick-code") || "").toUpperCase();
          state.drawerOpen = true;
          refreshView();
        });
      });
    }

    function renderRightDrawer(drawerEl, ch) {
      if (!ch) return;
      const nd = (ch.nodes || []).find((n) => n.id === state.selectedNodeId) || ch.nodes[0];
      if (!nd) return;

      const selComp = state.selectedStockCode
        ? (nd.companies || []).find((c) => String(c.code).toUpperCase() === state.selectedStockCode)
        : null;

      // 找出此節點的上下游節點按鈕（重現影片點擊上下游位置瞬間跳轉！）
      const upNodes = (ch.edges || [])
        .filter(([, v]) => v === nd.id)
        .map(([u]) => (ch.nodes || []).find((n) => n.id === u))
        .filter(Boolean);
      const downNodes = (ch.edges || [])
        .filter(([u]) => u === nd.id)
        .map(([, v]) => (ch.nodes || []).find((n) => n.id === v))
        .filter(Boolean);

      const navLinksHtml = `
        <div style="display:grid;gap:6px;margin-top:10px;">
          ${upNodes
            .map(
              (un) =>
                `<button class="scm-btn" data-goto-node="${esc(un.id)}" style="text-align:left;background:rgba(245,158,11,0.14);border-color:rgba(251,191,36,0.45);color:#fef3c7;">⬆️ 上游位置：${esc(un.name)} (${un.total_count}家)</button>`
            )
            .join("")}
          ${downNodes
            .map(
              (dn) =>
                `<button class="scm-btn" data-goto-node="${esc(dn.id)}" style="text-align:left;background:rgba(16,185,129,0.14);border-color:rgba(52,211,153,0.45);color:#a7f3d0;">⬇️ 下游位置：${esc(dn.name)} (${dn.total_count}家)</button>`
            )
            .join("")}
        </div>`;

      // 同環節台股公司公開數據併排對照表（VIP 與 Boss 解鎖）
      const twPeers = (nd.companies || []).filter((c) => c.is_tw);
      let peerTableHtml = "";
      if (twPeers.length) {
        if (!perms.peer_pk) {
          peerTableHtml = `
            <div style="margin-top:12px;padding:12px;border-radius:10px;background:rgba(30,41,59,0.7);border:1px solid rgba(251,191,36,0.4);text-align:center;">
              <div style="font-size:12.5px;font-weight:900;color:#fde68a;margin-bottom:4px;">👑 VIP 專屬：同環節 ${twPeers.length} 家台股公司公開數據併排對照表</div>
              <div style="font-size:11.5px;color:#cbd5e1;line-height:1.5;margin-bottom:8px;">自動彙整同一供應鏈環節台股公司之「集保千張大戶週變化、月營收年增率、本益比與三大法人買賣超」，節省逐檔翻找公開報表的時間。</div>
              <button class="scm-btn" id="${containerId}_vipPkBtn" style="background:#f59e0b;color:#0f172a;border:none;">🔑 解鎖 VIP 同環節公開數據對照表</button>
            </div>`;
        } else {
          peerTableHtml = `
            <div style="margin-top:12px;">
              <div style="font-size:12px;font-weight:900;color:#fde68a;">${isBoss ? "⚖️ 在這個位置的台股同業籌碼 ＆ 營收對照" : "📊 同環節台股公司公開數據併排對照"} (${twPeers.length}家)</div>
              <table class="scm-tbl">
                <thead><tr><th>公司</th><th>收盤(漲跌)</th><th>營收YoY</th><th>千張大戶</th>${isBoss ? "<th>位階/ETF</th>" : "<th>PE</th>"}</tr></thead>
                <tbody>
                  ${twPeers
                    .map(
                      (p) => `
                    <tr style="cursor:pointer;${selComp && selComp.code === p.code ? "background:rgba(56,189,248,0.18);" : ""}" data-drawer-stock="${esc(p.code)}">
                      <td><strong>${esc(p.name)}</strong><div style="font-size:10px;color:#94a3b8;">${esc(p.code)}</div></td>
                      <td>${p.p || "--"}<div class="${(p.chg || 0) >= 0 ? "scm-up" : "scm-dn"}" style="font-size:10.5px;">${fmtSigned(p.chg, "%")}</div></td>
                      <td class="${(p.yoy || 0) >= 0 ? "scm-up" : "scm-dn"}">${p.yoy !== null ? fmtSigned(p.yoy, "%") : "--"}</td>
                      <td class="${(p.w_d10 || 0) >= 0 ? "scm-up" : "scm-dn"}">${p.w_d10 !== null ? fmtSigned(p.w_d10, "%") : "--"}</td>
                      ${
                        isBoss
                          ? `<td style="font-size:10.5px;">${p.aetf ? `🎯ETF×${p.aetf}<br>` : ""}${esc((p.bs || "").slice(0, 7) || (p.pe ? p.pe + "x" : "--"))}</td>`
                          : `<td>${p.pe ? p.pe + "x" : "--"}</td>`
                      }
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`;
        }
      }

      if (selComp) {
        // 單一公司白話角色抽屜（對應影片 00:02 聯亞抽屜！）
        const otherLocs = (mapData.stock_locations || {})[selComp.code] || [];
        const crossChainHtml =
          otherLocs.length > 1
            ? `<div style="margin-top:10px;padding:9px;background:#070d1a;border-radius:8px;border:1px solid rgba(148,163,184,0.18);">
                <div style="font-size:11px;color:#93c5fd;font-weight:800;margin-bottom:5px;">🔀 此公司同時橫跨 ${otherLocs.length} 條黃金供應鏈：</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  ${otherLocs
                    .map(
                      (l) =>
                        `<button class="scm-btn" data-cross-chain="${esc(l.chain_id)}" data-cross-node="${esc(l.node_id)}" style="padding:3px 8px;font-size:11px;${l.chain_id === ch.id && l.node_id === nd.id ? "border-color:#fbbf24;color:#fde68a;" : ""}">${esc(l.chain_name)} ➔ ${esc(l.node_name)}</button>`
                    )
                    .join("")}
                </div>
              </div>`
            : "";

        drawerEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <div style="font-size:18px;font-weight:900;color:#fff;">${esc(selComp.name)} <span style="color:#7dd3fc;font-size:14px;">${selComp.is_tw ? esc(selComp.code) : ""}</span></div>
              <div style="font-size:11.5px;color:#94a3b8;margin-top:2px;">${esc(selComp.market)} ・ ${esc(ch.name)} ➔ ${esc(nd.name)}</div>
            </div>
            <div style="display:flex;gap:5px;">
              <button class="scm-btn" id="${containerId}_backNode" style="padding:4px 8px;font-size:11px;">同位置公司</button>
              <button class="scm-btn" id="${containerId}_closeDrw" style="padding:4px 8px;">✕</button>
            </div>
          </div>

          <div style="margin-top:12px;padding:11px 12px;border-radius:10px;background:rgba(14,116,144,0.18);border:1px solid rgba(56,189,248,0.35);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <span style="font-size:11px;font-weight:900;color:#7dd3fc;">🛠️ 做什麼（供應鏈白話角色）</span>
              <span class="scm-tag" style="border-color:#fbbf24;color:#fef3c7;">${esc(selComp.stage)}</span>
            </div>
            <div style="font-size:13.5px;font-weight:800;color:#f8fafc;line-height:1.55;">${esc(selComp.role)}</div>
            <div style="font-size:11.5px;color:#cbd5e1;margin-top:6px;line-height:1.45;">📍 所在環節（${esc(nd.tier)}・${esc(nd.name)}）：${esc(nd.desc)}</div>
          </div>

          ${
            selComp.is_tw
              ? `<div style="margin-top:10px;display:grid;grid-template-columns:repeat(2,1fr);gap:7px;font-size:12px;">
                  <div style="background:#070d1a;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.15);">
                    <div style="font-size:10.5px;color:#94a3b8;">官方收盤價</div>
                    <div style="font-weight:900;margin-top:2px;">$${selComp.p || "--"} <span class="${(selComp.chg || 0) >= 0 ? "scm-up" : "scm-dn"}">(${fmtSigned(selComp.chg, "%")})</span></div>
                  </div>
                  <div style="background:#070d1a;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.15);">
                    <div style="font-size:10.5px;color:#94a3b8;">最新月營收 YoY / PE</div>
                    <div style="font-weight:900;margin-top:2px;"><span class="${(selComp.yoy || 0) >= 0 ? "scm-up" : "scm-dn"}">${selComp.yoy !== null ? fmtSigned(selComp.yoy, "%") : "--"}</span> <span style="color:#94a3b8;font-size:11px;">｜ ${selComp.pe ? selComp.pe + "x" : "--"}</span></div>
                  </div>
                  ${
                    perms.peer_pk
                      ? `<div style="background:#070d1a;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.15);">
                          <div style="font-size:10.5px;color:#94a3b8;">🐋 集保千張大戶週變</div>
                          <div style="font-weight:900;margin-top:2px;" class="${(selComp.w_d10 || 0) >= 0 ? "scm-up" : "scm-dn"}">${selComp.w_d10 !== null ? fmtSigned(selComp.w_d10, "%") : "--"} <span style="color:#94a3b8;font-size:10.5px;">(總${selComp.w10 || "--"}%)</span></div>
                        </div>
                        <div style="background:#070d1a;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.15);">
                          <div style="font-size:10.5px;color:#94a3b8;">🏦 當日外資 / 投信</div>
                          <div style="font-weight:800;margin-top:2px;font-size:11.5px;">外 ${fmtSigned(selComp.fl, "")} ｜ 投 ${fmtSigned(selComp.tl, "")}</div>
                        </div>`
                      : ""
                  }
                </div>
                <button class="scm-btn" id="${containerId}_openDeepBtn" style="width:100%;margin-top:10px;padding:8px;background:linear-gradient(135deg,#2563eb,#7c3aed);border-color:#93c5fd;color:#fff;">📊 開啟 ${esc(selComp.name)}(${esc(selComp.code)}) 完整歷史圖表與籌碼透視 →</button>`
              : isBoss && selComp.p
              ? `<div style="margin-top:10px;padding:9px 12px;background:#070d1a;border-radius:8px;border:1px solid rgba(167,139,250,0.35);font-size:12.5px;">
                  🗽 美股 HQ 最新收盤：<strong>$${selComp.p}</strong> <span class="${(selComp.chg || 0) >= 0 ? "scm-up" : "scm-dn"}">(${fmtSigned(selComp.chg, "%")})</span>
                </div>`
              : ""
          }

          ${crossChainHtml}
          ${navLinksHtml}
          ${peerTableHtml}
        `;

        document.getElementById(`${containerId}_backNode`).onclick = () => {
          state.selectedStockCode = "";
          refreshView();
        };
        const deepBtn = document.getElementById(`${containerId}_openDeepBtn`);
        if (deepBtn && options.onOpenDeepStock) {
          deepBtn.onclick = () => options.onOpenDeepStock(selComp.code);
        }
      } else {
        // 節點位置總覽抽屜（對應影片 00:05「在這個位置的公司」清單！）
        drawerEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <div style="font-size:16.5px;font-weight:900;color:#fde68a;">${esc(nd.name)}</div>
              <div style="font-size:11.5px;color:#94a3b8;margin-top:2px;">${esc(nd.tier)} ・ ${esc(ch.name)} ｜ 共 ${nd.total_count} 家公司</div>
            </div>
            <button class="scm-btn" id="${containerId}_closeDrw" style="padding:4px 8px;">✕</button>
          </div>
          <div style="font-size:12.5px;color:#cbd5e1;margin-top:8px;line-height:1.55;padding:9px 11px;background:#070d1a;border-radius:8px;">${esc(nd.desc)}</div>

          <div style="margin-top:11px;font-size:12px;font-weight:900;color:#7dd3fc;">🏢 在這個位置的公司（點擊查看個別上下游與籌碼）：</div>
          <div style="display:grid;gap:8px;margin-top:7px;">
            ${(nd.companies || [])
              .map(
                (c) => `
              <div style="padding:9px 11px;border-radius:9px;background:#070d1a;border:1px solid rgba(148,163,184,0.2);cursor:pointer;" data-drawer-stock="${esc(c.code)}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <div><strong>${esc(c.name)}</strong> <span style="color:#94a3b8;font-size:11.5px;">${c.is_tw ? esc(c.code) : esc(c.market)}</span></div>
                  <span class="scm-tag" style="font-size:10.5px;border-color:rgba(251,191,36,0.4);color:#fef3c7;">${esc(c.stage)}</span>
                </div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:4px;line-height:1.45;">${esc(c.role)}</div>
              </div>`
              )
              .join("")}
          </div>
          ${navLinksHtml}
          ${peerTableHtml}
        `;
      }

      const closeBtn = document.getElementById(`${containerId}_closeDrw`);
      if (closeBtn) {
        closeBtn.onclick = () => {
          state.drawerOpen = false;
          refreshView();
        };
      }
      const vipBtn = document.getElementById(`${containerId}_vipPkBtn`);
      if (vipBtn && options.onUnlockClick) vipBtn.onclick = options.onUnlockClick;

      drawerEl.querySelectorAll("[data-goto-node]").forEach((b) => {
        b.onclick = () => {
          state.selectedNodeId = b.getAttribute("data-goto-node");
          state.selectedStockCode = "";
          refreshView();
        };
      });
      drawerEl.querySelectorAll("[data-drawer-stock]").forEach((row) => {
        row.onclick = () => {
          state.selectedStockCode = String(row.getAttribute("data-drawer-stock") || "").toUpperCase();
          refreshView();
        };
      });
      drawerEl.querySelectorAll("[data-cross-chain]").forEach((b) => {
        b.onclick = () => {
          state.activeChainId = b.getAttribute("data-cross-chain");
          state.selectedNodeId = b.getAttribute("data-cross-node");
          refreshView();
        };
      });
    }

    function renderOfficialIndustryCanvas(canvasEl, drawerEl) {
      const ind = state.selectedOfficialInd || "";
      const peers = fullMarketList.filter((x) => String(x[2] || "").includes(ind) || ind.includes(String(x[2] || "---")));
      const selArr = state.selectedStockCode ? fullMarketByCode[state.selectedStockCode] : null;

      canvasEl.innerHTML = `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <div style="font-size:16px;font-weight:900;color:#fde68a;">🏛️ 官方產業同業聚落：${esc(ind)}（共 ${peers.length} 檔）</div>
              <div style="font-size:12px;color:#94a3b8;margin-top:2px;">點選任一檔公司即可開啟完整歷史走勢與籌碼圖表</div>
            </div>
            <button class="scm-btn" id="${containerId}_backAll2">← 返回全圖總覽</button>
          </div>
          <div class="scm-comp-wrap">
            ${peers
              .slice(0, 120)
              .map(
                (x) => `
              <span class="scm-comp-chip ${state.selectedStockCode === String(x[0]).toUpperCase() ? "active-stock" : ""}" data-off-pick="${esc(x[0])}">
                <strong>${esc(x[1])}</strong> <span style="opacity:0.7;font-size:11px;">${esc(x[0])}</span>
                <span class="${(x[4] || 0) >= 0 ? "scm-up" : "scm-dn"}" style="font-size:11px;">${fmtSigned(x[4], "%")}</span>
              </span>`
              )
              .join("")}
          </div>
        </div>
      `;

      document.getElementById(`${containerId}_backAll2`).onclick = () => {
        state.activeChainId = "overview";
        state.drawerOpen = false;
        refreshView();
      };
      canvasEl.querySelectorAll("[data-off-pick]").forEach((el) => {
        el.onclick = () => {
          state.selectedStockCode = String(el.getAttribute("data-off-pick") || "").toUpperCase();
          refreshView();
        };
      });

      if (selArr) {
        drawerEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div style="font-size:18px;font-weight:900;color:#fff;">${esc(selArr[1])} <span style="color:#7dd3fc;font-size:14px;">${esc(selArr[0])}</span></div>
            <button class="scm-btn" id="${containerId}_closeDrw2">✕</button>
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px;">官方分類：${esc(selArr[2] || ind)} ｜ 收盤 $${selArr[3] || "--"} (<span class="${(selArr[4] || 0) >= 0 ? "scm-up" : "scm-dn"}">${fmtSigned(selArr[4], "%")}</span>)</div>
          <button class="scm-btn" id="${containerId}_openDeepBtn2" style="width:100%;margin-top:14px;padding:9px;background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;">📊 開啟 ${esc(selArr[1])}(${esc(selArr[0])}) 完整個股圖表與籌碼透視 →</button>
        `;
        document.getElementById(`${containerId}_closeDrw2`).onclick = () => {
          state.drawerOpen = false;
          refreshView();
        };
        const db2 = document.getElementById(`${containerId}_openDeepBtn2`);
        if (db2 && options.onOpenDeepStock) db2.onclick = () => options.onOpenDeepStock(selArr[0]);
      } else {
        drawerEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div style="font-size:15px;font-weight:900;color:#fde68a;">🏛️ ${esc(ind)}</div>
            <button class="scm-btn" id="${containerId}_closeDrw2">✕</button>
          </div>
          <div style="font-size:12.5px;color:#cbd5e1;margin-top:8px;line-height:1.6;">請從左側點選任一同業公司，即可快速跳轉查看該公司完整收盤走勢、三大法人與集保大戶圖表。</div>
        `;
        document.getElementById(`${containerId}_closeDrw2`).onclick = () => {
          state.drawerOpen = false;
          refreshView();
        };
      }
    }

    renderShell();
  };
})();
