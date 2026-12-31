"use strict";

/* ============================================================
   東海道・山陽新幹線 列車在線位置
   - 位置API: train_location_info.json
   - 詳細API: train_info_{種別コード}_{号数}.json
   Cloudflare Workers プロキシ経由で取得する。
   ============================================================ */

/* ---------- コード表 ---------- */

// 東京〜博多の駅順（stationOrder）
const STATIONS = [
  ["1", "東京"], ["2", "品川"], ["3", "新横浜"], ["4", "小田原"],
  ["5", "熱海"], ["6", "三島"], ["32", "新富士"], ["7", "静岡"],
  ["33", "掛川"], ["8", "浜松"], ["9", "豊橋"], ["34", "三河安城"],
  ["10", "名古屋"], ["11", "岐阜羽島"], ["12", "米原"], ["13", "京都"],
  ["15", "新大阪"], ["16", "新神戸"], ["17", "西明石"], ["18", "姫路"],
  ["19", "相生"], ["20", "岡山"], ["21", "新倉敷"], ["22", "福山"],
  ["35", "新尾道"], ["23", "三原"], ["41", "東広島"], ["24", "広島"],
  ["25", "新岩国"], ["26", "徳山"], ["27", "新山口"], ["42", "厚狭"],
  ["28", "新下関"], ["29", "小倉"], ["30", "博多"],
];

// 駅ごとの番線（表示順）
const TRACKS = {
  "1": [14, 15, 16, 17, 18, 19],
  "2": [21, 22, 23, 24],
  "3": [1, 2, 3, 4],
  "4": [14, 13],
  "5": [7, 6],
  "6": [6, 5],
  "32": [1, 2],
  "7": [5, 6],
  "33": [4, 5],
  "8": [5, 6],
  "9": [11, 12, 13],
  "34": [2, 1],
  "10": [14, 15, 16, 17],
  "11": [0, 1, 2, 3],
  "12": [13, 12, 11],
  "13": [11, 12, 13, 14],
  "15": [27, 26, 25, 24, 23, 22, 21, 20],
  "16": [2, 1],
  "17": [12, 11],
  "18": [11, 12, 13],
  "19": [12, 11],
  "20": [24, 23, 22, 21],
  "21": [2, 1],
  "22": [2, 1],
  "35": [2, 1],
  "23": [7, 6],
  "41": [2, 1],
  "24": [14, 13, 12, 11],
  "25": [1, 2, 3],
  "26": [6, 7],
  "27": [11, 12],
  "42": [11, 12],
  "28": [3, 2, 1],
  "29": [14, 13, 12, 11],
  "30": [11, 12, 13, 14, 15, 16],
};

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
  "31": "博多総合車両基地",
  "46": "新鳥栖", "47": "久留米", "48": "筑後船小屋", "49": "新大牟田",
  "50": "新玉名", "51": "熊本", "52": "新八代", "53": "新水俣",
  "54": "出水", "55": "川内", "56": "鹿児島中央", "60": "熊本総合車両所",
};

const TRAIN_TYPES = {
  "1": "ひかり", "2": "こだま", "6": "のぞみ", "8": "団体", "9": "回送",
  "10": "みずほ", "11": "さくら", "12": "つばめ", "255": "未設定",
};

const BOUND_NAMES = { "1": "上り", "2": "下り" };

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

let lastData = null;
let countdown = REFRESH_SEC;
let refreshing = false;
const detailCache = new Map();

// 編成番号キャッシュ（位置APIに無いため個別列車APIから取得し、当日分を保持）
let formationCacheDate = new Date().toDateString();
const formationCache = loadFormationCache();
const formationFetching = new Set();

function loadFormationCache() {
  try {
    const raw = localStorage.getItem("formationCache");
    if (!raw) return new Map();
    const { date, entries } = JSON.parse(raw);
    if (date !== formationCacheDate) return new Map();
    return new Map(Object.entries(entries || {}));
  } catch {
    return new Map();
  }
}

