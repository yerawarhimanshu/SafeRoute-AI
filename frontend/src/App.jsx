import { useState, useEffect, useRef } from "react";
import {
  MapPin,
  Search,
  Navigation,
  ThermometerSun,
  CloudRain,
  ShieldCheck,
  LocateFixed,
  Car,
  Bike,
  Footprints,
  Hospital,
  Siren,
  Play,
  Square,
  Volume2,
  VolumeX,
  PhoneCall,
  Share2
} from "lucide-react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  CircleMarker,
  useMap
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";
const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:5000/api";

function MapController({ center, bounds, isTrackingTrip }) {
  const map = useMap();
  const lastBoundsRef = useRef(null);
  const lastCenterRef = useRef(null);

  useEffect(() => {
    if (bounds && bounds.length >= 2) {
      const key = JSON.stringify(bounds);
      if (lastBoundsRef.current !== key) {
        lastBoundsRef.current = key;
        lastCenterRef.current = null;
        map.fitBounds(bounds, { padding: [50, 50] });
      }
      return;
    }

    if (center) {
      const key = `${center[0].toFixed(5)},${center[1].toFixed(5)}`;
      if (lastCenterRef.current !== key) {
        lastCenterRef.current = key;
        lastBoundsRef.current = null;
        if (isTrackingTrip) {
          map.panTo(center, { animate: true, duration: 0.6 });
        } else {
          map.flyTo(center, 15, { duration: 1.0 });
        }
      }
    }
  }, [center, bounds, isTrackingTrip, map]);

  return null;
}

