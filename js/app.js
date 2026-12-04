/* ============================================================
   app.js — Titik masuk aplikasi KIPP IKN Digital Twin
   Tanggung jawab: viewer, terrain DTM, layer raster Cesium ion,
   kamera awal, lalu menginisialisasi modul lain dengan urutan benar.

   Urutan wajib:
     1. viewer + terrain + raster  (IKN.layers terisi)
     2. UI.init(IKN)               (membuat checkbox layer di sidebar)
     3. Layers / Analysis / ApiDynamic (membutuhkan elemen dari UI & index.html)
   Kontrol layer (toggle & slider) sepenuhnya ditangani ui.js.
   ============================================================ */

// Referensi global untuk modul lain
const IKN = {
  viewer: null,
  layers: {},     // { ortho, hillshade, slope } -> ImageryLayer
  flyHome: null
};

/* ---------- Utilitas UI loading ---------- */
function setLoading(text, isError = false) {
  const overlay = document.getElementById("loadingOverlay");
  const label = document.getElementById("loadingText");
  if (label) label.textContent = text;
  if (overlay) {
    overlay.classList.toggle("error", isError);
    overlay.classList.remove("hidden");
  }
}
function hideLoading() {
  document.getElementById("loadingOverlay")?.classList.add("hidden");
}

/* ---------- 1. Membuat Viewer ---------- */
function createViewer() {
  Cesium.Ion.defaultAccessToken = CONFIG.ION_TOKEN;

  const viewer = new Cesium.Viewer("cesiumContainer", {
    baseLayer: false,              // tanpa basemap default; memakai orthophoto sendiri
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    infoBox: false,                // kartu info dibuat sendiri (UI.showInfoCard)
    selectionIndicator: false,
    shouldAnimate: true
  });

  viewer.scene.globe.depthTestAgainstTerrain = true;
  viewer.scene.globe.enableLighting = false;
  viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#0b1220");
  viewer.scene.skyAtmosphere.show = true;

  return viewer;
}

/* ---------- 2. Terrain DTM ---------- */
async function loadTerrain(viewer) {
  setLoading("Memuat terrain DTM…");
  viewer.terrainProvider = await Cesium.CesiumTerrainProvider.fromIonAssetId(
    CONFIG.ASSETS.DTM
  );
}

/* ---------- 3. Layer raster (Orthophoto, Hillshade, Slope) ---------- */
async function addIonImagery(viewer, assetId, defaults) {
  const provider = await Cesium.IonImageryProvider.fromAssetId(assetId);
  const layer = viewer.imageryLayers.addImageryProvider(provider);
  layer.show = defaults.show;
  layer.alpha = defaults.alpha;
  return layer;
}

async function loadRasterLayers(viewer) {
  const d = CONFIG.LAYER_DEFAULTS;

  // Urutan tumpukan: Orthophoto (dasar) → Hillshade → Slope
  setLoading("Memuat orthophoto…");
  IKN.layers.ortho = await addIonImagery(viewer, CONFIG.ASSETS.ORTHO, d.ortho);

  setLoading("Memuat hillshade…");
  IKN.layers.hillshade = await addIonImagery(viewer, CONFIG.ASSETS.HILLSHADE, d.hillshade);

  setLoading("Memuat slope…");
  IKN.layers.slope = await addIonImagery(viewer, CONFIG.ASSETS.SLOPE, d.slope);
}

/* ---------- 4. Kamera awal (3D miring) ---------- */
async function getHomeCenter(viewer) {
  const { lat, lon } = CONFIG.HOME;
  let height = 0;
  try {
    const carto = [Cesium.Cartographic.fromDegrees(lon, lat)];
    const sampled = await Cesium.sampleTerrainMostDetailed(viewer.terrainProvider, carto);
    height = sampled[0].height || 0;
  } catch (e) {
    console.warn("Gagal sampling terrain, memakai tinggi 0:", e);
  }
  return Cesium.Cartesian3.fromDegrees(lon, lat, height);
}

async function flyHome(viewer, instant = false) {
  const center = await getHomeCenter(viewer);
  const h = CONFIG.HOME;
  const offset = new Cesium.HeadingPitchRange(
    Cesium.Math.toRadians(h.heading),
    Cesium.Math.toRadians(h.pitch),
    h.range
  );

  if (instant) {
    viewer.camera.lookAt(center, offset);
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); // lepas kunci agar bebas orbit/pan
  } else {
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 1), {
      offset,
      duration: CONFIG.FLY_DURATION
    });
  }
}

/* ---------- 5. Status bar koordinat kamera ---------- */
function bindStatusBar(viewer) {
  const el = document.getElementById("statusCoord");
  if (!el) return;
  viewer.camera.percentageChanged = 0.01;
  viewer.camera.changed.addEventListener(() => {
    const c = viewer.camera.positionCartographic;
    el.textContent =
      `Kamera: ${Cesium.Math.toDegrees(c.latitude).toFixed(4)}°, ` +
      `${Cesium.Math.toDegrees(c.longitude).toFixed(4)}° · ` +
      `alt ${c.height.toFixed(0)} m`;
  });
}

/* ---------- Inisialisasi modul yang aman ----------
   Satu modul yang error tidak boleh membuat seluruh aplikasi berhenti. */
async function safeInit(name, fn) {
  try {
    await fn();
  } catch (err) {
    console.error(`[app] Modul "${name}" gagal diinisialisasi:`, err);
  }
}

/* ---------- Titik masuk ---------- */
async function init() {
  try {
    if (CONFIG.ION_TOKEN.includes("ISI_TOKEN")) {
      throw new Error("Token Cesium ion belum diisi di js/config.js");
    }

    IKN.viewer = createViewer();
    await loadTerrain(IKN.viewer);
    await loadRasterLayers(IKN.viewer);

    IKN.flyHome = flyHome;
    UI.init(IKN);                 // sidebar, pencarian, legenda, kartu info
    await Layers.init(IKN);       // GeoJSON: bangunan, tutupan, jalan, kontur
    Analysis.init(IKN);           // alat pengukuran
    ApiDynamic.init(IKN);         // data real-time (sengaja tidak di-await agar peta tampil dulu)
    bindStatusBar(IKN.viewer);

    await flyHome(IKN.viewer, true);
    hideLoading();
  } catch (err) {
    console.error(err);
    setLoading("Gagal memuat: " + err.message, true);
  }
}

init();