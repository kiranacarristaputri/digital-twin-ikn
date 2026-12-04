/* ============================================================
   layers.js — Layer vektor GeoJSON: Bangunan LOD1 (ekstrusi, label,
   klik atribut, pencarian), Tutupan Lahan, Jaringan Jalan, Kontur.

   Terhubung ke ui.js lewat event:
     ikn:layer-toggle, ikn:layer-opacity, ikn:search-select, ikn:card-close
   ============================================================ */

const Layers = (() => {
  const rad = Cesium.Math.toRadians;
  const deg = Cesium.Math.toDegrees;

  let ikn = null;
  let viewer = null;

  const sources = {};               // key ("bangunan", "tutupan", ...) -> GeoJsonDataSource
  const buildings = [];             // record bangunan (untuk pencarian)
  const entityToRecord = new Map(); // Entity (polygon & label) -> record
  const landcover = [];             // { material } untuk mengubah opacity
  let selected = null;

  /* ---------- Util ---------- */
  function color(css, fallback = Cesium.Color.GRAY) {
    return Cesium.Color.fromCssColorString(css) || fallback;
  }

  function stateOf(key) {
    return (typeof UI !== "undefined" && UI.getState(key)) || null;
  }

  /* ---------- Pemuatan GeoJSON ---------- */
  async function loadGeoJson(key, url, options) {
    try {
      const ds = await Cesium.GeoJsonDataSource.load(url, options);
      ds.name = key;
      await viewer.dataSources.add(ds);
      sources[key] = ds;
      return ds;
    } catch (err) {
      console.error(`[layers] Gagal memuat ${key} (${url}):`, err);
      return null;   // satu layer gagal tidak boleh menghentikan aplikasi
    }
  }

  /* ============================================================
     BANGUNAN LOD1
     ============================================================ */
  function styleBuildings(ds) {
    const t = Cesium.JulianDate.now();
    const cfg = CONFIG.BUILDING;
    const baseColor = color(cfg.COLOR);
    const labelBg = new Cesium.Color(0.06, 0.09, 0.16, 0.78);

    // slice() karena entity label ditambahkan ke koleksi yang sama saat iterasi
    ds.entities.values.slice().forEach((entity) => {
      if (!entity.polygon) return;

      const props = entity.properties ? entity.properties.getValue(t) : {};
      let tinggi = parseFloat(props.tinggi);
      if (!isFinite(tinggi) || tinggi <= 0) {
        console.warn(`[layers] Tinggi tidak valid pada ${props.id_objek || props.nama}; dipakai ${cfg.DEFAULT_HEIGHT} m`);
        tinggi = cfg.DEFAULT_HEIGHT;
      }

      // Titik pusat footprint (untuk label & koordinat kartu info)
      const hierarchy = entity.polygon.hierarchy.getValue(t);
      const center = Cesium.BoundingSphere.fromPoints(hierarchy.positions).center;
      const carto = Cesium.Cartographic.fromCartesian(center);
      const lat = deg(carto.latitude);
      const lon = deg(carto.longitude);

      // --- Ekstrusi: dasar menempel terrain, atap = tinggi (m) di atas permukaan terrain ---
      const poly = entity.polygon;
      poly.perPositionHeight = false;
      poly.heightReference = Cesium.HeightReference.CLAMP_TO_GROUND;
      poly.extrudedHeight = tinggi;
      poly.extrudedHeightReference = Cesium.HeightReference.RELATIVE_TO_GROUND;
      poly.material = baseColor;
      poly.outline = true;
      poly.outlineColor = baseColor.darken(0.35, new Cesium.Color());

      // --- Label nama melayang di atas bangunan (anti-numpuk) ---
      const nama = props.nama || props.id_objek || "Bangunan";
      const namaLower = nama.toLowerCase();
      const isClusterKecil = namaLower === "rumah" || namaLower.includes("rumah jabatan");
      const maxDist = isClusterKecil ? 160 : 420;

      const labelEntity = ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, tinggi + 2),
        label: {
          text: nama,
          font: "500 11px Inter, 'Segoe UI', sans-serif",
          fillColor: Cesium.Color.WHITE,
          showBackground: true,
          backgroundColor: labelBg,
          backgroundPadding: new Cesium.Cartesian2(5, 3),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          heightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
          // Gedung utama terlihat dari jarak sedang (420m), klaster rumah hanya saat zoom dekat (160m)
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, maxDist),
          // Mengecil secara halus seiring jarak kamera menjauh
          scaleByDistance: new Cesium.NearFarScalar(80, 1.0, maxDist, 0.45),
          // Label yang tertutup gedung di depannya tidak menembus layar
          disableDepthTestDistance: 0
        }
      });

      const record = {
        id_objek: props.id_objek,
        nama: props.nama,
        jenis_objek: props.jenis_objek,
        tinggi, lat, lon,
        sumber: props.sumber || cfg.DEFAULT_SOURCE,
        entity,
        labelEntity,
        baseColor
      };
      buildings.push(record);
      entityToRecord.set(entity, record);
      entityToRecord.set(labelEntity, record);
    });

    if (buildings.length < 15) {
      console.warn(`[layers] Hanya ${buildings.length} bangunan dimuat (minimum tugas: 15–20).`);
    }
    UI.setSearchIndex(buildings);
  }

  /* ---------- Seleksi & kartu info ---------- */
  function deselect() {
    if (selected) {
      selected.entity.polygon.material = selected.baseColor;
      selected = null;
    }
  }

  function select(record) {
    deselect();
    selected = record;
    record.entity.polygon.material = color(CONFIG.BUILDING.HIGHLIGHT).withAlpha(0.95);
    UI.showInfoCard({
      id_objek: record.id_objek,
      nama: record.nama,
      jenis_objek: record.jenis_objek,
      tinggi: record.tinggi,
      lat: record.lat,
      lon: record.lon,
      sumber: record.sumber
    });
  }

  function bindClick() {
    // Matikan zoom-ke-entity bawaan saat double click
    viewer.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click) => {
      // Saat alat ukur aktif, klik dipakai untuk pengukuran
      if (typeof Analysis !== "undefined" && Analysis.isActive()) return;

      const picked = viewer.scene.pick(click.position);
      const record = Cesium.defined(picked) ? entityToRecord.get(picked.id) : null;

      if (record) {
        select(record);
      } else {
        deselect();
        UI.hideInfoCard();
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  /* ---------- Pencarian: terbang ke bangunan terpilih ---------- */
  function flyToRecord(record) {
    // Pastikan layer bangunan menyala
    const st = stateOf("bangunan");
    if (st && !st.visible) {
      const toggle = document.getElementById("toggle-bangunan");
      if (toggle) { toggle.checked = true; toggle.dispatchEvent(new Event("change")); }
    }

    select(record);
    viewer.flyTo(record.entity, {
      duration: 2.5,
      offset: new Cesium.HeadingPitchRange(
        0, rad(-35), Math.max(150, record.tinggi * 4)
      )
    });
  }

  /* ============================================================
     TUTUPAN LAHAN (warna dari atribut `warna`)
     ============================================================ */
  function styleLandcover(ds) {
    const t = Cesium.JulianDate.now();
    const st = stateOf("tutupan");
    const alpha = st && st.opacity != null ? st.opacity : 0.6;

    ds.entities.values.forEach((entity) => {
      if (!entity.polygon) return;
      const props = entity.properties ? entity.properties.getValue(t) : {};
      const c = color(props.warna || "#9ca3af");

      // Satu ColorMaterialProperty per polygon → opacity bisa diubah murah lewat setValue
      const material = new Cesium.ColorMaterialProperty(c.withAlpha(alpha));
      entity.polygon.material = material;
      entity.polygon.outline = false;
      entity.polygon.classificationType = Cesium.ClassificationType.TERRAIN; // menempel terrain
      landcover.push({ material, color: c });
    });
  }

  function setLandcoverOpacity(alpha) {
    landcover.forEach((lc) => lc.material.color.setValue(lc.color.withAlpha(alpha)));
  }

  /* ============================================================
     GARIS: JALAN & KONTUR (menempel terrain)
     ============================================================ */
  function styleLines(ds, { css, width, alpha = 1, zIndex }) {
    const c = color(css).withAlpha(alpha);
    ds.entities.values.forEach((entity) => {
      if (!entity.polyline) return;
      entity.polyline.material = c;
      entity.polyline.width = width;
      entity.polyline.clampToGround = true;
      entity.polyline.zIndex = zIndex;
    });
  }

  /* ============================================================
     EVENT dari UI
     ============================================================ */
  function bindUiEvents() {
    document.addEventListener("ikn:layer-toggle", (e) => {
      const { key, visible } = e.detail;
      if (sources[key]) sources[key].show = visible;
      if (key === "bangunan" && !visible) {
        deselect();
        UI.hideInfoCard();
      }
    });

    document.addEventListener("ikn:layer-opacity", (e) => {
      if (e.detail.key === "tutupan") setLandcoverOpacity(e.detail.opacity);
    });

    document.addEventListener("ikn:search-select", (e) => {
      const record = e.detail.item;
      if (record && record.entity) flyToRecord(record);
    });

    document.addEventListener("ikn:card-close", deselect);
  }

  /* ============================================================
     INIT
     ============================================================ */
  async function init(iknRef) {
    ikn = iknRef;
    viewer = ikn.viewer;

    setLoading("Memuat data vektor GeoJSON…");

    // Dimuat paralel; urutan tampilan diatur lewat zIndex / jenis geometri
    const [dsTutupan, dsKontur, dsJalan, dsBangunan] = await Promise.all([
      loadGeoJson("tutupan", CONFIG.DATA.TUTUPAN, { clampToGround: true }),
      loadGeoJson("kontur",  CONFIG.DATA.KONTUR,  { clampToGround: true }),
      loadGeoJson("jalan",   CONFIG.DATA.JALAN,   { clampToGround: true }),
      // Bangunan TIDAK di-clamp otomatis: ekstrusi diatur manual di styleBuildings()
      loadGeoJson("bangunan", CONFIG.DATA.BANGUNAN, { clampToGround: false })
    ]);

    if (dsTutupan)  styleLandcover(dsTutupan);
    if (dsKontur)   styleLines(dsKontur, { css: CONFIG.STYLE.KONTUR_COLOR, width: 1, alpha: 0.6, zIndex: 1 });
    if (dsJalan)    styleLines(dsJalan,  { css: CONFIG.STYLE.JALAN_COLOR,  width: 3, zIndex: 2 });
    if (dsBangunan) styleBuildings(dsBangunan);

    // Terapkan kondisi awal toggle dari sidebar (kontur default mati, dst.)
    Object.keys(sources).forEach((key) => {
      const st = stateOf(key);
      if (st) sources[key].show = st.visible;
    });

    bindUiEvents();
    bindClick();

    console.info(`[layers] Bangunan: ${buildings.length}, polygon tutupan: ${landcover.length}`);
  }

  return { init, getBuildings: () => buildings };
})();