// Distance in meters between two [lat, lon] points
function getDistanceMeters([lat1, lon1], [lat2, lon2]) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Simple Sun-Side & Shade Advisor based on route bearing and time of day
function getShadeAdvice(start, end) {
  if (!start || !end) return null;
  const hour = new Date().getHours();
  if (hour < 6 || hour >= 18) return "Low sun / evening — minimal direct sun exposure.";

  const toRad = (v) => (v * Math.PI) / 180;
  const toDeg = (v) => (v * 180) / Math.PI;
  const dLon = toRad(end[1] - start[1]);
  const lat1 = toRad(start[0]);
  const lat2 = toRad(end[0]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;

  const sunAzimuth = hour < 12 ? 100 : hour < 15 ? 180 : 260;
  const diff = ((sunAzimuth - bearing + 540) % 360) - 180;

  if (Math.abs(diff) < 35) return "Sun is mostly ahead — wear sunglasses/cap.";
  if (Math.abs(diff) > 145) return "Sun is mostly behind you.";
  return diff > 0
    ? "Sun is on your right — left side generally has better shade."
    : "Sun is on your left — right side generally has better shade.";
}

// Find coolest & driest 3-hour window from Open-Meteo forecast
function getBestTimeToLeave(forecast) {
  if (!forecast || forecast.length === 0) return null;
  return forecast.reduce((best, slot) => {
    const score = (slot.temp ?? 30) + (slot.rainProb ?? 0) * 0.25;
    const bestScore = (best.temp ?? 30) + (best.rainProb ?? 0) * 0.25;
    return score < bestScore ? slot : best;
  }, forecast[0]);
}

// Built-in browser Voice Alert helper (zero API keys)
function speakAlert(text, enabled) {
  if (!enabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1;
    utter.pitch = 1;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on restricted browsers
  }
}

// 1. Geocode place name or "lat, lon"
async function geocodePlace(query) {
  const trimmed = query.trim();
  const coordMatch = trimmed.match(/^(-?\d+(\.\d+)?)\s*,\s*(-?\d+(\.\d+)?)$/);
  if (coordMatch) {
    return [parseFloat(coordMatch[1]), parseFloat(coordMatch[3])];
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Geocoding service unavailable.");
  const data = await res.json();

  if (!data || data.length === 0) {
    throw new Error(`Could not find location: "${trimmed}"`);
  }

  return [parseFloat(data[0].lat), parseFloat(data[0].lon)];
}

// 2. Fetch real routes + alternatives + turn-by-turn steps from OSRM
async function fetchRoutesByMode(start, end, mode = "foot") {
  const profile = mode === "car" ? "driving" : mode === "bike" ? "bike" : "foot";
  const url = `https://router.project-osrm.org/route/v1/${profile}/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson&alternatives=true&steps=true`;
  const res = await fetch(url);
  const data = await res.json();

  if (data.code !== "Ok" || !data.routes || data.routes.length === 0) {
    throw new Error("Could not calculate a route between these points.");
  }

  return data.routes.slice(0, 2).map((route, index) => {
    const path = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    const midPoint = path[Math.floor(path.length / 2)] || start;
    const distanceKmNum = route.distance / 1000;
    const durationMin = Math.max(1, Math.round(route.duration / 60));

    const steps = (route.legs?.[0]?.steps || [])
      .filter((s) => s.distance > 0 || s.maneuver?.type === "arrive")
      .map((s) => {
        const type = s.maneuver?.type || "continue";
        const mod = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : "";
        const street = s.name ? ` onto ${s.name}` : "";
        const text =
          type === "arrive"
            ? "Arrive at destination"
            : `${type.charAt(0).toUpperCase() + type.slice(1)}${mod}${street}`;
        return {
          instruction: text,
          distanceM: Math.round(s.distance)
        };
      });

    const co2SavedKg =
      mode === "car" ? "0.00" : (distanceKmNum * 0.18).toFixed(2);
    const calories =
      mode === "foot"
        ? Math.round(distanceKmNum * 55)
        : mode === "bike"
          ? Math.round(distanceKmNum * 30)
          : 0;

    return {
      id: index,
      label: index === 0 ? "Route A (Primary)" : "Route B (Alternative)",
      mode,
      path,
      midPoint,
      steps,
      distanceKm: distanceKmNum.toFixed(2),
      durationMin,
      co2SavedKg,
      calories,
      shadeAdvice: getShadeAdvice(start, end)
    };
  });
}

// 3. Fetch live weather, UV, rain, and 24-hour forecast from Open-Meteo
async function fetchLiveWeather([lat, lon]) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,wind_speed_10m,uv_index,weather_code` +
    `&hourly=temperature_2m,precipitation_probability` +
    `&forecast_days=1&timezone=auto`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to fetch live weather.");
  const data = await res.json();

  const temp = data.current.temperature_2m;
  const feelsLike = data.current.apparent_temperature;
  const humidity = data.current.relative_humidity_2m;
  const windSpeed = data.current.wind_speed_10m;
  const uvIndex = data.current.uv_index ?? 0;
  const precipitation = data.current.precipitation;
  const rain = data.current.rain;
  const rainProb = data.hourly?.precipitation_probability?.[0] ?? 0;

  let heatRisk = "Low";
  if (feelsLike >= 38 || uvIndex >= 8) heatRisk = "High";
  else if (feelsLike >= 30 || uvIndex >= 6) heatRisk = "Moderate";

  let floodRisk = "Low";
  if (precipitation >= 10 || rainProb >= 80) floodRisk = "High";
  else if (precipitation >= 2 || rainProb >= 45) floodRisk = "Moderate";

  const times = data.hourly?.time || [];
  const temps = data.hourly?.temperature_2m || [];
  const probs = data.hourly?.precipitation_probability || [];
  const forecast = [];
  for (let i = 0; i < times.length; i += 3) {
    forecast.push({
      time: times[i].slice(11, 16),
      temp: temps[i],
      rainProb: probs[i] ?? 0
    });
  }

  return {
    temp,
    feelsLike,
    humidity,
    windSpeed,
    uvIndex,
    precipitation,
    rain,
    rainProb,
    heatRisk,
    floodRisk,
    forecast
  };
}

// 4. Fetch green coverage, drinking water, hospitals, police, pharmacies & fuel/EV from Overpass
async function fetchOSMData([lat, lon]) {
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
  const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`;

  try {
    const res = await fetch(url);
    if (!res.ok) {
      return {
        waterPoints: [],
        hospitals: [],
        policeStations: [],
        pharmacies: [],
        fuelStops: [],
        greenCount: 0
      };
    }
    const data = await res.json();

    const waterPoints = [];
    const hospitals = [];
    const policeStations = [];
    const pharmacies = [];
    const fuelStops = [];
    let greenCount = 0;

    for (const el of data.elements || []) {
      const pointLat = el.lat ?? el.center?.lat;
      const pointLon = el.lon ?? el.center?.lon;
      const amenity = el.tags?.amenity;

      if (amenity === "drinking_water" && pointLat && pointLon) {
        waterPoints.push({
          id: el.id,
          lat: pointLat,
          lon: pointLon,
          name: el.tags.name || "Drinking Water Point"
        });
      } else if (amenity === "hospital" && pointLat && pointLon) {
        hospitals.push({
          id: el.id,
          lat: pointLat,
          lon: pointLon,
          name: el.tags.name || "Hospital / Medical Center"
        });
      } else if (amenity === "police" && pointLat && pointLon) {
        policeStations.push({
          id: el.id,
          lat: pointLat,
          lon: pointLon,
          name: el.tags.name || "Police Station"
        });
      } else if (amenity === "pharmacy" && pointLat && pointLon) {
        pharmacies.push({
          id: el.id,
          lat: pointLat,
          lon: pointLon,
          name: el.tags.name || "Pharmacy / Medical Store"
        });
      } else if (
        (amenity === "fuel" || amenity === "charging_station") &&
        pointLat &&
        pointLon
      ) {
        fuelStops.push({
          id: el.id,
          lat: pointLat,
          lon: pointLon,
          type: amenity === "charging_station" ? "EV Charging" : "Fuel Station",
          name:
            el.tags.name ||
            (amenity === "charging_station" ? "EV Charging Station" : "Petrol / Fuel Pump")
        });
      } else {
        greenCount += 1;
      }
    }

    return { waterPoints, hospitals, policeStations, pharmacies, fuelStops, greenCount };
  } catch (err) {
    console.warn("Overpass API fallback used:", err);
    return {
      waterPoints: [],
      hospitals: [],
      policeStations: [],
      pharmacies: [],
      fuelStops: [],
      greenCount: 0
    };
  }
}

// 5. Generate live safety alerts & recommendations
function generateSafetyAlerts(
  weather,
  greenCount,
  waterCount,
  hospitalCount,
  policeCount,
  pharmacyCount
) {
  if (!weather) return [];

  const alerts = [];

  if (weather.heatRisk === "High") {
    alerts.push({
      level: "danger",
      title: "High Heat Advisory",
      message: `Feels like ${weather.feelsLike}°C with UV ${weather.uvIndex}. Carry water and prefer shaded or covered routes.`
    });
  } else if (weather.heatRisk === "Moderate") {
    alerts.push({
      level: "warning",
      title: "Moderate Heat Notice",
      message: `Feels like ${weather.feelsLike}°C with UV ${weather.uvIndex}. Stay hydrated and take breaks if needed.`
    });
  }

  if (weather.floodRisk === "High") {
    alerts.push({
      level: "danger",
      title: "Flood / Waterlogging Risk",
      message: `Active precipitation (${weather.precipitation} mm) and ${weather.rainProb}% rain probability. Avoid low-lying roads and underpasses.`
    });
  } else if (weather.floodRisk === "Moderate") {
    alerts.push({
      level: "warning",
      title: "Rain Watch",
      message: `${weather.rainProb}% chance of rain (${weather.precipitation} mm now). Watch for wet roads and reduced visibility.`
    });
  }

  if (hospitalCount > 0 || policeCount > 0 || pharmacyCount > 0) {
    alerts.push({
      level: "safe",
      title: "Emergency & Pit-Stop Support",
      message: `${hospitalCount} hospital(s), ${policeCount} police station(s), and ${pharmacyCount} pharmacy/pharmacies mapped nearby.`
    });
  }

  if (greenCount !== null && greenCount < 5) {
    alerts.push({
      level: "info",
      title: "Limited Shade Coverage",
      message: `Only ${greenCount} trees/parks mapped within 500 m. Direct sun exposure may be higher here.`
    });
  }

  if (waterCount === 0) {
    alerts.push({
      level: "info",
      title: "No Mapped Water Points Nearby",
      message: "No OSM drinking water taps found within 1 km. Carry water with you."
    });
  }

  if (alerts.length === 0) {
    alerts.push({
      level: "safe",
      title: "Conditions Look Favorable",
      message: `Low heat and rain risk (${weather.temp}°C, ${weather.rainProb}% rain chance) with favorable travel conditions.`
    });
  }

  return alerts;
}

const TILE_URLS = {
  street: {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors"
  },
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: "&copy; OpenStreetMap &copy; CARTO"
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri"
  }
};

