/* ============================================================
   analysis.js — Alat pengukuran interaktif:
   jarak 3D, jarak horizontal, dan selisih elevasi (ΔZ) antar titik.

   Cara pakai: aktifkan toggle "Pengukuran" → klik 2 titik atau lebih
   → klik kanan / Esc / tombol "Selesai" untuk mengakhiri garis.
   Titik diambil dari permukaan yang terlihat (terrain atau atap bangunan).
   Selain Z tiap titik, ditampilkan juga tinggi titik di atas permukaan DTM.
   ============================================================ */

const Analysis = (() => {
  let viewer = null;
  let handler = null;
  let ds = null;                 // CustomDataSource penampung entity ukur

  let active = false;
  let finished = false;
  let points = [];               // { cartesian, carto, aboveDtm }
  let cursorPos = null;          // posisi kursor untuk garis "karet"
  let movePending = false;

  const $ = (id) => document.getElementById(id);

  /* ---------- Format ---------- */
  const nf = (v, d = 2) =>
    Number(v).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (v, d = 2) => (v >= 0 ? "+" : "−") + nf(Math.abs(v), d);

  /* ---------- Picking posisi 3D ---------- */
  function pickPoint(windowPos) {
    const scene = viewer.scene;
    let c;
    if (scene.pickPositionSupported) c = scene.pickPosition(windowPos);
    if (!Cesium.defined(c)) {
      const ray = viewer.camera.getPickRay(windowPos);
      c = scene.globe.pick(ray, scene);   // cadangan: permukaan terrain (DTM)
    }
    return c;
  }

  /* ---------- Perhitungan ---------- */
  function segmentStats(a, b) {
    const d3 = Cesium.Cartesian3.distance(a.cartesian, b.cartesian);
    const dz = b.carto.height - a.carto.height;
    const dh = Math.sqrt(Math.max(0, d3 * d3 - dz * dz));   // komponen horizontal
    return { d3, dh, dz };
  }

  /* ---------- Entity visual ---------- */
  function initEntities() {
    // Garis utama (lurus 3D, terlihat juga di balik terrain)
    ds.entities.add({
      polyline: {
        positions: new Cesium.CallbackProperty(() => points.map((p) => p.cartesian), false),
        width: 3,
        arcType: Cesium.ArcType.NONE,
        material: Cesium.Color.fromCssColorString("#38bdf8"),
        depthFailMaterial: Cesium.Color.fromCssColorString("#38bdf8").withAlpha(0.5)
      }
    });

    // Garis "karet" dari titik terakhir ke kursor
    ds.entities.add({
      polyline: {
        positions: new Cesium.CallbackProperty(() => {
          if (!active || finished || !cursorPos || points.length === 0) return [];
          return [points[points.length - 1].cartesian, cursorPos];
        }, false),
        width: 2,
        arcType: Cesium.ArcType.NONE,
        material: new Cesium.PolylineDashMaterialProperty({
          color: Cesium.Color.WHITE.withAlpha(0.8), dashLength: 12
        })
      }
    });
  }

  function addPointEntity(p, index) {
    ds.entities.add({
      position: p.cartesian,
      point: {
        pixelSize: 10,
        color: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.fromCssColorString("#38bdf8"),
        outlineWidth: 3,
        disableDepthTestDistance: Number.POSITIVE_INFINITY
      },
      label: {
        text: String(index + 1),
        font: "600 12px Inter, sans-serif",
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: new Cesium.Color(0.06, 0.09, 0.16, 0.85),
        pixelOffset: new Cesium.Cartesian2(0, -18),
        disableDepthTestDistance: Number.POSITIVE_INFINITY
      }
    });
  }

  function addSegmentLabel(a, b) {
    const s = segmentStats(a, b);
    const mid = Cesium.Cartesian3.midpoint(a.cartesian, b.cartesian, new Cesium.Cartesian3());
    ds.entities.add({
      position: mid,
      label: {
        text: `${nf(s.d3, 1)} m · ΔZ ${signed(s.dz, 1)} m`,
        font: "600 13px Inter, sans-serif",
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: new Cesium.Color(0.06, 0.09, 0.16, 0.85),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -8),
        disableDepthTestDistance: Number.POSITIVE_INFINITY
      }
    });
  }

  /* ---------- Panel hasil ---------- */
  function render() {
    const summary = $("measureSummary");
    const list = $("measureList");

    if (points.length === 0) {
      summary.innerHTML = "";
      list.innerHTML = "";
      return;
    }

    let total3d = 0, totalH = 0;
    const rows = [];

    points.forEach((p, i) => {
      const above = p.aboveDtm == null ? "…" : `${signed(p.aboveDtm, 1)} m dari DTM`;
      rows.push(`<li><b>Titik ${i + 1}</b><span>Z ${nf(p.carto.height, 1)} m · ${above}</span></li>`);

      if (i > 0) {
        const s = segmentStats(points[i - 1], p);
        total3d += s.d3; totalH += s.dh;
        rows.push(
          `<li class="seg"><b>${i} → ${i + 1}</b>` +
          `<span>3D ${nf(s.d3)} m · Horizontal ${nf(s.dh)} m · ΔZ ${signed(s.dz)} m</span></li>`
        );
      }
    });

    if (points.length >= 2) {
      const dzTotal = points[points.length - 1].carto.height - points[0].carto.height;
      summary.innerHTML =
        `<div class="m-row"><span>Total jarak 3D</span><b>${nf(total3d)} m</b></div>` +
        `<div class="m-row"><span>Total horizontal</span><b>${nf(totalH)} m</b></div>` +
        `<div class="m-row"><span>ΔZ (awal → akhir)</span><b>${signed(dzTotal)} m</b></div>`;
    } else {
      summary.innerHTML = `<div class="m-row"><span>Klik titik kedua untuk mulai menghitung</span></div>`;
    }
    list.innerHTML = rows.join("");
  }

  /* ---------- Aksi ---------- */
  async function addPoint(cartesian) {
    const carto = Cesium.Cartographic.fromCartesian(cartesian);
    const p = { cartesian, carto, aboveDtm: null };
    points.push(p);
    addPointEntity(p, points.length - 1);
    if (points.length >= 2) addSegmentLabel(points[points.length - 2], p);
    render();

    // Tinggi titik di atas permukaan DTM (0 jika di tanah, >0 jika di atap bangunan)
    try {
      const sampled = await Cesium.sampleTerrainMostDetailed(
        viewer.terrainProvider, [Cesium.Cartographic.clone(carto)]);
      p.aboveDtm = carto.height - sampled[0].height;
    } catch (e) {
      console.warn("[analysis] Sampling DTM gagal:", e);
      p.aboveDtm = null;
    }
    render();
  }

  function finish() {
    if (!active || points.length === 0) return;
    finished = true;
    cursorPos = null;
  }

  function reset() {
    points = [];
    cursorPos = null;
    finished = false;
    // Sisakan 2 entity pertama (garis utama & garis karet)
    const keep = ds.entities.values.slice(0, 2);
    ds.entities.removeAll();
    keep.forEach((e) => ds.entities.add(e));
    render();
  }

  function setActive(on) {
    active = on;
    viewer.canvas.style.cursor = on ? "crosshair" : "";
    $("measurePanel").classList.toggle("hidden", !on);
    if (!on) reset();
  }

  /* ---------- Event input ---------- */
  function bindInput() {
    handler = new Cesium.ScreenSpaceEventHandler(viewer.canvas);

    handler.setInputAction((click) => {
      if (!active) return;
      const c = pickPoint(click.position);
      if (!Cesium.defined(c)) return;
      if (finished) reset();          // klik setelah "selesai" = mulai pengukuran baru
      addPoint(c);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    handler.setInputAction(() => finish(), Cesium.ScreenSpaceEventType.RIGHT_CLICK);

    handler.setInputAction((move) => {
      if (!active || finished || points.length === 0 || movePending) return;
      movePending = true;
      requestAnimationFrame(() => {          // throttle: 1 picking per frame
        const c = pickPoint(move.endPosition);
        if (Cesium.defined(c)) cursorPos = c;
        movePending = false;
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    document.addEventListener("keydown", (e) => { if (e.key === "Escape") finish(); });

    $("toggle-measure").addEventListener("change", (e) => setActive(e.target.checked));
    $("measureFinish").addEventListener("click", finish);
    $("measureReset").addEventListener("click", reset);
  }

  /* ---------- Init ---------- */
  function init(iknRef) {
    viewer = iknRef.viewer;
    ds = new Cesium.CustomDataSource("pengukuran");
    viewer.dataSources.add(ds);
    initEntities();
    bindInput();
  }

  return { init, isActive: () => active, setActive, reset };
})();