function saveFormationCache() {
  try {
    localStorage.setItem("formationCache", JSON.stringify({
      date: formationCacheDate,
      entries: Object.fromEntries(formationCache),
    }));
  } catch { /* 保存できなくても動作に支障なし */ }
}

// ページを開いたまま日付が変わったら、前日の編成番号・詳細を翌日分として
// 使い回したり保存し直したりしないよう、キャッシュを破棄する。
function discardStaleDailyCaches() {
  const today = new Date().toDateString();
  if (today === formationCacheDate) return;
  formationCacheDate = today;
  formationCache.clear();
  detailCache.clear();
  try {
    localStorage.removeItem("formationCache");
  } catch { /* 破棄できなくても当日の表示は再取得でまかなえる */ }
}

const $ = (sel) => document.querySelector(sel);
const routeEl = $("#route");
const updatedAtEl = $("#updated-at");
const refreshBtn = $("#refresh-btn");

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

// 号数表示: 先頭の0を取り除く（"0027" -> "27", "0001" -> "1"）
function gosuLabel(num) {
  const n = parseInt(String(num), 10);
  return Number.isNaN(n) ? String(num) : String(n);
}

// 4桁列車番号 -> 号数（1桁目を取り除いた3桁、頭の0は除く）
// "9311" -> "311", "0027" -> "27", "0001" -> "1"
function gosuFrom4Digit(fourDigit) {
  if (!fourDigit) return "";
  return gosuLabel(String(fourDigit).slice(1));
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

async function refresh() {
  if (refreshing) return;
  discardStaleDailyCaches();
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
    } else if (!updatedAtEl.textContent.endsWith("（更新失敗）")) {
      updatedAtEl.textContent += "（更新失敗）";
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

// 五角形アイコン＋愛称・号数のマーカー
function trainMarker(tr, bound, positionText) {
  const type = String(tr.train);
  const delay = tr.delay || 0;
  const dirClass = bound === "1" ? "up" : "down";
  const label = `${typeName(type)}${gosuLabel(tr.trainNumber)}号 ${positionText}` +
    (delay > 0 ? ` ${delay}分遅れ` : "");
  const badge = delay > 0
    ? `<span class="delay-badge">+${esc(delay)}分</span>` : "";
  const icon = `<span class="penta t${esc(type)}" aria-hidden="true"></span>`;
  const formation = formationCache.get(`${type}_${tr.trainNumber}`) || "";
  const text = `<span class="train-label">
      <span class="name">${esc(typeName(type))}${badge}</span>
      <span class="num">${esc(gosuLabel(tr.trainNumber))}</span>
      <span class="formation" data-formation-for="${esc(type)}_${esc(tr.trainNumber)}">${esc(formation)}</span>
    </span>`;
  // 下り: アイコンが左、ラベルが右 / 上り: ラベルが左、アイコンが右
  const inner = bound === "1" ? text + icon : icon + text;
  return `<button type="button" class="train-marker ${dirClass}"
    data-train="${esc(type)}" data-number="${esc(tr.trainNumber)}"
    data-bound="${esc(bound)}" data-delay="${esc(delay)}"
    data-track="${tr.track != null ? esc(tr.track) : ""}"
    data-position="${esc(positionText)}"
    aria-label="${esc(label)}" title="${esc(label)}">${inner}</button>`;
}

function render(data) {
  const scrollY = window.scrollY;

  const atUp = indexByStation(data.atStation?.bounds?.["1"]);
  const atDown = indexByStation(data.atStation?.bounds?.["2"]);
  const betweenUp = indexByStation(data.betweenStation?.bounds?.["1"]);
  const betweenDown = indexByStation(data.betweenStation?.bounds?.["2"]);

  let html = "";
  STATIONS.forEach(([code, name], i) => {
    // 駅にいる列車を番線ごとに振り分け
    const byTrack = {};
    const noTrack = [];
    for (const [bound, map] of [["1", atUp], ["2", atDown]]) {
      for (const tr of map[code] || []) {
        if (tr.track != null && (TRACKS[code] || []).includes(tr.track)) {
          (byTrack[tr.track] ||= []).push([tr, bound]);
        } else {
          noTrack.push([tr, bound]);
        }
      }
    }

    const tracks = TRACKS[code] || [];
    const cells = tracks.map((track) => {
      const markers = (byTrack[track] || [])
        .map(([tr, bound]) => trainMarker(tr, bound, `${name}駅 ${track}番線停車中`))
        .join("");
      return `<div class="track-cell">${markers}
        <span class="track-label">${track}番線</span></div>`;
    }).join("");

    // 番線不明の列車は駅ボックス下部に表示（通常は発生しない想定）
    const extra = noTrack.length
      ? `<div class="track-grid" style="grid-template-columns:repeat(${noTrack.length},minmax(0,1fr));margin-top:3px">` +
        noTrack.map(([tr, bound]) =>
          `<div class="track-cell">${trainMarker(tr, bound, `${name}駅停車中`)}
            <span class="track-label">番線不明</span></div>`).join("") +
        `</div>`
      : "";

    const isFirst = i === 0;
    const isLast = i === STATIONS.length - 1;
    const plateBounds = isFirst
      ? `<span class="only-down">下り</span>`
      : isLast
        ? `<span>上り</span>`
        : `<span>上り</span><span>下り</span>`;

    html += `<section class="station-box" aria-label="${esc(name)}駅">
      <div class="station-plate">
        <span class="station-name">${esc(name)}</span>
        <div class="plate-line"></div>
        <div class="plate-bounds">${plateBounds}</div>
      </div>
      <div class="track-grid${tracks.length >= 7 ? " many" : ""}" style="grid-template-columns:repeat(${tracks.length},minmax(0,1fr))">
        ${cells}
      </div>
      ${extra}
    </section>`;

    // 駅間（betweenStationのstationは「最後に発車・通過した駅」）
    const next = STATIONS[i + 1];
    if (next) {
      const [nextCode, nextName] = next;
      const upMarkers = (betweenUp[nextCode] || [])
        .map((tr) => trainMarker(tr, "1", `${nextName}〜${name}間走行中`)).join("");
      const downMarkers = (betweenDown[code] || [])
        .map((tr) => trainMarker(tr, "2", `${name}〜${nextName}間走行中`)).join("");
      html += `<div class="segment" aria-label="${esc(name)}〜${esc(nextName)}間">
        <div class="lane lane-up">${upMarkers}</div>
        <div class="lane lane-down">${downMarkers}</div>
        <div class="arrow arrow-up" aria-hidden="true"></div>
        <div class="arrow arrow-down" aria-hidden="true"></div>
      </div>`;
    }
  });

  routeEl.innerHTML = html;
  ensureFormations(data);

  // 自動更新でスクロール位置がずれないように復元
  if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
}

// 表示中の列車で編成番号が未取得のものを個別列車APIから補う
async function ensureFormations(data) {
  const wanted = new Map();
  for (const section of ["atStation", "betweenStation"]) {
    for (const bound of ["1", "2"]) {
      for (const e of data[section]?.bounds?.[bound] || []) {
        for (const tr of e.trains || []) {
          const key = `${tr.train}_${tr.trainNumber}`;
          if (!formationCache.has(key) && !formationFetching.has(key)) {
            wanted.set(key, tr);
          }
        }
      }
    }
  }
  const queue = [...wanted.entries()];
  const workers = Array.from({ length: 8 }, async () => {
    while (queue.length) {
      const [key, tr] = queue.shift();
      formationFetching.add(key);
      const cacheDate = formationCacheDate;
      try {
        const { train } = await fetchDetail(String(tr.train), String(tr.trainNumber));
        discardStaleDailyCaches();
        if (train.formationName && cacheDate === formationCacheDate) {
          formationCache.set(key, train.formationName);
          document.querySelectorAll(`[data-formation-for="${key}"]`)
            .forEach((el) => { el.textContent = train.formationName; });
        }
      } catch { /* 取得できなくても表示は継続 */ }
      formationFetching.delete(key);
    }
  });
  await Promise.all(workers);
  if (wanted.size) saveFormationCache();
}

function renderError(err) {
  routeEl.innerHTML = `<div class="error-box">
    <h2>列車位置を取得できませんでした</h2>
    <p>APIへの接続に失敗しました（${esc(err.message)}）。</p>
    <p>しばらく待ってから「更新」ボタンを押してください。</p>
  </div>`;
}

/* ---------- 列車詳細ポップアップ ---------- */

const backdrop = $("#modal-backdrop");
const modalContent = $("#modal-content");

async function fetchDetail(type, number) {
  discardStaleDailyCaches();
  const cacheDate = formationCacheDate;
  const key = `${type}_${number}`;
  const cached = detailCache.get(key);
  if (cached && Date.now() - cached.at < REFRESH_SEC * 1000) return cached.data;
  const res = await fetch(apiUrl(`train_info_${type}_${number}.json`), { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const train = json.trainInfo?.trains?.[0];
  if (!train) throw new Error("列車情報が見つかりません");
  const data = { bound: json.trainInfo.bound, train };
  // 取得中に日付が変わっていたら、前日の詳細・編成番号を翌日分として残さない
  discardStaleDailyCaches();
  if (cacheDate === formationCacheDate) {
    detailCache.set(key, { at: Date.now(), data });
    if (train.formationName) formationCache.set(key, train.formationName);
  }
  return data;
}

async function openDetail(marker) {
  const { train: type, number, bound, delay, track, position } = marker.dataset;
  backdrop.hidden = false;
  document.body.style.overflow = "hidden";
  modalContent.innerHTML = `<div class="modal-loading">
    <div class="spinner"></div>
    <p>${esc(typeName(type))}${esc(gosuLabel(number))}号の詳細を取得しています…</p>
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
      <p>${esc(typeName(type))}${esc(gosuLabel(number))}号の情報取得に失敗しました（${esc(err.message)}）。</p>
    </div>`;
  }
}

function closeDetail() {
  backdrop.hidden = true;
  document.body.style.overflow = "";
}

function trainNumberLabel(fourDigit, emptyLabel = "—") {
  if (!fourDigit || fourDigit === "0000") return emptyLabel;
  // 0埋めは外す（"0715" -> "715A"）
  return `${String(parseInt(String(fourDigit), 10))}A`;
}

function detailHtml(type, number, bound, train, ctx) {
  const four = train.trainNumber4Digit || "";
  const gosu = four ? gosuFrom4Digit(four) : gosuLabel(number);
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
        <p class="detail-sub">${esc(BOUND_NAMES[bound] || "")}</p>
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
        <div class="label">編成番号</div>
        <div class="value">${esc(train.formationName || "—")}</div>
      </div>
      <div class="detail-item">
        <div class="label">列車番号</div>
        <div class="value">${esc(trainNumberLabel(four))}</div>
      </div>
      <div class="detail-item">
        <div class="label">前充当列車</div>
        <div class="value">${esc(trainNumberLabel(train.previousTrainNumber, "出庫"))}</div>
      </div>
      <div class="detail-item">
        <div class="label">次充当列車</div>
        <div class="value">${esc(trainNumberLabel(train.nextTrainNumber, "入庫"))}</div>
      </div>
    </div>

    <h3 class="detail-section-title">運転区間</h3>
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
  const marker = e.target.closest(".train-marker");
  if (marker) openDetail(marker);
});

refreshBtn.addEventListener("click", () => refresh());

$("#modal-close").addEventListener("click", closeDetail);
backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeDetail();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !backdrop.hidden) closeDetail();
});

/* ---------- 自動更新 ---------- */

setInterval(() => {
  if (document.hidden) return;
  countdown -= 1;
  if (countdown <= 0) {
    refresh();
  }
}, 1000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && countdown <= 0) refresh();
});

/* ---------- 初期化 ---------- */

refresh();