function App() {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [travelMode, setTravelMode] = useState("foot");
  const [mapLayer, setMapLayer] = useState("street");
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const [savedRoutes, setSavedRoutes] = useState(() => {
    try {
      const raw = localStorage.getItem("saferoute_favorites");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem("saferoute_favorites", JSON.stringify(savedRoutes));
  }, [savedRoutes]);

  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [weatherPlace, setWeatherPlace] = useState("");
  const [weatherLocation, setWeatherLocation] = useState("Pune");

  const [mapCenter, setMapCenter] = useState([18.5204, 73.8567]);
  const [userPosition, setUserPosition] = useState(null);
  const [originCoords, setOriginCoords] = useState(null);
  const [destCoords, setDestCoords] = useState(null);
  const [weatherPin, setWeatherPin] = useState(null);
  const [routes, setRoutes] = useState([]);
  const [selectedRouteId, setSelectedRouteId] = useState(0);
  const [mapBounds, setMapBounds] = useState(null);

  const [weather, setWeather] = useState(null);
  const [greenCount, setGreenCount] = useState(null);
  const [waterPoints, setWaterPoints] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [policeStations, setPoliceStations] = useState([]);
  const [pharmacies, setPharmacies] = useState([]);
  const [fuelStops, setFuelStops] = useState([]);

  // Live Trip GPS navigation & simulation state
  const [isTrackingTrip, setIsTrackingTrip] = useState(false);
  const [tripStatus, setTripStatus] = useState("");
  const [liveSpeedKmh, setLiveSpeedKmh] = useState("0.0");
  const [nextTurnText, setNextTurnText] = useState("");
  const [remainingDistM, setRemainingDistM] = useState(null);
  const [liveTrail, setLiveTrail] = useState([]);
  const [isSimulating, setIsSimulating] = useState(false);
  const watchIdRef = useRef(null);
  const simTimerRef = useRef(null);
  const lastFetchedCoordsRef = useRef(null);

  const [locating, setLocating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [checkingWeather, setCheckingWeather] = useState(false);

  const handleSwapLocations = () => {
    const temp = origin;
    setOrigin(destination);
    setDestination(temp);
  };

  const getArrivalTime = (durationMin) => {
    const eta = new Date(Date.now() + durationMin * 60000);
    return eta.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const handleShareRoute = async () => {
    if (!origin.trim() || !destination.trim()) {
      alert("Enter a route first to share it.");
      return;
    }
    const text = `SafeRoute AI (${travelMode.toUpperCase()}): ${origin} → ${destination}`;
    try {
      await navigator.clipboard.writeText(text);
      alert("Route copied to clipboard!");
    } catch {
      alert(text);
    }
  };

  const handleWhatsAppCheckIn = () => {
    const coords = userPosition || originCoords || mapCenter;
    const mapsLink = `https://maps.google.com/?q=${coords[0]},${coords[1]}`;
    const active = routes.find((r) => r.id === selectedRouteId) || routes[0];
    const msg = active
      ? `SafeRoute AI Check-In: Traveling from ${origin} to ${destination} by ${travelMode}. ETA ~${getArrivalTime(active.durationMin)}. Live location: ${mapsLink}`
      : `SafeRoute AI SOS / Check-In: My current location is ${mapsLink}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  };

  const handleCopyGPS = async () => {
    const coords = userPosition || originCoords || mapCenter;
    const text = `https://maps.google.com/?q=${coords[0]},${coords[1]}`;
    try {
      await navigator.clipboard.writeText(text);
      alert("Live Google Maps GPS link copied!");
    } catch {
      alert(text);
    }
  };

  const handleSaveFavorite = () => {
    if (!origin.trim() || !destination.trim()) {
      alert("Enter both a starting location and a destination before saving.");
      return;
    }
    const entry = {
      id: Date.now(),
      origin: origin.trim(),
      destination: destination.trim(),
      mode: travelMode
    };
    const alreadyExists = savedRoutes.some(
      (item) =>
        item.origin.toLowerCase() === entry.origin.toLowerCase() &&
        item.destination.toLowerCase() === entry.destination.toLowerCase()
    );
    if (alreadyExists) {
      alert("This route is already saved.");
      return;
    }
    setSavedRoutes([entry, ...savedRoutes].slice(0, 6));
  };

  const handleRemoveFavorite = (id) => {
    setSavedRoutes(savedRoutes.filter((item) => item.id !== id));
  };

  const loadEnvironmentForCoords = async (coords) => {
    try {
      const [w, osm] = await Promise.all([
        fetchLiveWeather(coords),
        fetchOSMData(coords)
      ]);
      setWeather(w);
      setGreenCount(osm.greenCount);
      setWaterPoints(osm.waterPoints);
      setHospitals(osm.hospitals);
      setPoliceStations(osm.policeStations);
      setPharmacies(osm.pharmacies);
      setFuelStops(osm.fuelStops);
      lastFetchedCoordsRef.current = coords;
      return { w, osm };
    } catch (err) {
      console.error("Environmental fetch error:", err);
      return null;
    }
  };

  const stopAllTracking = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setIsTrackingTrip(false);
    setIsSimulating(false);
    setTripStatus("");
    setLiveSpeedKmh("0.0");
    setNextTurnText("");
    setRemainingDistM(null);
    setLiveTrail([]);
  };

  useEffect(() => {
    loadEnvironmentForCoords([18.5204, 73.8567]);
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
      }
    };
  }, []);

  const handleToggleLiveTrip = () => {
    if (isTrackingTrip) {
      stopAllTracking();
      speakAlert("Live navigation stopped.", voiceEnabled);
      return;
    }

    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }

    setIsTrackingTrip(true);
    setTripStatus("Starting live GPS navigation...");
    speakAlert("Live navigation started.", voiceEnabled);

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (position) => {
        const { latitude, longitude, speed } = position.coords;
        const coords = [latitude, longitude];
        const kmh = speed !== null && speed > 0 ? (speed * 3.6).toFixed(1) : "0.0";
        const isStopped = speed !== null && speed < 0.8;

        setUserPosition(coords);
        setLiveTrail((prev) => [...prev, coords]);
        setLiveSpeedKmh(kmh);
        setMapBounds(null);
        setMapCenter(coords);

        const active = routes.find((r) => r.id === selectedRouteId) || routes[0];
        if (destCoords) {
          const distLeft = Math.round(getDistanceMeters(coords, destCoords));
          setRemainingDistM(distLeft);
          if (distLeft < 35) {
            setNextTurnText("🎉 You have arrived at your destination!");
            speakAlert("You have arrived at your destination.", voiceEnabled);
          } else if (active?.steps?.length > 0) {
            setNextTurnText(active.steps[0].instruction);
          }
        } else {
          setNextTurnText("GPS Active — Follow your route");
        }

        setWeatherLocation(
          isStopped
            ? `Stopped (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`
            : `Live Trip (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`
        );
        setTripStatus(
          isStopped
            ? "Stopped / Paused • Live weather updated"
            : `Moving at ${kmh} km/h • Live GPS following you`
        );

        const last = lastFetchedCoordsRef.current;
        if (!last || getDistanceMeters(last, coords) > 250) {
          const result = await loadEnvironmentForCoords(coords);
          if (result) {
            speakAlert(
              `Current temperature is ${result.w.temp} degrees. ${result.osm.hospitals.length} hospitals and ${result.osm.policeStations.length} police stations nearby.`,
              voiceEnabled
            );
          }
        }
      },
      (err) => {
        console.error(err);
        alert("Unable to track live location. Please allow GPS/location access.");
        setIsTrackingTrip(false);
        setTripStatus("");
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );
  };

  // Pick a specific route card (A or B) and start real GPS navigation immediately
  const handleStartRoute = (routeObj) => {
    stopAllTracking();
    setSelectedRouteId(routeObj.id);
    setWeather(routeObj.weather);
    setGreenCount(routeObj.greenCount);
    setWaterPoints(routeObj.waterPoints);
    setHospitals(routeObj.hospitals);
    setPoliceStations(routeObj.policeStations);
    setPharmacies(routeObj.pharmacies);
    setFuelStops(routeObj.fuelStops);
    setLiveTrail([]);
    setTripStatus(`Navigating ${routeObj.label}...`);
    handleToggleLiveTrip();
  };

  // Simulate moving along the selected route (great for testing on laptop!)
  const handleSimulateRoute = (routeObj) => {
    if (isSimulating && routeObj.id === selectedRouteId) {
      stopAllTracking();
      return;
    }
    stopAllTracking();

    const path = routeObj.path;
    if (!path || path.length < 2) return;

    setSelectedRouteId(routeObj.id);
    setWeather(routeObj.weather);
    setGreenCount(routeObj.greenCount);
    setWaterPoints(routeObj.waterPoints);
    setHospitals(routeObj.hospitals);
    setPoliceStations(routeObj.policeStations);
    setPharmacies(routeObj.pharmacies);
    setFuelStops(routeObj.fuelStops);

    setIsTrackingTrip(true);
    setIsSimulating(true);
    setLiveTrail([path[0]]);
    setUserPosition(path[0]);
    setMapBounds(null);
    setMapCenter(path[0]);

    const fakeSpeed =
      routeObj.mode === "car" ? "42.0" : routeObj.mode === "bike" ? "28.0" : "5.0";
    setLiveSpeedKmh(fakeSpeed);
    speakAlert(`Starting live navigation on ${routeObj.label}.`, voiceEnabled);

    let idx = 0;
    simTimerRef.current = setInterval(() => {
      idx += Math.max(1, Math.floor(path.length / 40));
      if (idx >= path.length - 1) {
        const end = path[path.length - 1];
        setUserPosition(end);
        setMapCenter(end);
        setLiveTrail((prev) => [...prev, end]);
        setRemainingDistM(0);
        setNextTurnText("🎉 You have arrived at your destination!");
        setTripStatus("Arrived at destination");
        setLiveSpeedKmh("0.0");
        speakAlert("You have arrived at your destination.", voiceEnabled);
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
        setIsSimulating(false);
        return;
      }

      const pos = path[idx];
      const dest = path[path.length - 1];
      const distLeft = Math.round(getDistanceMeters(pos, dest));
      const progress = idx / path.length;
      const stepIdx = routeObj.steps?.length
        ? Math.min(
            routeObj.steps.length - 1,
            Math.floor(progress * routeObj.steps.length)
          )
        : 0;

      setUserPosition(pos);
      setMapCenter(pos);
      setLiveTrail((prev) => [...prev, pos]);
      setRemainingDistM(distLeft);
      setNextTurnText(
        routeObj.steps?.[stepIdx]?.instruction || "Continue straight on route"
      );
      setTripStatus(`Simulating ${routeObj.label} • Moving along route`);
    }, 800);
  };

  const handleMyLocation = () => {
    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        const coords = [latitude, longitude];
        setUserPosition(coords);
        setOriginCoords(coords);
        setDestCoords(null);
        setWeatherPin(null);
        setRoutes([]);
        setMapBounds(null);
        setMapCenter(coords);
        setOrigin(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`);
        setWeatherLocation("My Location");
        await loadEnvironmentForCoords(coords);
        setLocating(false);
      },
      (error) => {
        setLocating(false);
        alert("Unable to fetch location. Please allow location access in your browser.");
        console.error(error);
      }
    );
  };

  const handleCheckWeather = async () => {
    if (!weatherPlace.trim()) {
      alert("Please enter a place name to check its weather.");
      return;
    }

    setCheckingWeather(true);
    try {
      const coords = await geocodePlace(weatherPlace);
      setWeatherPin(coords);
      setOriginCoords(null);
      setDestCoords(null);
      setRoutes([]);
      setMapBounds(null);
      setMapCenter(coords);
      setWeatherLocation(weatherPlace.trim());
      await loadEnvironmentForCoords(coords);
    } catch (err) {
      alert(err.message || "Could not fetch weather for that location.");
    } finally {
      setCheckingWeather(false);
    }
  };

  const handleFindRoute = async (overrideMode) => {
    const activeMode = typeof overrideMode === "string" ? overrideMode : travelMode;

    if (!origin.trim() || !destination.trim()) {
      alert("Please enter both a starting location and a destination.");
      return;
    }

    setSearching(true);
    try {
      const [start, end] = await Promise.all([
        geocodePlace(origin),
        geocodePlace(destination)
      ]);

      setOriginCoords(start);
      setDestCoords(end);
      setWeatherPin(null);
      setWeatherLocation(origin.trim());

      const rawRoutes = await fetchRoutesByMode(start, end, activeMode);

      const scoredRoutes = await Promise.all(
        rawRoutes.map(async (r) => {
          const [w, osm] = await Promise.all([
            fetchLiveWeather(r.midPoint),
            fetchOSMData(r.midPoint)
          ]);

          let score = 75;
          if (w.heatRisk === "High") score -= 22;
          else if (w.heatRisk === "Moderate") score -= 10;
          if (w.floodRisk === "High") score -= 25;
          else if (w.floodRisk === "Moderate") score -= 12;
          score += Math.min(osm.greenCount * 0.4, 10);
          score += Math.min(osm.waterPoints.length * 1.5, 5);
          score += Math.min(osm.hospitals.length * 2, 6);
          score += Math.min(osm.policeStations.length * 2, 6);
          score = Math.max(0, Math.min(100, Math.round(score)));

          return {
            ...r,
            weather: w,
            greenCount: osm.greenCount,
            waterCount: osm.waterPoints.length,
            waterPoints: osm.waterPoints,
            hospitals: osm.hospitals,
            policeStations: osm.policeStations,
            pharmacies: osm.pharmacies,
            fuelStops: osm.fuelStops,
            safetyScore: score
          };
        })
      );

      let bestId = scoredRoutes[0].id;
      let bestScore = scoredRoutes[0].safetyScore;
      scoredRoutes.forEach((r) => {
        if (r.safetyScore > bestScore) {
          bestScore = r.safetyScore;
          bestId = r.id;
        }
      });

      setRoutes(scoredRoutes);
      setSelectedRouteId(bestId);

      const bestRoute = scoredRoutes.find((r) => r.id === bestId) || scoredRoutes[0];
      setWeather(bestRoute.weather);
      setGreenCount(bestRoute.greenCount);
      setWaterPoints(bestRoute.waterPoints);
      setHospitals(bestRoute.hospitals);
      setPoliceStations(bestRoute.policeStations);
      setPharmacies(bestRoute.pharmacies);
      setFuelStops(bestRoute.fuelStops);
      setMapBounds([start, end]);

      speakAlert(
        `Recommended ${bestRoute.label}: ${bestRoute.distanceKm} kilometers, about ${bestRoute.durationMin} minutes. Safety score ${bestRoute.safetyScore} out of 100.`,
        voiceEnabled
      );
    } catch (err) {
      alert(err.message || "Failed to generate routes.");
    } finally {
      setSearching(false);
    }
  };

  const safetyAlerts = generateSafetyAlerts(
    weather,
    greenCount,
    waterPoints.length,
    hospitals.length,
    policeStations.length,
    pharmacies.length
  );

  const bestTime = getBestTimeToLeave(weather?.forecast);
  const modeEmoji = travelMode === "car" ? "🚗" : travelMode === "bike" ? "🏍️" : "🚶";
  const activeRoute = routes.find((r) => r.id === selectedRouteId) || routes[0];

  return (
    <div className="app">
      <aside className="sidebar">
        <h2>🌍 SafeRoute AI</h2>
        <p className="subtitle">Environmental Intelligence</p>

        <nav>
          <a
            className={activeTab === "dashboard" ? "active" : ""}
            onClick={() => setActiveTab("dashboard")}
          >
            <MapPin size={18} /> Dashboard
          </a>
          <a
            className={activeTab === "navigation" ? "active" : ""}
            onClick={() => setActiveTab("navigation")}
          >
            <Navigation size={18} /> Smart Navigation
          </a>
          <a
            className={activeTab === "heat" ? "active" : ""}
            onClick={() => setActiveTab("heat")}
          >
            <ThermometerSun size={18} /> Heat Monitoring
          </a>
          <a
            className={activeTab === "flood" ? "active" : ""}
            onClick={() => setActiveTab("flood")}
          >
            <CloudRain size={18} /> Flood Monitoring
          </a>
          <a
            className={activeTab === "safety" ? "active" : ""}
            onClick={() => setActiveTab("safety")}
          >
            <ShieldCheck size={18} /> Safety Reports
          </a>
        </nav>

        <div className="sidebar-bottom">
          <p>Live Open Data</p>
          <span>Version 3.0</span>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <h1>Smart Navigation Dashboard</h1>
            <p>Walk, Bike, or Car routing with live weather, shade, SOS & emergency stops.</p>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="voice-toggle"
              onClick={() => setVoiceEnabled((v) => !v)}
              title="Toggle voice alerts"
            >
              {voiceEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
              {voiceEnabled ? "Voice On" : "Muted"}
            </button>
            <div className="status">
              <span className="online-dot"></span>
              Live APIs Connected
            </div>
          </div>
        </header>

        <section className="sos-bar">
          <div className="sos-links">
            <span><PhoneCall size={14} /> Emergency:</span>
            <a href="tel:112" className="sos-pill">112 All</a>
            <a href="tel:108" className="sos-pill">108 Ambulance</a>
            <a href="tel:100" className="sos-pill">100 Police</a>
          </div>
          <div className="sos-actions">
            <button type="button" className="checkin-btn" onClick={handleWhatsAppCheckIn}>
              <Share2 size={14} /> Safe-Arrival WhatsApp
            </button>
            <button type="button" className="copy-gps-btn" onClick={handleCopyGPS}>
              Copy Live GPS
            </button>
          </div>
        </section>

        {(activeTab === "dashboard" || activeTab === "navigation") && (
          <section className="welcome">
            <div className="welcome-top">
              <div>
                <h2>Find Your Safer Route</h2>
                <p>Compare routes with live weather, hospitals, police, pharmacies, fuel & shade.</p>
              </div>

              <div className="mode-selector">
                <button
                  type="button"
                  className={travelMode === "foot" ? "active" : ""}
                  onClick={() => {
                    setTravelMode("foot");
                    if (origin.trim() && destination.trim()) handleFindRoute("foot");
                  }}
                >
                  <Footprints size={16} /> Walk
                </button>
                <button
                  type="button"
                  className={travelMode === "bike" ? "active" : ""}
                  onClick={() => {
                    setTravelMode("bike");
                    if (origin.trim() && destination.trim()) handleFindRoute("bike");
                  }}
                >
                  <Bike size={16} /> Bike
                </button>
                <button
                  type="button"
                  className={travelMode === "car" ? "active" : ""}
                  onClick={() => {
                    setTravelMode("car");
                    if (origin.trim() && destination.trim()) handleFindRoute("car");
                  }}
                >
                  <Car size={16} /> Car
                </button>
              </div>
            </div>

            <div className="search-box">
              <MapPin />
              <input
                placeholder="Enter starting location"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
              />

              <button
                type="button"
                className="swap-button"
                onClick={handleSwapLocations}
                title="Swap start and destination"
              >
                ⇅
              </button>

              <input
                placeholder="Enter destination"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />

              <button onClick={() => handleFindRoute()} disabled={searching}>
                <Search size={18} />
                {searching ? "Routing..." : "Find Route"}
              </button>

              <button
                type="button"
                className="save-button"
                onClick={handleSaveFavorite}
                disabled={!origin.trim() || !destination.trim()}
              >
                ★ Save
              </button>
            </div>

            {savedRoutes.length > 0 && (
              <div className="saved-routes-bar">
                <span className="saved-label">Saved:</span>
                {savedRoutes.map((item) => (
                  <div key={item.id} className="saved-chip">
                    <button
                      type="button"
                      className="saved-chip-load"
                      onClick={() => {
                        setOrigin(item.origin);
                        setDestination(item.destination);
                        if (item.mode) setTravelMode(item.mode);
                      }}
                    >
                      {item.mode === "car" ? "🚗" : item.mode === "bike" ? "🏍️" : "🚶"}{" "}
                      {item.origin} → {item.destination}
                    </button>
                    <button
                      type="button"
                      className="saved-chip-remove"
                      onClick={() => handleRemoveFavorite(item.id)}
                      aria-label="Remove saved route"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            {routes.length > 0 && (
              <div className="route-comparison">
                {routes.map((r) => {
                  const isSelected = r.id === selectedRouteId;
                  return (
                    <div
                      key={r.id}
                      className={`route-card ${isSelected ? "recommended" : ""}`}
                      onClick={() => {
                        setSelectedRouteId(r.id);
                        setWeather(r.weather);
                        setGreenCount(r.greenCount);
                        setWaterPoints(r.waterPoints);
                        setHospitals(r.hospitals);
                        setPoliceStations(r.policeStations);
                        setPharmacies(r.pharmacies);
                        setFuelStops(r.fuelStops);
                      }}
                    >
                      <div className="route-card-header">
                        <strong>{r.label}</strong>
                        <span className="score-badge">
                          {isSelected ? "Recommended • " : ""}Score {r.safetyScore}/100
                        </span>
                      </div>
                      <p>
                        {modeEmoji} {r.distanceKm} km • ⏱ {r.durationMin} min • 🌡 {r.weather.temp}°C ({r.weather.heatRisk} heat)
                      </p>
                      <p>
                        🏥 {r.hospitals.length} hosp • 🚓 {r.policeStations.length} police • 💊 {r.pharmacies.length} pharm • ⛽ {r.fuelStops.length} fuel/EV
                      </p>
                      {r.shadeAdvice && (
                        <p className="shade-line">☀️ {r.shadeAdvice}</p>
                      )}
                      <p className="eta-line">
                        🕒 Arrives ~{getArrivalTime(r.durationMin)} •{" "}
                        {r.mode !== "car"
                          ? `🌱 ${r.co2SavedKg} kg CO₂ saved • 🔥 ~${r.calories} kcal • `
                          : ""}
                        <button
                          type="button"
                          className="share-inline-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleShareRoute();
                          }}
                        >
                          Share
                        </button>
                      </p>

                      <div className="route-card-actions">
                        <button
                          type="button"
                          className="start-route-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStartRoute(r);
                          }}
                        >
                          <Play size={14} /> Start Live
                        </button>

                        <button
                          type="button"
                          className="simulate-route-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSimulateRoute(r);
                          }}
                        >
                          {isSimulating && r.id === selectedRouteId ? "Stop Demo" : "Test Move"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {(activeTab === "dashboard" || activeTab === "heat" || activeTab === "flood") && (
          <section className="weather-check-bar">
            <ThermometerSun size={18} />
            <input
              placeholder="Check live weather for any place (e.g., Nanded, Mumbai, Nagpur)..."
              value={weatherPlace}
              onChange={(e) => setWeatherPlace(e.target.value)}
            />
            <button onClick={handleCheckWeather} disabled={checkingWeather}>
              <Search size={16} />
              {checkingWeather ? "Checking..." : "Check Weather"}
            </button>
          </section>
        )}

        <section className="stats">
          <div className="stat-card">
            <ThermometerSun />
            <h3>Heat Monitoring — {weatherLocation}</h3>
            <h2>{weather ? `${weather.temp} °C` : "Loading..."}</h2>
            <p>
              {weather
                ? `Feels ${weather.feelsLike}°C • UV ${weather.uvIndex} • ${weather.windSpeed} km/h wind`
                : "Fetching Open-Meteo..."}
            </p>
          </div>

          <div className="stat-card">
            <CloudRain />
            <h3>Flood / Rain Risk</h3>
            <h2>{weather ? weather.floodRisk : "Loading..."}</h2>
            <p>
              {weather
                ? `${weather.precipitation} mm rain now • ${weather.rainProb}% rain chance`
                : "Fetching live precipitation..."}
            </p>
          </div>

          <div className="stat-card">
            <Hospital />
            <h3>Hospitals (2 km)</h3>
            <h2>{hospitals.length}</h2>
            <p>+{pharmacies.length} pharmacies mapped nearby</p>
          </div>

          <div className="stat-card">
            <Siren />
            <h3>Police Stations (2 km)</h3>
            <h2>{policeStations.length}</h2>
            <p>+{fuelStops.length} fuel/EV stops nearby</p>
          </div>
        </section>

        {(activeTab === "dashboard" ||
          activeTab === "heat" ||
          activeTab === "flood" ||
          activeTab === "safety") && (
          <section className="alerts-section">
            <h2>Live Safety Advisories — {weatherLocation}</h2>
            <div className="alerts-grid">
              {safetyAlerts.map((alert, idx) => (
                <div key={idx} className={`alert-card alert-${alert.level}`}>
                  <strong>{alert.title}</strong>
                  <p>{alert.message}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {weather?.forecast?.length > 0 &&
          (activeTab === "dashboard" || activeTab === "heat" || activeTab === "flood") && (
            <section className="forecast-section">
              <div className="forecast-header">
                <h2>24-Hour Travel Forecast — {weatherLocation}</h2>
                {bestTime && (
                  <span className="best-time-badge">
                    ✨ Best time to leave: {bestTime.time} ({bestTime.temp}°C, {bestTime.rainProb}% rain)
                  </span>
                )}
              </div>
              <div className="forecast-strip">
                {weather.forecast.map((slot, idx) => (
                  <div
                    key={idx}
                    className={`forecast-slot ${bestTime?.time === slot.time ? "best-slot" : ""}`}
                  >
                    <span className="forecast-time">{slot.time}</span>
                    <strong className="forecast-temp">{slot.temp}°C</strong>
                    <span className="forecast-rain">💧 {slot.rainProb}%</span>
                  </div>
                ))}
              </div>
            </section>
          )}

        <section className="map-section">
          <div className="section-heading">
            <div>
              <h2>Environmental & Emergency Map</h2>
              <p>
                {tripStatus
                  ? tripStatus
                  : "Legend: 🏥 Red = Hospital • 🚓 Indigo = Police • 💧 Blue = Water • 💊 Green = Pharmacy • ⛽ Amber = Fuel/EV"}
              </p>
            </div>

            <div className="map-actions">
              <div className="layer-switcher">
                <button
                  type="button"
                  className={mapLayer === "street" ? "active" : ""}
                  onClick={() => setMapLayer("street")}
                >
                  Street
                </button>
                <button
                  type="button"
                  className={mapLayer === "dark" ? "active" : ""}
                  onClick={() => setMapLayer("dark")}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={mapLayer === "satellite" ? "active" : ""}
                  onClick={() => setMapLayer("satellite")}
                >
                  Satellite
                </button>
              </div>

              <button
                type="button"
                className={`trip-button ${isTrackingTrip ? "tracking" : ""}`}
                onClick={handleToggleLiveTrip}
              >
                {isTrackingTrip ? <Square size={15} /> : <Play size={15} />}
                {isTrackingTrip ? "Stop Live Trip" : "Start Live Trip"}
              </button>

              <button
                type="button"
                className="location-button"
                onClick={handleMyLocation}
                disabled={locating}
              >
                <LocateFixed size={17} />
                {locating ? "Locating..." : "My Location"}
              </button>
            </div>
          </div>

          {isTrackingTrip && (
            <div className="live-nav-banner">
              <div className="live-nav-turn">
                <Navigation size={20} />
                <div>
                  <strong>{nextTurnText || "Tracking live position..."}</strong>
                  <span>
                    {tripStatus}
                    {remainingDistM !== null
                      ? ` • ${remainingDistM >= 1000 ? (remainingDistM / 1000).toFixed(2) + " km" : remainingDistM + " m"} left`
                      : ""}
                  </span>
                </div>
              </div>
              <div className="live-nav-speed">
                <strong>{liveSpeedKmh}</strong>
                <span>km/h</span>
              </div>
            </div>
          )}

          <div className="map-container">
            <MapContainer
              center={mapCenter}
              zoom={13}
              scrollWheelZoom={true}
              style={{ height: "450px", width: "100%" }}
            >
              <TileLayer
                key={mapLayer}
                attribution={TILE_URLS[mapLayer].attribution}
                url={TILE_URLS[mapLayer].url}
              />

              <MapController
                center={mapCenter}
                bounds={mapBounds}
                isTrackingTrip={isTrackingTrip}
              />

              {userPosition && (
                <>
                  <CircleMarker
                    center={userPosition}
                    radius={18}
                    pathOptions={{ color: "#3b82f6", fillColor: "#3b82f6", fillOpacity: 0.2, weight: 1 }}
                  />
                  <CircleMarker
                    center={userPosition}
                    radius={8}
                    pathOptions={{ color: "#ffffff", fillColor: "#2563eb", fillOpacity: 1, weight: 3 }}
                  >
                    <Popup>
                      📍 {isTrackingTrip ? `Live GPS • ${liveSpeedKmh} km/h` : "You are here!"}
                    </Popup>
                  </CircleMarker>
                </>
              )}

              {!originCoords && !destCoords && !weatherPin && !userPosition && (
                <Marker position={[18.5204, 73.8567]}>
                  <Popup>SafeRoute AI - Pune</Popup>
                </Marker>
              )}

              {weatherPin && (
                <Marker position={weatherPin}>
                  <Popup>Weather Check: {weatherLocation}</Popup>
                </Marker>
              )}

              {originCoords && (
                <Marker position={originCoords}>
                  <Popup>Start: {origin}</Popup>
                </Marker>
              )}

              {destCoords && (
                <Marker position={destCoords}>
                  <Popup>Destination: {destination}</Popup>
                </Marker>
              )}

              {routes.map((r) => {
                const isSelected = r.id === selectedRouteId;
                return (
                  <Polyline
                    key={r.id}
                    positions={r.path}
                    pathOptions={{
                      color: isSelected ? "#10b981" : "#64748b",
                      weight: isSelected ? 6 : 4,
                      opacity: isSelected ? 0.95 : 0.65,
                      dashArray: isSelected ? null : "8, 8"
                    }}
                  />
                );
              })}

              {liveTrail.length > 1 && (
                <Polyline
                  positions={liveTrail}
                  pathOptions={{
                    color: "#3b82f6",
                    weight: 5,
                    opacity: 0.9
                  }}
                />
              )}

              {hospitals.map((h) => (
                <CircleMarker
                  key={`hosp-${h.id}`}
                  center={[h.lat, h.lon]}
                  radius={7}
                  pathOptions={{ color: "#fecaca", fillColor: "#ef4444", fillOpacity: 0.95 }}
                >
                  <Popup>🏥 {h.name}</Popup>
                </CircleMarker>
              ))}

              {policeStations.map((p) => (
                <CircleMarker
                  key={`pol-${p.id}`}
                  center={[p.lat, p.lon]}
                  radius={7}
                  pathOptions={{ color: "#c7d2fe", fillColor: "#4f46e5", fillOpacity: 0.95 }}
                >
                  <Popup>🚓 {p.name}</Popup>
                </CircleMarker>
              ))}

              {pharmacies.map((ph) => (
                <CircleMarker
                  key={`pharm-${ph.id}`}
                  center={[ph.lat, ph.lon]}
                  radius={5}
                  pathOptions={{ color: "#bbf7d0", fillColor: "#22c55e", fillOpacity: 0.9 }}
                >
                  <Popup>💊 {ph.name}</Popup>
                </CircleMarker>
              ))}

              {fuelStops.map((f) => (
                <CircleMarker
                  key={`fuel-${f.id}`}
                  center={[f.lat, f.lon]}
                  radius={5}
                  pathOptions={{ color: "#fde68a", fillColor: "#f59e0b", fillOpacity: 0.9 }}
                >
                  <Popup>⛽ {f.name} ({f.type})</Popup>
                </CircleMarker>
              ))}

              {waterPoints.map((wp) => (
                <CircleMarker
                  key={`wat-${wp.id}`}
                  center={[wp.lat, wp.lon]}
                  radius={5}
                  pathOptions={{ color: "#bae6fd", fillColor: "#0ea5e9", fillOpacity: 0.85 }}
                >
                  <Popup>💧 {wp.name}</Popup>
                </CircleMarker>
              ))}
            </MapContainer>
          </div>
        </section>

        {activeRoute?.steps?.length > 0 && (
          <section className="directions-section">
            <h2>Turn-by-Turn Directions — {activeRoute.label}</h2>
            <ol className="directions-list">
              {activeRoute.steps.map((step, idx) => (
                <li key={idx}>
                  <span>{step.instruction}</span>
                  <strong>{step.distanceM > 0 ? `${step.distanceM} m` : "Done"}</strong>
                </li>
              ))}
            </ol>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;