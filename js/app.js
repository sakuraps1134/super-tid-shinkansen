"use strict";

/* ============================================================
   東海道・山陽新幹線 列車走行位置
   - 位置API: train_location_info.json
   - 詳細API: train_info_{種別コード}_{号数}.json
   いずれも Cloudflare Workers プロキシ経由で取得する想定。
   ============================================================ */

/* ---------- コード表 ---------- */

// 東京〜博多の駅順（stationOrder）
const STATIONS = [
  ["1", "東京", true], ["2", "品川", true], ["3", "新横浜", true],
  ["4", "小田原", false], ["5", "熱海", false], ["6", "三島", false],
  ["32", "新富士", false], ["7", "静岡", true], ["33", "掛川", false],
  ["8", "浜松", true], ["9", "豊橋", false], ["34", "三河安城", false],
  ["10", "名古屋", true], ["11", "岐阜羽島", false], ["12", "米原", false],
  ["13", "京都", true], ["15", "新大阪", true], ["16", "新神戸", true],
  ["17", "西明石", false], ["18", "姫路", true], ["19", "相生", false],
  ["20", "岡山", true], ["21", "新倉敷", false], ["22", "福山", false],
  ["35", "新尾道", false], ["23", "三原", false], ["41", "東広島", false],
  ["24", "広島", true], ["25", "新岩国", false], ["26", "徳山", false],
  ["27", "新山口", false], ["42", "厚狭", false], ["28", "新下関", false],
  ["29", "小倉", true], ["30", "博多", true],
];

// 詳細表示用（九州新幹線区間・車両基地を含む）
const STATION_NAMES = {
  "1": "東京", "2": "品川", "3": "新横浜", "4": "小田原", "5": "熱海",
  "6": "三島", "32": "新富士", "7": "静岡", "33": "掛川", "8": "浜松",
  "9": "豊橋", "34": "三河安城", "10": "名古屋", "11": "岐阜羽島",
  "12": "米原", "13": "京都", "14": "鳥飼車両基地", "15": "新大阪",
  "16": "新神戸", "17": "西明石", "18": "姫路", "19": "相生", "20": "岡山",
  "21": "新倉敷", "22": "福山", "35": "新尾道", "23": "三原",
  "41": "東広島", "24": "広島", "25": "新岩国", "26": "徳山",
  "27": "新山口", "42": "厚狭", "28": "新下関", "29": "小倉", "30": "博多",
  "46": "新鳥栖", "47": "久留米", "48": "筑後船小屋", "49": "新大牟田",
  "50": "新玉名", "51": "熊本", "52": "新八代", "53": "新水俣",
  "54": "出水", "55": "川内", "56": "鹿児島中央", "60": "熊本総合車両所",
};

const TRAIN_TYPES = {
  "1": "ひかり", "2": "こだま", "6": "のぞみ", "8": "団体", "9": "回送",
  "10": "みずほ", "11": "さくら", "12": "つばめ", "255": "未設定",
};

// 凡例の表示順
const LEGEND_ORDER = ["6", "1", "2", "10", "11", "12", "8", "9"];

const BOUND_NAMES = { "1": "上り（東京方面）", "2": "下り（博多方面）" };

/* ---------- 設定 ---------- */

const params = new URLSearchParams(location.search);
const PROXY_BASE = (params.get("api") || (window.APP_CONFIG && window.APP_CONFIG.proxyBase) || "")
  .replace(/\/+$/, "");
const DIRECT_BASE = "https://traininfo.jr-central.co.jp/shinkansen/var/train_info";
const REFRESH_SEC = (window.APP_CONFIG && window.APP_CONFIG.refreshIntervalSec) || 30;

function apiUrl(file) {
  return (PROXY_BASE || DIRECT_BASE) + "/" + file;
}

/* ---------- 状態 ---------- */

let lastData = null;          // 直近の位置データ
let countdown = REFRESH_SEC;  // 次回自動更新まで（秒）
let refreshing = false;
const hiddenTypes = new Set(); // フィルターで非表示の種別
let delayOnly = false;
const detailCache = new Map(); // "種別_号数" -> {at, data}

const $ = (sel) => document.querySelector(sel);
const routeEl = $("#route");
const updatedAtEl = $("#updated-at");
const countdownEl = $("#countdown");
const refreshBtn = $("#refresh-btn");
const legendEl = $("#legend");

/* ---------- ユーティリティ ---------- */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function stationName(code) {
  return STATION_NAMES[String(code)] || `駅コード${code}`;
}

function typeName(code) {
  return TRAIN_TYPES[String(code)] || `種別${code}`;
}

