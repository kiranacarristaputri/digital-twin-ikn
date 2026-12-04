/* ============================================================
   config.js — Konfigurasi global aplikasi KIPP IKN Digital Twin
   Dimuat sebelum app.js. Semua nilai yang sering diubah ada di sini.
   ============================================================ */

const CONFIG = {
  // Token akses Cesium ion (ganti dengan token milik Anda)
  // PERINGATAN: jika repo publik di GitHub Pages, batasi token di dashboard
  // Cesium ion (Allowed URLs) dan hanya beri izin "assets:read".
  ION_TOKEN: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IjRpVE05N3ZaN01odkhZaHMiLCJqdGkiOiIzMWRiNGQ4Zi01ZWNlLTRhN2QtYmVjOS0xY2VhZjRkOGYzZDYiLCJpZCI6NTQxNjI5LCJpc3MiOiJodHRwczovL2FwaS5jZXNpdW0uY29tIiwiYXVkIjoidW5kZWZpbmVkX2RlZmF1bHQiLCJpYXQiOjE3OTM2OTY5NTh9.q4eBsRBJSXYgBqk2cOq2jcE4Wxq_tJC0vuGD8iKQ_eA",

  // Asset ID di Cesium ion
  ASSETS: {
    DTM: 6215565,        // Terrain 3D (DTM)
    ORTHO: 6215943,      // Orthophoto
    SLOPE: 6216065,      // Kemiringan lereng
    HILLSHADE: 6216040   // Bayangan medan
  },

  // Pengaturan awal layer raster
  LAYER_DEFAULTS: {
    ortho:     { show: true,  alpha: 1.0 },
    hillshade: { show: false, alpha: 0.6 },
    slope:     { show: false, alpha: 0.6 }
  },

  // Kamera awal: KIPP IKN
  HOME: {
    lat: -0.9738,
    lon: 116.6998,
    range: 1200,     // jarak kamera dari titik pusat (meter)
    heading: 0,      // derajat (0 = menghadap utara)
    pitch: -35       // derajat (negatif = menunduk, miring 3D)
  },

  FLY_DURATION: 3,
    // Lokasi dataset vektor (wajib CRS EPSG:4326)
  DATA: {
    BANGUNAN: "data/geojson/bangunan_lod1.geojson",
    KONTUR:   "data/geojson/kontur.geojson",
    JALAN:    "data/geojson/jalan.geojson",
    TUTUPAN:  "data/geojson/tutupan_lahan.geojson"
  },

  // Gaya bangunan LOD1
  BUILDING: {
    DEFAULT_HEIGHT: 3,                 // m, dipakai jika atribut tinggi kosong/tidak valid
    DEFAULT_SOURCE: "Hasil olahan point cloud & orthophoto (LOD1)",
    COLOR: "#b08968",
    HIGHLIGHT: "#38bdf8",
    LABEL_MAX_DISTANCE: 2500           // m, label hanya tampil jika kamera lebih dekat dari ini
  },

  // Gaya garis
  STYLE: {
    JALAN_COLOR: "#f59e0b",
    KONTUR_COLOR: "#e2e8f0"
  },   // detik, durasi animasi terbang kamera
    // Integrasi data dinamis (API real-time)
  API: {
    REFRESH_MS: 5 * 60 * 1000,      // auto-update tiap 5 menit
    TIMEOUT_MS: 10000,              // batas waktu tiap request

    // Koordinat acuan cuaca & kualitas udara
    LAT: -0.9738,
    LON: 116.6998,

    // API 1: Open-Meteo (tanpa API key)
    OPEN_METEO_WEATHER: "https://api.open-meteo.com/v1/forecast",
    OPEN_METEO_AIR: "https://air-quality-api.open-meteo.com/v1/air-quality",

    // API 2: TomTom Traffic Flow (flowSegmentData)
    // PERINGATAN: key terlihat di sisi klien. Jika repo publik, jangan commit key ini
    // (pakai file config terpisah yang di-.gitignore) dan batasi key di dashboard TomTom.
    TOMTOM_KEY: "SP3AR0qfFd0dJlfXiai9iTGWPq3q0B7o",
    TOMTOM_FLOW_URL: "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute",
    TOMTOM_ZOOM: 15,                // makin besar → ruas jalan kecil ikut terdeteksi

    // Titik pantau lalu lintas. TomTom otomatis memilih ruas jalan TERDEKAT dari titik ini.
    // KOORDINAT INI PERKIRAAN: ganti dengan titik di atas jalan sebenarnya.
    TRAFFIC_POINTS: [
      { id: "t1", name: "KIPP – Pusat",       lat: -0.9738, lon: 116.6998 },
      { id: "t2", name: "KIPP – Timur Laut",  lat: -0.9700, lon: 116.7015 },
      { id: "t3", name: "KIPP – Barat Daya",  lat: -0.9770, lon: 116.6960 }
    ],

    // Pin status lingkungan di peta 3D
    ENV_PIN: { lat: -0.9738, lon: 116.6998, height: 120 },   // tinggi di atas terrain (m)
    PIN_MAX_DISTANCE: 8000,                                   // pin disembunyikan jika kamera lebih jauh (m)

    // Ambang status (sesuaikan untuk laporan)
    THRESHOLDS: {
      PM25: { warn: 12,  bad: 55.4 },   // µg/m³
      TEMP: { warn: 32,  bad: 35 },     // °C
      RAIN: { warn: 1,   bad: 5 },      // mm
      WIND: { warn: 25,  bad: 40 },     // km/h
      TRAFFIC: { ok: 0.8, warn: 0.5 }   // rasio kecepatan aktual / free-flow
    }
  }
};