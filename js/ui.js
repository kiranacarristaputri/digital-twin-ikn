/* ============================================================
   ui.js — Dashboard UI: layer control, pencarian, LOD, preset kamera,
   legenda, kartu info objek, dan panel monitoring.

   Komunikasi dengan modul lain memakai CustomEvent di `document`
   (agar layers.js / analysis.js / api-dynamic.js tidak saling terikat):
     ikn:layer-toggle   {key, visible}
     ikn:layer-opacity  {key, opacity}
     ikn:lod-change     {lod}
     ikn:search-select  {item}      // item dari UI.setSearchIndex
     ikn:card-close
   API publik: UI.init, UI.getState, UI.setSearchIndex, UI.showInfoCard,
               UI.hideInfoCard, UI.updateMonitoring, UI.setMonitoringStatus
   ============================================================ */

const UI = (() => {

  /* ---------- Definisi layer (urutan sama dengan CLAUDE.md) ----------
     key untuk Orthophoto/Slope/Hillshade HARUS sama dengan IKN.layers di app.js.
     Layer vektor (bangunan, tutupan, jalan, kontur) akan ditangani layers.js
     pada tahap berikutnya melalui event di atas. */
  const LAYER_DEFS = [
    { key: "ortho",     label: "Orthophoto",        visible: true,  opacity: null },
    { key: "bangunan",  label: "Bangunan LOD1",     visible: true,  opacity: null },
    { key: "tutupan",   label: "Tutupan Lahan",     visible: true,  opacity: 0.6  },
    { key: "jalan",     label: "Jaringan Jalan",    visible: true,  opacity: null, color: "#f59e0b" },
    { key: "kontur",    label: "Kontur",            visible: false, opacity: null },
    { key: "slope",     label: "Slope",             visible: false, opacity: 0.6  },
    { key: "hillshade", label: "Hillshade",         visible: false, opacity: 0.6  }
  ];

  /* ---------- Preset kamera ----------
     CATATAN: koordinat Istana Garuda masih PERKIRAAN. Ganti dengan centroid
     dari data bangunan Anda. Koordinat Rusun ASN diambil dari referensi UI. */
  const PRESETS = [
    { label: "KIPP IKN",     home: true },
    { label: "Istana Garuda", lat: -0.9700, lon: 116.7015, range: 450, heading: 0, pitch: -30 },
    { label: "Rusun ASN",     lat: -0.97376, lon: 116.69978, range: 400, heading: 0, pitch: -30 }
  ];

  /* ---------- Legenda tutupan lahan ---------- */
  const LEGEND = [
    { label: "Vegetasi",       color: "#22c55e" },
    { label: "Tubuh Air",      color: "#3b82f6" },
    { label: "Lahan Terbuka",  color: "#eab308" },
    { label: "Lahan Terbangun", color: "#ef4444" }
  ];

  const state = {};          // key -> { visible, opacity }
  let ikn = null;            // referensi ke objek IKN dari app.js
  let searchIndex = [];      // [{ id_objek, nama, jenis_objek, ... }]
  let activeResult = -1;

  /* ---------- Helper ---------- */
  const $ = (id) => document.getElementById(id);
  const emit = (name, detail = {}) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const rad = Cesium.Math.toRadians;

  function fmt(v, digits = 1) {
    if (v === null || v === undefined || isNaN(v)) return "—";
    return Number(v).toLocaleString("id-ID", {
      minimumFractionDigits: digits, maximumFractionDigits: digits
    });
  }

  /* ============================================================
     1. LAYER CONTROL
     ============================================================ */
  function buildLayerList() {
    const list = $("layerList");
    list.innerHTML = "";

    LAYER_DEFS.forEach((def) => {
      // Sinkronkan dengan layer imagery yang sudah dibuat app.js (jika ada)
      const existing = ikn && ikn.layers ? ikn.layers[def.key] : null;
      state[def.key] = {
        visible: existing ? existing.show : def.visible,
        opacity: existing ? existing.alpha : def.opacity
      };

      const item = document.createElement("div");
      item.className = "layer-item";

      const swatch = def.color
        ? `<span class="swatch" style="background:${def.color}"></span>` : "";

      item.innerHTML = `
        <label class="switch-row">
          <span class="name">${swatch}${def.label}</span>
          <input type="checkbox" id="toggle-${def.key}" ${state[def.key].visible ? "checked" : ""} />
          <span class="switch"></span>
        </label>`;

      if (def.opacity !== null) {
        const pct = Math.round(state[def.key].opacity * 100);
        const row = document.createElement("div");
        row.className = "slider-row";
        row.innerHTML = `
          <span class="s-label">Opacity</span>
          <input type="range" id="opacity-${def.key}" min="0" max="1" step="0.05"
                 value="${state[def.key].opacity}" />
          <output id="opacity-${def.key}-val">${pct}%</output>`;
        item.appendChild(row);
      }
      list.appendChild(item);

      // Event toggle
      item.querySelector(`#toggle-${def.key}`).addEventListener("change", (e) => {
        setLayerVisible(def.key, e.target.checked);
      });
      // Event slider
      const slider = item.querySelector(`#opacity-${def.key}`);
      if (slider) {
        slider.addEventListener("input", (e) => {
          const v = parseFloat(e.target.value);
          $(`opacity-${def.key}-val`).textContent = Math.round(v * 100) + "%";
          setLayerOpacity(def.key, v);
        });
      }
    });
  }

  function setLayerVisible(key, visible) {
    state[key].visible = visible;
    // Layer imagery (Cesium ion) langsung diatur di sini
    if (ikn.layers && ikn.layers[key]) ikn.layers[key].show = visible;
    emit("ikn:layer-toggle", { key, visible });
  }

  function setLayerOpacity(key, opacity) {
    state[key].opacity = opacity;
    if (ikn.layers && ikn.layers[key]) ikn.layers[key].alpha = opacity;
    emit("ikn:layer-opacity", { key, opacity });
  }

  /** Dipakai layers.js untuk membaca kondisi awal saat layer vektor selesai dimuat */
  function getState(key) { return state[key]; }

  /* ============================================================
     2. SIDEBAR TOGGLE
     ============================================================ */
  function bindSidebarToggle() {
    $("sidebarToggle").addEventListener("click", () => {
      document.body.classList.toggle("sidebar-collapsed");
    });
  }

  /* ============================================================
     3. LOD
     ============================================================ */
  function bindLod() {
    const buttons = document.querySelectorAll("#lodGroup .seg-btn");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        buttons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        emit("ikn:lod-change", { lod: parseInt(btn.dataset.lod, 10) });
      });
    });
  }

  /* ============================================================
     4. PRESET KAMERA
     ============================================================ */
  async function flyToPreset(p) {
    if (p.home) return ikn.flyHome(ikn.viewer);

    const viewer = ikn.viewer;
    let height = 0;
    try {
      const s = await Cesium.sampleTerrainMostDetailed(
        viewer.terrainProvider, [Cesium.Cartographic.fromDegrees(p.lon, p.lat)]);
      height = s[0].height || 0;
    } catch (e) { console.warn("Sampling terrain gagal:", e); }

    const center = Cesium.Cartesian3.fromDegrees(p.lon, p.lat, height);
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 1), {
      offset: new Cesium.HeadingPitchRange(rad(p.heading), rad(p.pitch), p.range),
      duration: CONFIG.FLY_DURATION
    });
  }

  function buildPresets() {
    const group = $("presetGroup");
    PRESETS.forEach((p) => {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = p.label;
      b.addEventListener("click", () => flyToPreset(p));
      group.appendChild(b);
    });
  }

  /* ============================================================
     5. PENCARIAN BANGUNAN
     Index diisi oleh layers.js: UI.setSearchIndex([{id_objek, nama, jenis_objek, ...}])
     Saat dipilih → event ikn:search-select (layers.js yang memanggil viewer.flyTo).
     ============================================================ */
  function setSearchIndex(items) { searchIndex = items || []; }

  function renderResults(query) {
    const ul = $("searchResults");
    const q = query.trim().toLowerCase();
    ul.innerHTML = "";
    activeResult = -1;

    if (!q) { ul.classList.add("hidden"); return; }

    if (searchIndex.length === 0) {
      ul.innerHTML = `<li class="empty">Data bangunan belum dimuat</li>`;
      ul.classList.remove("hidden");
      return;
    }

    const matches = searchIndex.filter((it) =>
      String(it.nama || "").toLowerCase().includes(q) ||
      String(it.id_objek || "").toLowerCase().includes(q)
    ).slice(0, 8);

    if (matches.length === 0) {
      ul.innerHTML = `<li class="empty">Tidak ditemukan</li>`;
    } else {
      matches.forEach((it) => {
        const li = document.createElement("li");
        li.innerHTML = `${it.nama || "(tanpa nama)"}<small>${it.id_objek || ""}${it.jenis_objek ? " · " + it.jenis_objek : ""}</small>`;
        li.addEventListener("click", () => selectResult(it));
        li._item = it;
        ul.appendChild(li);
      });
    }
    ul.classList.remove("hidden");
  }

  function selectResult(item) {
    $("searchInput").value = item.nama || item.id_objek || "";
    $("searchResults").classList.add("hidden");
    emit("ikn:search-select", { item });
  }

  function bindSearch() {
    const input = $("searchInput");
    const ul = $("searchResults");

    input.addEventListener("input", () => renderResults(input.value));
    input.addEventListener("focus", () => { if (input.value) renderResults(input.value); });

    input.addEventListener("keydown", (e) => {
      const items = [...ul.querySelectorAll("li:not(.empty)")];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        activeResult = (activeResult + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items.forEach((li, i) => li.classList.toggle("active", i === activeResult));
      } else if (e.key === "Enter") {
        const target = items[activeResult >= 0 ? activeResult : 0];
        if (target) selectResult(target._item);
      } else if (e.key === "Escape") {
        ul.classList.add("hidden");
      }
    });

    // Tutup dropdown jika klik di luar
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-box")) ul.classList.add("hidden");
    });
  }

  /* ============================================================
     6. LEGENDA
     ============================================================ */
  function buildLegend() {
    const ul = $("legendList");
    ul.innerHTML = LEGEND.map((l) =>
      `<li><span class="swatch" style="background:${l.color}"></span>${l.label}</li>`
    ).join("");
  }

  /* ============================================================
     7. KARTU INFORMASI OBJEK
     ============================================================ */
  /** data: { id_objek, nama, jenis_objek, tinggi, lat, lon, sumber } */
  function showInfoCard(data) {
    $("cardTitle").textContent = data.nama || data.id_objek || "—";
    $("cardId").textContent = data.id_objek || "—";
    $("cardJenis").textContent = data.jenis_objek || "—";
    $("cardTinggi").textContent = data.tinggi != null ? `${fmt(data.tinggi, 1)} m` : "—";
    $("cardCoord").textContent =
      data.lat != null && data.lon != null
        ? `${Number(data.lat).toFixed(5)}°, ${Number(data.lon).toFixed(5)}°` : "—";
    $("cardSumber").textContent = `Sumber: ${data.sumber || "—"}`;
    $("infoCard").classList.remove("hidden");
  }

  function hideInfoCard() { $("infoCard").classList.add("hidden"); }

  function bindInfoCard() {
    $("cardClose").addEventListener("click", () => {
      hideInfoCard();
      emit("ikn:card-close");
    });
  }

  /* ============================================================
     8. PANEL MONITORING
     ============================================================ */
  function setBadge(el, text, level) {
    el.textContent = text;
    el.className = "badge" + (level ? " " + level : "");
  }

  // Kategori PM2.5 (µg/m³) — acuan sederhana (breakpoint US AQI)
  function pm25Category(v) {
    if (v == null || isNaN(v)) return ["—", ""];
    if (v <= 12)   return ["Baik", "ok"];
    if (v <= 35.4) return ["Sedang", "warn"];
    if (v <= 55.4) return ["Tidak sehat (sensitif)", "warn"];
    return ["Tidak sehat", "bad"];
  }

  // Kondisi lalu lintas dari rasio kecepatan aktual / free-flow
  function trafficCategory(current, free) {
    if (!free || current == null) return ["—", ""];
    const r = current / free;
    if (r >= 0.8) return ["Lancar", "ok"];
    if (r >= 0.5) return ["Padat", "warn"];
    return ["Macet", "bad"];
  }

  /** status: "ok" | "error" | "loading" */
  function setMonitoringStatus(status) {
    $("monStatusDot").className = "status-dot " + (status || "");
  }

  /**
   * data = {
   *   weather: { temp, humidity, rain, wind, pm25 },
   *   traffic: { current, freeFlow },
   *   updatedAt: Date
   * }
   */
  function updateMonitoring(data) {
    const w = data.weather || {};
    const t = data.traffic || {};

    $("monTemp").textContent = fmt(w.temp, 1);
    $("monHumidity").textContent = fmt(w.humidity, 0);
    $("monRain").textContent = fmt(w.rain, 1);
    $("monWind").textContent = fmt(w.wind, 1);
    $("monPm25").textContent = fmt(w.pm25, 1);
    const [pmText, pmLevel] = pm25Category(w.pm25);
    setBadge($("monPm25Badge"), pmText, pmLevel);

    $("monSpeed").textContent = fmt(t.current, 0);
    $("monFree").textContent = fmt(t.freeFlow, 0);
    const [trText, trLevel] = trafficCategory(t.current, t.freeFlow);
    setBadge($("monTrafficBadge"), trText, trLevel);

    const when = data.updatedAt instanceof Date ? data.updatedAt : new Date();
    $("monUpdated").textContent =
      "Pembaruan terakhir: " + when.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    setMonitoringStatus("ok");
  }

  function bindMonitorPanel() {
    $("monitorHead").addEventListener("click", () => {
      $("monitorPanel").classList.toggle("collapsed");
    });
  }

  /* ============================================================
     INIT — dipanggil app.js setelah viewer & layer raster siap
     ============================================================ */
  function init(iknRef) {
    ikn = iknRef;
    buildLayerList();
    buildPresets();
    buildLegend();
    bindSidebarToggle();
    bindLod();
    bindSearch();
    bindInfoCard();
    bindMonitorPanel();
  }

  return {
    init, getState,
    setSearchIndex,
    showInfoCard, hideInfoCard,
    updateMonitoring, setMonitoringStatus
  };
})();