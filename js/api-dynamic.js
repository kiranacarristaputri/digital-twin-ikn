/* ============================================================
   api-dynamic.js — Data dinamis & indikator real-time.
   API 1: Open-Meteo (cuaca + kualitas udara PM2.5, tanpa key)
   API 2: TomTom Traffic Flow (currentSpeed vs freeFlowSpeed)

   Alur: refresh() → fetch kedua API → UI.updateMonitoring() (panel)
         + indikator 3D di peta (pin DOM + garis ruas jalan berwarna).
   Auto-update memakai setInterval(CONFIG.API.REFRESH_MS = 5 menit).
   ============================================================ */

const ApiDynamic = (() => {
  const API = CONFIG.API;
  const COLORS = { ok: "#22c55e", warn: "#eab308", bad: "#ef4444" };
  const LEVELS = ["ok", "warn", "bad"];

  let viewer = null;
  let ds = null;                       // CustomDataSource: garis ruas jalan berwarna
  let occluder = null;                 // untuk menyembunyikan pin di balik horizon bumi
  let layerEl = null;                  // #indicatorLayer
  let indicatorsOn = true;

  let refreshing = false;
  let intervalId = null;
  let nextAt = 0;

  const latest = { weather: null, trafficPoints: [], updatedAt: null };

  const pins = [];                     // { el, position }
  let envPin = null;
  const trafficViz = new Map();        // id -> { pin, entity }

  const $ = (id) => document.getElementById(id);
  const nf = (v, d = 1) =>
    v == null || isNaN(v) ? "—"
      : Number(v).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ============================================================
     1. FETCH
     ============================================================ */
  async function getJson(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API.TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}${body ? " – " + body.slice(0, 100) : ""}`);
      }
      return await res.json();
    } catch (err) {
      if (err.name === "AbortError") throw new Error("waktu tunggu habis");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Open-Meteo: cuaca (temperatur, kelembapan, hujan, angin) + PM2.5 */
  async function fetchWeather() {
    const q = `latitude=${API.LAT}&longitude=${API.LON}&timezone=auto`;
    const wUrl = `${API.OPEN_METEO_WEATHER}?${q}&wind_speed_unit=kmh` +
      `&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m`;
    const aUrl = `${API.OPEN_METEO_AIR}?${q}&current=pm2_5`;

    const [w, a] = await Promise.allSettled([getJson(wUrl), getJson(aUrl)]);
    if (w.status === "rejected" && a.status === "rejected") {
      throw new Error(w.reason.message);
    }

    const cw = w.status === "fulfilled" ? w.value.current : {};
    const ca = a.status === "fulfilled" ? a.value.current : {};
    const out = {
      temp: cw.temperature_2m,
      humidity: cw.relative_humidity_2m,
      rain: cw.precipitation,
      wind: cw.wind_speed_10m,
      pm25: ca.pm2_5
    };
    out.partialError =
      (w.status === "rejected" ? "cuaca: " + w.reason.message : "") ||
      (a.status === "rejected" ? "PM2.5: " + a.reason.message : "");
    return out;
  }

  /** TomTom: satu request per titik pantau; kegagalan satu titik tidak menggagalkan yang lain */
  async function fetchTraffic() {
    if (!API.TOMTOM_KEY || API.TOMTOM_KEY.includes("ISI_")) {
      throw new Error("API key TomTom belum diisi");
    }
    const results = await Promise.all(API.TRAFFIC_POINTS.map(async (p) => {
      const url = `${API.TOMTOM_FLOW_URL}/${API.TOMTOM_ZOOM}/json` +
        `?key=${encodeURIComponent(API.TOMTOM_KEY)}&point=${p.lat},${p.lon}&unit=KMPH`;
      try {
        const data = await getJson(url);
        const f = data.flowSegmentData;
        return {
          id: p.id, name: p.name, ok: true,
          current: f.currentSpeed,
          freeFlow: f.freeFlowSpeed,
          confidence: f.confidence,
          roadClosure: !!f.roadClosure,
          // [[lon, lat], ...] ruas jalan yang dikembalikan TomTom
          coords: (f.coordinates && f.coordinates.coordinate || []).map((c) => [c.longitude, c.latitude])
        };
      } catch (err) {
        return { id: p.id, name: p.name, ok: false, error: err.message };
      }
    }));

    if (results.every((r) => !r.ok)) {
      throw new Error(results[0].error);
    }
    return results;
  }

  /* ============================================================
     2. EVALUASI STATUS
     ============================================================ */
  const grade = (v, t) => (v == null || isNaN(v)) ? 0 : v > t.bad ? 2 : v > t.warn ? 1 : 0;

  function evaluateEnv(w) {
    const T = API.THRESHOLDS;
    const checks = [
      [grade(w.pm25, T.PM25), ["PM2.5 sedang", "PM2.5 tidak sehat"]],
      [grade(w.temp, T.TEMP), ["Suhu tinggi", "Suhu ekstrem"]],
      [grade(w.rain, T.RAIN), ["Hujan", "Hujan lebat"]],
      [grade(w.wind, T.WIND), ["Angin kencang", "Angin sangat kencang"]]
    ];
    let level = 0;
    const notes = [];
    checks.forEach(([lv, labels]) => {
      if (lv > 0) { notes.push(labels[lv - 1]); level = Math.max(level, lv); }
    });
    return { level: LEVELS[level], notes };
  }

  function evaluateTraffic(r) {
    const T = API.THRESHOLDS.TRAFFIC;
    if (r.roadClosure) return { level: "bad", label: "Ruas ditutup" };
    const ratio = r.freeFlow ? r.current / r.freeFlow : 1;
    if (ratio >= T.ok)   return { level: "ok",   label: "Lancar" };
    if (ratio >= T.warn) return { level: "warn", label: "Padat" };
    return { level: "bad", label: "Macet" };
  }

  /* ============================================================
     3. INDIKATOR 3D (pin DOM yang menempel pada koordinat dunia)
     ============================================================ */
  function createPin() {
    const el = document.createElement("div");
    el.className = "pin level-ok";
    el.style.display = "none";
    el.innerHTML =
      `<div class="pin-body">
         <div class="pin-card">
           <span class="pin-title"></span>
           <span class="pin-val"></span>
           <span class="pin-sub"></span>
         </div>
         <div class="pin-stem"></div>
         <div class="pin-dot"></div>
       </div>`;
    layerEl.appendChild(el);
    const pin = { el, position: null };
    pins.push(pin);
    return pin;
  }

  function setPin(pin, { level, title, value, sub }) {
    pin.el.className = "pin level-" + level;
    pin.el.querySelector(".pin-title").textContent = title;
    pin.el.querySelector(".pin-val").textContent = value;
    pin.el.querySelector(".pin-sub").textContent = sub;
  }

  async function pointAboveGround(lon, lat, offset) {
    let h = 0;
    try {
      const s = await Cesium.sampleTerrainMostDetailed(
        viewer.terrainProvider, [Cesium.Cartographic.fromDegrees(lon, lat)]);
      h = s[0].height || 0;
    } catch (e) { console.warn("[api] Sampling terrain gagal:", e); }
    return Cesium.Cartesian3.fromDegrees(lon, lat, h + offset);
  }

  // Dipanggil tiap frame: proyeksikan posisi dunia → koordinat layar
  const toWindow = Cesium.SceneTransforms.worldToWindowCoordinates ||
                   Cesium.SceneTransforms.wgs84ToWindowCoordinates;

  function updatePins() {
    if (!indicatorsOn) return;
    const scene = viewer.scene;
    const camPos = viewer.camera.positionWC;
    occluder.cameraPosition = camPos;

    pins.forEach((pin) => {
      let win;
      if (pin.position &&
          Cesium.Cartesian3.distance(camPos, pin.position) <= API.PIN_MAX_DISTANCE &&
          occluder.isPointVisible(pin.position)) {
        win = toWindow(scene, pin.position);
      }
      if (!win) { pin.el.style.display = "none"; return; }
      pin.el.style.display = "";
      pin.el.style.transform = `translate(${Math.round(win.x)}px, ${Math.round(win.y)}px)`;
    });
  }

  function updateEnvIndicator() {
    const w = latest.weather;
    if (!envPin || !w) return;
    const ev = evaluateEnv(w);
    setPin(envPin, {
      level: ev.level,
      title: "Lingkungan",
      value: `${nf(w.temp, 1)} °C · PM2.5 ${nf(w.pm25, 0)}`,
      sub: ev.notes.length ? ev.notes.join(", ") : "Kondisi normal"
    });
  }

  async function updateTrafficIndicators() {
    for (const r of latest.trafficPoints) {
      let viz = trafficViz.get(r.id);

      if (!r.ok) {                                   // tidak ada data: sembunyikan indikatornya
        if (viz) { viz.pin.position = null; viz.entity.show = false; }
        continue;
      }

      const ev = evaluateTraffic(r);
      const color = Cesium.Color.fromCssColorString(COLORS[ev.level]);
      const flat = r.coords.flat();

      if (!viz) {
        const pin = createPin();
        const entity = ds.entities.add({
          polyline: {
            positions: [], width: 7, clampToGround: true, zIndex: 5, material: color
          }
        });
        viz = { pin, entity };
        trafficViz.set(r.id, viz);

        // Pin diletakkan di tengah ruas, sedikit di atas terrain
        if (r.coords.length) {
          const mid = r.coords[Math.floor(r.coords.length / 2)];
          pin.position = await pointAboveGround(mid[0], mid[1], 25);
        }
      }

      viz.entity.show = true;
      if (flat.length >= 4) {
        viz.entity.polyline.positions = Cesium.Cartesian3.fromDegreesArray(flat);
      }
      viz.entity.polyline.material = color;

      setPin(viz.pin, {
        level: ev.level,
        title: r.name,
        value: `${nf(r.current, 0)} / ${nf(r.freeFlow, 0)} km/h`,
        sub: ev.label
      });
    }
  }

  /* ============================================================
     4. PANEL MONITORING
     ============================================================ */
  function renderTrafficList() {
    const ul = $("monTrafficList");
    if (!ul) return;
    ul.innerHTML = latest.trafficPoints.map((r) => {
      if (!r.ok) return `<li class="na"><span>${esc(r.name)}</span><em>tidak ada data ruas</em></li>`;
      const ev = evaluateTraffic(r);
      return `<li><span><i class="dot level-${ev.level}"></i>${esc(r.name)}</span>` +
             `<b>${nf(r.current, 0)}/${nf(r.freeFlow, 0)} km/h</b></li>`;
    }).join("");
  }

  function renderPanel(errors) {
    const okTraffic = latest.trafficPoints.filter((r) => r.ok);
    const avg = (k) => okTraffic.length
      ? okTraffic.reduce((s, r) => s + r[k], 0) / okTraffic.length : null;

    UI.updateMonitoring({
      weather: latest.weather || {},
      traffic: { current: avg("current"), freeFlow: avg("freeFlow") },
      updatedAt: latest.updatedAt || new Date()
    });
    renderTrafficList();

    const errEl = $("monError");
    if (errEl) {
      errEl.textContent = errors.length ? "⚠ " + errors.join(" · ") : "";
      errEl.classList.toggle("hidden", errors.length === 0);
    }
    UI.setMonitoringStatus(errors.length ? "error" : "ok");
  }

  /* ============================================================
     5. REFRESH & TIMER
     ============================================================ */
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    UI.setMonitoringStatus("loading");
    const btn = $("monRefresh");
    if (btn) btn.disabled = true;

    const errors = [];
    const [w, t] = await Promise.allSettled([fetchWeather(), fetchTraffic()]);

    if (w.status === "fulfilled") {
      latest.weather = w.value;
      if (w.value.partialError) errors.push("Open-Meteo " + w.value.partialError);
    } else {
      errors.push("Open-Meteo: " + w.reason.message);
    }

    if (t.status === "fulfilled") {
      latest.trafficPoints = t.value;
      const failed = t.value.filter((r) => !r.ok).length;
      if (failed) errors.push(`TomTom: ${failed} titik tanpa data`);
    } else {
      errors.push("TomTom: " + t.reason.message);
    }

    if (w.status === "fulfilled" || t.status === "fulfilled") latest.updatedAt = new Date();

    renderPanel(errors);
    updateEnvIndicator();
    await updateTrafficIndicators();

    if (errors.length) console.warn("[api]", errors);
    if (btn) btn.disabled = false;
    refreshing = false;
  }

  function startTimer() {
    clearInterval(intervalId);
    nextAt = Date.now() + API.REFRESH_MS;
    intervalId = setInterval(() => {
      nextAt = Date.now() + API.REFRESH_MS;
      refresh();
    }, API.REFRESH_MS);
  }

  function startCountdown() {
    setInterval(() => {
      const el = $("monCountdown");
      if (!el) return;
      const s = Math.max(0, Math.round((nextAt - Date.now()) / 1000));
      el.textContent = `Update berikutnya: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 1000);
  }

  /* ============================================================
     INIT
     ============================================================ */
  async function init(iknRef) {
    viewer = iknRef.viewer;
    layerEl = $("indicatorLayer");
    occluder = new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, viewer.camera.positionWC);

    ds = new Cesium.CustomDataSource("indikator-api");
    viewer.dataSources.add(ds);

    // Pin status lingkungan
    envPin = createPin();
    setPin(envPin, { level: "ok", title: "Lingkungan", value: "Memuat…", sub: "" });
    pointAboveGround(API.ENV_PIN.lon, API.ENV_PIN.lat, API.ENV_PIN.height)
      .then((pos) => { envPin.position = pos; });

    viewer.scene.preRender.addEventListener(updatePins);

    // Kontrol UI
    $("monRefresh").addEventListener("click", () => { startTimer(); refresh(); });
    $("toggle-indicators").addEventListener("change", (e) => {
      indicatorsOn = e.target.checked;
      ds.show = indicatorsOn;
      layerEl.style.display = indicatorsOn ? "" : "none";
    });

    startCountdown();
    startTimer();
    await refresh();            // pengambilan data pertama langsung saat start
  }

  return { init, refresh, getLatest: () => latest };
})();