// 0時からの分数 -> "H:MM"
function fmtTime(min) {
  if (min == null || min === 0) return "—";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

function fmtDateTime(epochSec) {
  const d = new Date(epochSec * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} 現在`;
}

/* ---------- 位置データ取得 ---------- */

async function fetchLocation() {
  const res = await fetch(apiUrl("train_location_info.json"), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return json.trainLocationInfo;
}

async function refresh(manual = false) {
  if (refreshing) return;
  refreshing = true;
  refreshBtn.disabled = true;
  refreshBtn.classList.add("spinning");
  try {
    const data = await fetchLocation();
    lastData = data;
    render(data);
    updatedAtEl.textContent = fmtDateTime(data.datetime);
    countdown = REFRESH_SEC;
  } catch (err) {
    console.error("位置データ取得失敗", err);
    if (!lastData) {
      renderError(err);
      updatedAtEl.textContent = "取得失敗";
    } else {
      countdownEl.textContent = "更新に失敗しました（前回データを表示中）";
    }
    countdown = REFRESH_SEC;
  } finally {
    refreshing = false;
    refreshBtn.disabled = false;
    refreshBtn.classList.remove("spinning");
  }
}

/* ---------- 路線図描画 ---------- */

// bounds配列 -> { 駅コード: 列車配列 }
function indexByStation(entries) {
  const map = {};
  for (const e of entries || []) map[e.station] = e.trains || [];
  return map;
}

function visibleTrains(trains) {
  return (trains || []).filter((tr) =>
    !hiddenTypes.has(String(tr.train)) &&
    (!delayOnly || (tr.delay || 0) > 0)
  );
}

function trainChip(tr, bound, positionText) {
  const type = String(tr.train);
  const delay = tr.delay || 0;
  const track = tr.track != null
    ? `<span class="track">${esc(tr.track)}番線</span>` : "";
  const badge = delay > 0
    ? `<span class="delay-badge">+${esc(delay)}分</span>` : "";
  const label = `${typeName(type)}${tr.trainNumber}号 ${positionText}` +
    (delay > 0 ? ` ${delay}分遅れ` : "");
  return `<button type="button" class="train-chip t${esc(type)}"
    data-train="${esc(type)}" data-number="${esc(tr.trainNumber)}"
    data-bound="${esc(bound)}" data-delay="${esc(delay)}"
    data-track="${tr.track != null ? esc(tr.track) : ""}"
    data-position="${esc(positionText)}"
    aria-label="${esc(label)}" title="${esc(label)}">
    ${badge}<span class="num">${esc(tr.trainNumber)}</span>${track}
  </button>`;
}

function laneHtml(trains, bound, positionText) {
  return visibleTrains(trains).map((tr) => trainChip(tr, bound, positionText)).join("");
}

function render(data) {
  const scrollY = window.scrollY;

  const atUp = indexByStation(data.atStation?.bounds?.["1"]);
  const atDown = indexByStation(data.atStation?.bounds?.["2"]);
  const betweenUp = indexByStation(data.betweenStation?.bounds?.["1"]);
  const betweenDown = indexByStation(data.betweenStation?.bounds?.["2"]);

  renderLegend(data);

  let html = "";
  STATIONS.forEach(([code, name, major], i) => {
    // 駅の行
    html += `<div class="station-row${major ? " major" : ""}">
      <div class="lane lane-up">${laneHtml(atUp[code], "1", `${name}駅停車中`)}</div>
      <div class="station-cell">
        <div class="station-dot"></div>
        <div class="station-name">${esc(name)}</div>
      </div>
      <div class="lane lane-down">${laneHtml(atDown[code], "2", `${name}駅停車中`)}</div>
    </div>`;

    // 駅間の行（betweenStationのstationは「最後に発車・通過した駅」）
    const next = STATIONS[i + 1];
    if (next) {
      const [nextCode, nextName] = next;
      html += `<div class="segment-row">
        <div class="lane lane-up">${laneHtml(betweenUp[nextCode], "1", `${nextName}〜${name}間走行中`)}</div>
        <div class="segment-cell"></div>
        <div class="lane lane-down">${laneHtml(betweenDown[code], "2", `${name}〜${nextName}間走行中`)}</div>
      </div>`;
    }
  });

  routeEl.innerHTML = html;

  // 自動更新でスクロール位置がずれないように復元
  if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
}

function renderLegend(data) {
  const counts = {};
  for (const section of ["atStation", "betweenStation"]) {
    for (const bound of ["1", "2"]) {
      for (const e of data[section]?.bounds?.[bound] || []) {
        for (const tr of e.trains || []) {
          counts[tr.train] = (counts[tr.train] || 0) + 1;
        }
      }
    }
  }
  legendEl.innerHTML = LEGEND_ORDER
    .filter((t) => counts[t])
    .map((t) => `<button type="button"
        class="legend-item${hiddenTypes.has(t) ? " off" : ""}"
        data-type="${t}" aria-pressed="${!hiddenTypes.has(t)}">
        <span class="swatch t${t}"></span>${esc(typeName(t))}
        <span class="count">${counts[t]}本</span>
      </button>`)
    .join("");
}

function renderError(err) {
  routeEl.innerHTML = `<div class="error-box">
    <h2>列車位置を取得できませんでした</h2>
    <p>APIへの接続に失敗しました（${esc(err.message)}）。</p>
    ${PROXY_BASE ? "" : `<p>プロキシURLが未設定です。Cloudflare Workersに
      <code>worker.js</code> をデプロイし、そのURLを
      <code>js/config.js</code> の <code>proxyBase</code> に設定してください。
      詳しくは README.md をご覧ください。</p>`}
    <p>しばらく待ってから「更新」ボタンを押してください。</p>
  </div>`;
}

/* ---------- 列車詳細ポップアップ ---------- */

const backdrop = $("#modal-backdrop");
const modalContent = $("#modal-content");

async function fetchDetail(type, number) {
  const key = `${type}_${number}`;
  const cached = detailCache.get(key);
  if (cached && Date.now() - cached.at < REFRESH_SEC * 1000) return cached.data;
  const res = await fetch(apiUrl(`train_info_${type}_${number}.json`), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const train = json.trainInfo?.trains?.[0];
  if (!train) throw new Error("列車情報が見つかりません");
  const data = { bound: json.trainInfo.bound, train };
  detailCache.set(key, { at: Date.now(), data });
  return data;
}

async function openDetail(chip) {
  const { train: type, number, bound, delay, track, position } = chip.dataset;
  backdrop.hidden = false;
  document.body.style.overflow = "hidden";
  modalContent.innerHTML = `<div class="modal-loading">
    <div class="spinner"></div><p>${esc(typeName(type))}${esc(number)}号の詳細を取得しています…</p>
  </div>`;
  try {
    const { bound: detailBound, train } = await fetchDetail(type, number);
    modalContent.innerHTML = detailHtml(type, number, detailBound || bound, train, {
      delay: Number(delay) || 0,
      track: track || null,
      position,
    });
  } catch (err) {
    console.error("詳細取得失敗", err);
    modalContent.innerHTML = `<div class="error-box">
      <h2>詳細を取得できませんでした</h2>
      <p>${esc(typeName(type))}${esc(number)}号の情報取得に失敗しました（${esc(err.message)}）。</p>
    </div>`;
  }
}

function closeDetail() {
  backdrop.hidden = true;
  document.body.style.overflow = "";
}

function trainNumberLabel(fourDigit) {
  if (!fourDigit || fourDigit === "0000") return "なし";
  return `${fourDigit}A`;
}

function detailHtml(type, number, bound, train, ctx) {
  // 号数は4桁列車番号の下3桁
  const four = train.trainNumber4Digit || "";
  const gosu = four ? String(parseInt(four.slice(1), 10)) : number;
  const start = train.startingStation || {};
  const term = train.terminalStation || {};

  // 区間ごとの種別（回送区間を含む）
  const services = [];
  const si = train.serviceInfo || [];
  for (let i = 0; i < si.length - 1; i++) {
    const seg = si[i];
    const nextSeg = si[i + 1];
    if (!seg.serviceStation || !seg.serviceTrain) continue;
    services.push({
      from: seg.serviceStation,
      to: nextSeg.serviceStation,
      type: String(seg.serviceTrain),
    });
  }
  const serviceHtml = services.map((s) => `
    <li class="${s.type === "9" ? "deadhead" : ""}">
      <span class="service-tag t${esc(s.type)}">${esc(typeName(s.type))}</span>
      <span>${esc(stationName(s.from))} 〜 ${esc(stationName(s.to))}${s.type === "9" ? "（回送）" : ""}</span>
    </li>`).join("");

  // 停車駅時刻
  const stopRows = (train.stations || []).map((st) => {
    const isPass = st.arrivalTime == null && st.departureTime == null;
    let status, cls;
    if (isPass) { status = "通過"; cls = "pass"; }
    else if (st.departureFlag) { status = "発車済"; cls = "done"; }
    else if (st.arrivedFlag) { status = "停車中"; cls = "current"; }
    else { status = "予定"; cls = ""; }
    return `<tr class="${cls}">
      <td>${esc(stationName(st.station))}</td>
      <td>${isPass ? "—" : fmtTime(st.arrivalTime)}</td>
      <td>${isPass ? "—" : fmtTime(st.departureTime)}</td>
      <td><span class="stop-status ${cls === "current" ? "now" : cls === "pass" ? "pass" : ""}">${status}</span></td>
    </tr>`;
  }).join("");

  const suspension = train.stopSection &&
    (train.stopSection.start || train.stopSection.end)
    ? `<div class="suspension-note">運休区間：${esc(stationName(train.stopSection.start))} 〜 ${esc(stationName(train.stopSection.end))}</div>`
    : "";

  return `
    <div class="detail-head">
      <span class="detail-badge t${esc(type)}">${esc(typeName(type))}</span>
      <div>
        <h2 class="detail-title" id="modal-title">${esc(typeName(type))}${esc(gosu)}号</h2>
        <p class="detail-sub">列車番号 ${esc(trainNumberLabel(four))} ／ ${esc(BOUND_NAMES[bound] || "")}</p>
      </div>
    </div>

    <div class="detail-route">
      <div class="endpoint">
        <span class="st">${esc(stationName(start.station))}</span>
        <span class="tm">${fmtTime(start.time)} 発</span>
      </div>
      <div class="arrow">→</div>
      <div class="endpoint">
        <span class="st">${esc(stationName(term.station))}</span>
        <span class="tm">${fmtTime(term.time)} 着</span>
      </div>
    </div>

    ${suspension}

    <div class="detail-grid">
      <div class="detail-item">
        <div class="label">現在の位置</div>
        <div class="value">${esc(ctx.position)}${ctx.track ? `（${esc(ctx.track)}番線）` : ""}</div>
      </div>
      <div class="detail-item">
        <div class="label">遅延</div>
        <div class="value${ctx.delay > 0 ? " delayed" : ""}">${ctx.delay > 0 ? `${ctx.delay}分遅れ` : "定刻"}</div>
      </div>
      <div class="detail-item">
        <div class="label">編成名</div>
        <div class="value">${esc(train.formationName || "—")}</div>
      </div>
      <div class="detail-item">
        <div class="label">列車番号</div>
        <div class="value">${esc(trainNumberLabel(four))}</div>
      </div>
      <div class="detail-item">
        <div class="label">前の担当列車</div>
        <div class="value">${esc(trainNumberLabel(train.previousTrainNumber))}</div>
      </div>
      <div class="detail-item">
        <div class="label">次の担当列車</div>
        <div class="value">${esc(trainNumberLabel(train.nextTrainNumber))}</div>
      </div>
    </div>

    <h3 class="detail-section-title">運転区間（回送区間を含む）</h3>
    <ul class="service-list">${serviceHtml || "<li>情報なし</li>"}</ul>

    <h3 class="detail-section-title">停車駅・時刻</h3>
    <table class="stop-table">
      <thead><tr><th>駅</th><th>到着</th><th>発車</th><th>状態</th></tr></thead>
      <tbody>${stopRows}</tbody>
    </table>
  `;
}

/* ---------- イベント ---------- */

routeEl.addEventListener("click", (e) => {
  const chip = e.target.closest(".train-chip");
  if (chip) openDetail(chip);
});

legendEl.addEventListener("click", (e) => {
  const item = e.target.closest(".legend-item");
  if (!item) return;
  const t = item.dataset.type;
  if (hiddenTypes.has(t)) hiddenTypes.delete(t);
  else hiddenTypes.add(t);
  if (lastData) render(lastData);
});

$("#delay-only").addEventListener("change", (e) => {
  delayOnly = e.target.checked;
  if (lastData) render(lastData);
});

refreshBtn.addEventListener("click", () => refresh(true));

$("#modal-close").addEventListener("click", closeDetail);
backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeDetail();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !backdrop.hidden) closeDetail();
});

// 方向ヘッダーをヘッダーの真下に固定するためのオフセット
function updateStickyOffset() {
  const h = document.querySelector(".site-header").offsetHeight;
  document.documentElement.style.setProperty("--sticky-offset", `${h}px`);
}
window.addEventListener("resize", updateStickyOffset);

/* ---------- 自動更新 ---------- */

setInterval(() => {
  if (document.hidden) return;
  countdown -= 1;
  if (countdown <= 0) {
    refresh();
  } else if (lastData) {
    countdownEl.textContent = `次回自動更新まで ${countdown}秒`;
  }
}, 1000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && countdown <= 0) refresh();
});

/* ---------- 初期化 ---------- */

updateStickyOffset();
refresh();
