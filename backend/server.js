const express = require("express");
const cors = require("cors");
const NodeCache = require("node-cache");

const app = express();
const PORT = process.env.PORT || 5000;

// Cache API responses for 10 minutes (600 seconds) to prevent rate limits
const cache = new NodeCache({ stdTTL: 600 });

app.use(cors());
app.use(express.json());

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "SafeRoute AI Backend" });
});

// 1. Live Weather Proxy + Cache (Open-Meteo)
app.get("/api/weather", async (req, res) => {
  const { lat, lon } = req.query;
  if (!lat || !lon) {
    return res.status(400).json({ error: "lat and lon are required" });
  }

  const cacheKey = `weather_${Number(lat).toFixed(2)}_${Number(lon).toFixed(2)}`;
  const cached = cache.get(cacheKey);
  if (cached) return res.json(cached);

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,wind_speed_10m,uv_index,weather_code` +
      `&hourly=temperature_2m,precipitation_probability` +
      `&forecast_days=1&timezone=auto`;

    const response = await fetch(url);
    if (!response.ok) throw new Error("Open-Meteo request failed");
    const data = await response.json();

    cache.set(cacheKey, data);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. OSM Emergency & Shade POIs Proxy + Cache (Overpass)
app.get("/api/osm", async (req, res) => {
  const { lat, lon } = req.query;
  if (!lat || !lon) {
    return res.status(400).json({ error: "lat and lon are required" });
  }

  const cacheKey = `osm_${Number(lat).toFixed(3)}_${Number(lon).toFixed(3)}`;
  const cached = cache.get(cacheKey);
  if (cached) return res.json(cached);

  const query = `
    [out:json][timeout:12];
    (
      node["amenity"="drinking_water"](around:1000,${lat},${lon});
      node["amenity"="hospital"](around:2000,${lat},${lon});
      way["amenity"="hospital"](around:2000,${lat},${lon});
      node["amenity"="police"](around:2000,${lat},${lon});
      way["amenity"="police"](around:2000,${lat},${lon});
      node["amenity"="pharmacy"](around:1500,${lat},${lon});
      node["amenity"="fuel"](around:2000,${lat},${lon});
      node["amenity"="charging_station"](around:2000,${lat},${lon});
      node["natural"="tree"](around:500,${lat},${lon});
      way["leisure"="park"](around:500,${lat},${lon});
      way["landuse"="forest"](around:500,${lat},${lon});
    );
    out center 140;
  `;

  try {
    const response = await fetch(
      `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`
    );
    if (!response.ok) throw new Error("Overpass API request failed");
    const data = await response.json();

    cache.set(cacheKey, data);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Route Comparison Proxy (OSRM)
app.post("/api/routes", async (req, res) => {
  const { start, end, mode = "foot" } = req.body;
  if (!start || !end) {
    return res.status(400).json({ error: "start and end [lat, lon] are required" });
  }

  const profile = mode === "car" ? "driving" : mode === "bike" ? "bike" : "foot";
  const url = `https://router.project-osrm.org/route/v1/${profile}/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson&alternatives=true&steps=true`;

  try {
    const response = await fetch(url);
    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`SafeRoute AI backend running on http://localhost:${PORT}`);
});