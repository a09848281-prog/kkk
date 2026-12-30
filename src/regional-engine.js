import { fetchJsonWithRetry } from "./network.js?v=0.17.0";
import { parseKartaViewPhotos, rankKartaViewMatches } from "./osint-engine.js?v=0.17.0";

export const REGIONAL_ENGINE_VERSION = "0.16.0";
export const REGIONAL_LIMITS = Object.freeze({
  maxSeeds: 5,
  maxElements: 5000,
  maxIntersections: 500,
  maxBuildings: 500,
  maxPois: 250,
  fallbackRadiusMeters: 1800,
  referenceLinkDistanceMeters: 500
});

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
const OVERPASS_ENDPOINTS = Object.freeze([
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
]);
const CACHE_PREFIX = "nova-geo-regional-v1:";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;
let lastOverpassRequestAt = 0;

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

export function isValidJapanSeed(candidate) {
  const lat = Number(candidate?.lat);
  const lon = Number(candidate?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= 20 && lat <= 45.8 && lon >= 122 && lon <= 154.5;
}

export function haversineMeters(a, b) {
  if (!isValidJapanSeed(a) || !isValidJapanSeed(b)) return Infinity;
  const rad = Math.PI / 180;
  const dLat = (Number(b.lat) - Number(a.lat)) * rad;
  const dLon = (Number(b.lon) - Number(a.lon)) * rad;
  const lat1 = Number(a.lat) * rad;
  const lat2 = Number(b.lat) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371008.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function normalizeRegionalSeeds(candidates, limit = REGIONAL_LIMITS.maxSeeds, separationMeters = 1800) {
  if (!Array.isArray(candidates)) return [];
  const max = Math.round(clamp(limit, 1, 8, REGIONAL_LIMITS.maxSeeds));
  const separation = clamp(separationMeters, 0, 50000, 1800);
  const result = [];
  for (const item of candidates) {
    if (!isValidJapanSeed(item)) continue;
    const seed = {
      id: String(item.id || "seed-" + result.length).slice(0, 120),
      name: String(item.name || item.region || "日本国内候補").slice(0, 120),
      region: String(item.region || "").slice(0, 80),
      lat: Number(item.lat),
      lon: Number(item.lon),
      geoRank: Number.isFinite(Number(item.geoRank)) ? Number(item.geoRank) : result.length + 1
    };
    if (result.some((existing) => haversineMeters(existing, seed) < separation)) continue;
    result.push(seed);
    if (result.length >= max) break;
  }
  return result;
}

function getStorage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readCache(key) {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Number.isFinite(parsed.savedAt) || Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      storage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.value ?? null;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // Cache quota/private-mode failures must never block geolocation.
  }
}

function preferredAddressPart(address, keys) {
  for (const key of keys) {
    const value = String(address?.[key] || "").trim();
    if (value) return value;
  }
  return "";
}

export function normalizeMunicipality(payload, seed = {}) {
  const address = payload?.address && typeof payload.address === "object" ? payload.address : {};
  const prefecture = preferredAddressPart(address, ["state", "province", "prefecture", "region"]);
  const locality = preferredAddressPart(address, [
    "city_district", "borough", "municipality", "city", "town", "village", "county", "suburb"
  ]);
  const ward = preferredAddressPart(address, ["city_district", "borough", "suburb"]);
  const place = preferredAddressPart(address, ["town", "village", "city", "municipality", "county"]);
  const osmType = String(payload?.osm_type || "").toLowerCase();
  const osmId = Number(payload?.osm_id);
  const addresstype = String(payload?.addresstype || "").toLowerCase();
  const category = String(payload?.category || payload?.class || "").toLowerCase();
  const relationId = osmType === "relation" && Number.isSafeInteger(osmId) && osmId > 0
    && (["city", "town", "village", "municipality", "suburb", "borough", "city_district", "county"].includes(addresstype)
      || category === "boundary")
    ? osmId : null;
  return {
    prefecture,
    municipality: locality || String(seed.region || "市区町村不明"),
    ward,
    place,
    displayName: [prefecture, locality].filter(Boolean).join(" "),
    osmType,
    osmId: Number.isSafeInteger(osmId) && osmId > 0 ? osmId : null,
    relationId,
    addresstype,
    boundingBox: Array.isArray(payload?.boundingbox) ? payload.boundingbox.map(Number) : null,
    source: "Nominatim reverse geocoding"
  };
}

function geocodeCacheKey(seed) {
  return "reverse:" + seed.lat.toFixed(3) + ":" + seed.lon.toFixed(3);
}

async function reverseGeocode(seed, onProgress) {
  const key = geocodeCacheKey(seed);
  const cached = readCache(key);
  if (cached) return cached;

  const task = async () => {
    const wait = Math.max(0, 1050 - (Date.now() - lastNominatimRequestAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastNominatimRequestAt = Date.now();
    const url = new URL(NOMINATIM_URL);
    url.search = new URLSearchParams({
      format: "jsonv2",
      lat: seed.lat.toFixed(6),
      lon: seed.lon.toFixed(6),
      zoom: "12",
      addressdetails: "1",
      extratags: "1",
      "accept-language": "ja"
    }).toString();
    onProgress({ status: "municipality", message: "候補座標から市区町村を逆ジオコード中: " + seed.name });
    const payload = await fetchJsonWithRetry(url.href, {
      method: "GET",
      mode: "cors",
      headers: { Accept: "application/json" },
      // Nominatim's public endpoint requires an identifying Referer or User-Agent.
      // Send only this application's origin; do not forward the full page URL.
      referrerPolicy: "origin",
      cache: "no-cache"
    }, {
      attempts: 2,
      timeoutMs: 12000,
      baseDelayMs: 1200,
      maxDelayMs: 3500
    });
    const result = normalizeMunicipality(payload, seed);
    writeCache(key, result);
    return result;
  };

  const current = nominatimQueue.then(task, task);
  nominatimQueue = current.catch(() => undefined);
  return current;
}

export function relationToAreaId(relationId) {
  const id = Number(relationId);
  if (!Number.isSafeInteger(id) || id <= 0 || id > 2000000000) return null;
  return 3600000000 + id;
}

function formatCoordinate(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new TypeError("Overpass検索座標が範囲外です。");
  }
  return number.toFixed(6);
}

export function buildRegionalOverpassQuery(seed, options = {}) {
  if (!isValidJapanSeed(seed)) throw new TypeError("日本国内の検索候補座標が不正です。");
  const areaId = relationToAreaId(options.relationId);
  const lat = formatCoordinate(seed.lat, 20, 45.8);
  const lon = formatCoordinate(seed.lon, 122, 154.5);
  const maxElements = Math.round(clamp(options.maxElements, 100, 5000, REGIONAL_LIMITS.maxElements));
  const header = "[out:json][timeout:45][maxsize:80000000];";
  const filters = [
    'way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|pedestrian)$"]',
    'nwr["building"]',
    'node["highway"~"^(traffic_signals|crossing|stop|give_way)$"]',
    'node["crossing"]',
    'nwr["amenity"~"^(school|hospital|police|fire_station|post_office|library|marketplace)$"]',
    'nwr["tourism"]',
    'nwr["shop"]'
  ];
  if (areaId) {
    return header
      + "area(" + areaId + ")->.searchArea;"
      + "(" + filters.map((filter) => filter + "(area.searchArea);").join("")
      + ");out body center geom " + maxElements + ";";
  }
  const radius = Math.round(clamp(options.radiusMeters, 300, 5000, REGIONAL_LIMITS.fallbackRadiusMeters));
  return header
    + "(" + filters.map((filter) => filter + "(around:" + radius + "," + lat + "," + lon + ");").join("")
    + ");out body center geom " + maxElements + ";";
}

async function requestOverpass(query, onProgress) {
  const failures = [];
  let lastPartial = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const wait = Math.max(0, 1050 - (Date.now() - lastOverpassRequestAt));
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      lastOverpassRequestAt = Date.now();
      onProgress({ status: "regional-osm", message: "OpenStreetMapの道路・建物・交差点候補を取得中: " + new URL(endpoint).host });
      const payload = await fetchJsonWithRetry(endpoint, {
        method: "POST",
        mode: "cors",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          Accept: "application/json"
        },
        body: "data=" + encodeURIComponent(query)
      }, {
        attempts: 2,
        timeoutMs: 45000,
        baseDelayMs: 900,
        maxDelayMs: 4000
      });
      if (Array.isArray(payload?.elements)) {
        const remark = String(payload.remark || "").trim();
        if (remark) {
          failures.push(new URL(endpoint).host + ": 部分応答 " + remark.slice(0, 350));
          lastPartial = { payload, endpoint };
          continue;
        }
        return { payload, endpoint, error: "" };
      }
      failures.push(new URL(endpoint).host + ": 応答形式が不正");
    } catch (error) {
      failures.push(new URL(endpoint).host + ": " + (error?.message || String(error)));
    }
  }
  return {
    payload: lastPartial?.payload || null,
    endpoint: lastPartial?.endpoint || "",
    error: failures.join(" / ")
  };
}

function getElementCoordinate(element) {
  const lat = Number(element?.lat ?? element?.center?.lat);
  const lon = Number(element?.lon ?? element?.center?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

function geometryCentroid(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 3) return null;
  const points = geometry.filter((point) => Number.isFinite(Number(point?.lat))
    && Number.isFinite(Number(point?.lon)));
  if (points.length < 3) return null;
  const unique = points.slice(0, -1).length > 2 ? points.slice(0, -1) : points;
  const lat = unique.reduce((sum, point) => sum + Number(point.lat), 0) / unique.length;
  const lon = unique.reduce((sum, point) => sum + Number(point.lon), 0) / unique.length;
  return isValidJapanSeed({ lat, lon }) ? { lat, lon } : null;
}

function elementName(tags = {}) {
  return String(tags["name:ja"] || tags.name || tags.brand || tags.operator || "").trim().slice(0, 140);
}

function normalizeOsmId(element) {
  if (!element || !["node", "way", "relation"].includes(element.type)) return "";
  const id = Number(element.id);
  return Number.isSafeInteger(id) && id > 0 ? element.type + "/" + id : "";
}

export function extractRoadIntersections(elements, options = {}) {
  if (!Array.isArray(elements)) return [];
  const roads = elements.filter((element) => element?.type === "way" && element?.tags?.highway
    && Array.isArray(element.nodes) && element.nodes.length >= 2);
  const roadsByNode = new Map();
  const coordinatesByNode = new Map();
  const roadArmsByNode = new Map();
  for (const way of roads) {
    const wayId = normalizeOsmId(way);
    if (!wayId) continue;
    const geometry = Array.isArray(way.geometry) ? way.geometry : [];
    way.nodes.forEach((nodeIdValue, index) => {
      const nodeId = String(nodeIdValue);
      if (!/^\d+$/.test(nodeId)) return;
      if (!roadsByNode.has(nodeId)) roadsByNode.set(nodeId, new Map());
      roadsByNode.get(nodeId).set(wayId, {
        id: wayId,
        name: elementName(way.tags || {}),
        highway: String(way.tags.highway || "")
      });
      // Count incident road segments (arms), not only distinct way IDs.
      // A normal four-way crossing can be represented by two through-ways.
      const armCount = Number(index > 0) + Number(index < way.nodes.length - 1);
      roadArmsByNode.set(nodeId, (roadArmsByNode.get(nodeId) || 0) + armCount);
      const point = geometry[index];
      if (point && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lon))) {
        coordinatesByNode.set(nodeId, { lat: Number(point.lat), lon: Number(point.lon) });
      }
    });
  }

  const taggedNodes = new Map();
  for (const element of elements) {
    if (element?.type !== "node") continue;
    const id = normalizeOsmId(element);
    const point = getElementCoordinate(element);
    if (!id || !point) continue;
    taggedNodes.set(String(element.id), { tags: element.tags || {}, ...point });
    coordinatesByNode.set(String(element.id), point);
  }

  const intersections = [];
  for (const [nodeId, roadMap] of roadsByNode) {
    const attachedRoads = [...roadMap.values()];
    const tagged = taggedNodes.get(nodeId);
    const signal = String(tagged?.tags?.highway || "");
    const crossing = String(tagged?.tags?.crossing || "");
    const roadCount = attachedRoads.length;
    const roadArms = roadArmsByNode.get(nodeId) || roadCount;
    if (roadArms < 3 && !signal && !crossing) continue;
    const point = coordinatesByNode.get(nodeId);
    if (!point || !isValidJapanSeed(point)) continue;
    const highways = [...new Set(attachedRoads.map((road) => road.highway).filter(Boolean))];
    intersections.push({
      id: "osm-node-" + nodeId,
      osmId: Number(nodeId),
      lat: point.lat,
      lon: point.lon,
      roadCount,
      roadArms,
      roads: attachedRoads,
      roadNames: [...new Set(attachedRoads.map((road) => road.name).filter(Boolean))].slice(0, 6),
      highwayTypes: highways,
      trafficSignal: signal === "traffic_signals",
      crossing: Boolean(crossing || signal === "crossing"),
      stopControl: signal === "stop" || signal === "give_way",
      source: "OpenStreetMap"
    });
  }

  const max = Math.round(clamp(options.limit, 1, 2000, REGIONAL_LIMITS.maxIntersections));
  intersections.sort((a, b) =>
    Number(b.trafficSignal) - Number(a.trafficSignal)
    || Number(b.crossing) - Number(a.crossing)
    || b.roadArms - a.roadArms
    || a.id.localeCompare(b.id)
  );
  return intersections.slice(0, max);
}

export function extractRegionalFeatures(elements, options = {}) {
  const source = Array.isArray(elements) ? elements : [];
  const seen = new Set();
  const unique = source.filter((element) => {
    const id = normalizeOsmId(element);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const buildings = [];
  const buildingTypeCounts = Object.create(null);
  const buildingColourCounts = Object.create(null);
  const pois = [];
  const roads = [];
  for (const element of unique) {
    const tags = element.tags || {};
    const id = normalizeOsmId(element);
    const point = getElementCoordinate(element) || geometryCentroid(element.geometry);
    if (tags.highway && element.type === "way") {
      roads.push({ id, name: elementName(tags), highway: String(tags.highway), ...point });
    }
    if (tags.building) {
      const buildingType = String(tags.building);
      buildingTypeCounts[buildingType] = (buildingTypeCounts[buildingType] || 0) + 1;
      const buildingColour = String(tags["building:colour"] || tags.colour || "").trim();
      const roofColour = String(tags["roof:colour"] || "").trim();
      if (buildingColour) buildingColourCounts[buildingColour] = (buildingColourCounts[buildingColour] || 0) + 1;
      if (roofColour) buildingColourCounts["roof:" + roofColour] = (buildingColourCounts["roof:" + roofColour] || 0) + 1;
      const levelsValue = String(tags["building:levels"] ?? "").trim();
      const heightValue = String(tags.height ?? "").trim();
      buildings.push({
        id,
        // Names/coordinates are retained for internal geometry correlation only.
        // Residential address-level output is intentionally not exposed.
        name: elementName(tags),
        building: buildingType,
        levels: levelsValue && Number.isFinite(Number(levelsValue)) ? Number(levelsValue) : null,
        height: heightValue && Number.isFinite(Number(heightValue)) ? Number(heightValue) : null,
        buildingColour,
        roofColour,
        lat: point?.lat ?? null,
        lon: point?.lon ?? null
      });
    }
    if (tags.amenity || tags.tourism || tags.shop || tags.historic || tags.leisure) {
      pois.push({
        id,
        name: elementName(tags),
        type: String(tags.amenity || tags.tourism || tags.shop || tags.historic || tags.leisure),
        lat: point?.lat ?? null,
        lon: point?.lon ?? null
      });
    }
  }
  const allIntersections = extractRoadIntersections(unique, { limit: 2000 });
  const buildingLimit = Math.round(clamp(options.buildingLimit, 1, 1000, REGIONAL_LIMITS.maxBuildings));
  const poiLimit = Math.round(clamp(options.poiLimit, 1, 1000, REGIONAL_LIMITS.maxPois));
  const intersectionLimit = REGIONAL_LIMITS.maxIntersections;
  const intersectionTruncated = allIntersections.length >= 2000 || allIntersections.length > intersectionLimit;
  const buildingDetailsTruncated = buildings.length > buildingLimit;
  const poiDetailsTruncated = pois.length > poiLimit;
  return {
    counts: {
      elements: unique.length,
      roads: roads.length,
      buildings: buildings.length,
      intersections: allIntersections.length,
      pois: pois.length
    },
    roads: roads.slice(0, 1000),
    buildings: buildings.slice(0, buildingLimit),
    buildingTypeCounts,
    buildingColourCounts,
    intersections: allIntersections.slice(0, intersectionLimit),
    intersectionTruncated,
    pois: pois.slice(0, poiLimit),
    buildingDetailsTruncated,
    poiDetailsTruncated,
    truncated: unique.length >= REGIONAL_LIMITS.maxElements
      || intersectionTruncated || buildingDetailsTruncated || poiDetailsTruncated
  };
}

function makeCanvasSample(source, size = 64) {
  if (!source || !Number.isFinite(Number(source.width)) || !Number.isFinite(Number(source.height))
    || source.width < 1 || source.height < 1) return null;
  if (source.width <= size && source.height <= size && typeof source.getContext === "function") {
    return source;
  }
  let canvas = null;
  try {
    const scale = Math.min(1, size / Math.max(source.width, source.height));
    const sampleWidth = Math.max(1, Math.round(source.width * scale));
    const sampleHeight = Math.max(1, Math.round(source.height * scale));
    if (typeof OffscreenCanvas === "function") canvas = new OffscreenCanvas(sampleWidth, sampleHeight);
    else if (typeof document !== "undefined") {
      canvas = document.createElement("canvas");
      canvas.width = sampleWidth;
      canvas.height = sampleHeight;
    }
    const context = canvas?.getContext?.("2d", { willReadFrequently: true });
    if (!context) return null;
    // Preserve the source aspect ratio; stretching would corrupt spatial clues.
    context.drawImage(source, 0, 0, sampleWidth, sampleHeight);
    return canvas;
  } catch {
    return null;
  }
}

export function extractVisualClues(sourceCanvas) {
  const canvas = makeCanvasSample(sourceCanvas, 64);
  const context = canvas?.getContext?.("2d", { willReadFrequently: true });
  if (!context) {
    return {
      usable: false,
      redRatio: 0,
      greenRatio: 0,
      blueRatio: 0,
      whiteRatio: 0,
      redRegions: [],
      edgeDensity: 0,
      orientationHistogram: Array(8).fill(0),
      note: "Canvas画素を取得できないため視覚的手掛かりは未解析です。"
    };
  }

  let frame;
  try {
    frame = context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return {
      usable: false, redRatio: 0, greenRatio: 0, blueRatio: 0, whiteRatio: 0,
      redRegions: [], edgeDensity: 0, orientationHistogram: Array(8).fill(0),
      note: "ブラウザのCanvas保護制限により画素を取得できません。"
    };
  }
  const width = canvas.width, height = canvas.height;
  const pixelCount = width * height;
  if (!pixelCount || frame.data.length < pixelCount * 4) {
    return {
      usable: false, redRatio: 0, greenRatio: 0, blueRatio: 0, whiteRatio: 0,
      redRegions: [], edgeDensity: 0, orientationHistogram: Array(8).fill(0),
      note: "画像の画素データが不完全です。"
    };
  }

  const gray = new Uint8Array(pixelCount);
  const redMask = new Uint8Array(pixelCount);
  let red = 0, green = 0, blue = 0, white = 0;
  for (let index = 0, pixel = 0; index < frame.data.length; index += 4, pixel++) {
    const r = frame.data[index], g = frame.data[index + 1], b = frame.data[index + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    gray[pixel] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (r > 95 && r > g * 1.28 && r > b * 1.18) { red++; redMask[pixel] = 1; }
    if (g > 75 && g > r * 1.16 && g > b * 1.08) green++;
    if (b > 85 && b > r * 1.12 && b > g * 1.05) blue++;
    if (min > 205 && max - min < 35) white++;
  }

  const redRegions = [];
  const visited = new Uint8Array(pixelCount);
  const stack = new Int32Array(pixelCount);
  for (let start = 0; start < pixelCount; start++) {
    if (!redMask[start] || visited[start]) continue;
    let top = 0;
    stack[top++] = start;
    visited[start] = 1;
    let area = 0, minX = width, minY = height, maxX = 0, maxY = 0;
    while (top) {
      const current = stack[--top];
      const x = current % width, y = Math.floor(current / width);
      area++;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (redMask[next] && !visited[next]) {
            visited[next] = 1;
            stack[top++] = next;
          }
        }
      }
    }
    if (area >= Math.max(4, Math.ceil(pixelCount * 0.001))) {
      redRegions.push({
        x: Number((minX / width).toFixed(3)),
        y: Number((minY / height).toFixed(3)),
        width: Number(((maxX - minX + 1) / width).toFixed(3)),
        height: Number(((maxY - minY + 1) / height).toFixed(3)),
        areaRatio: Number((area / pixelCount).toFixed(4))
      });
    }
  }
  redRegions.sort((a, b) => b.areaRatio - a.areaRatio);

  const orientationHistogram = Array(8).fill(0);
  let edgeMagnitude = 0, edgeCount = 0;
  if (width >= 3 && height >= 3) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const gx = -gray[i - width - 1] - 2 * gray[i - 1] - gray[i + width - 1]
          + gray[i - width + 1] + 2 * gray[i + 1] + gray[i + width + 1];
        const gy = -gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]
          + gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1];
        const magnitude = Math.hypot(gx, gy);
        if (magnitude < 100) continue;
        const angle = (Math.atan2(gy, gx) + Math.PI) % Math.PI;
        const bin = Math.min(7, Math.floor(angle / Math.PI * 8));
        orientationHistogram[bin] += magnitude;
        edgeMagnitude += magnitude;
        edgeCount++;
      }
    }
  }
  const orientationTotal = orientationHistogram.reduce((sum, value) => sum + value, 0);
  const normalizedOrientation = orientationHistogram.map((value) =>
    orientationTotal > 0 ? Number((value / orientationTotal).toFixed(4)) : 0
  );
  return {
    usable: edgeCount > 0 || red > 0 || green > 0 || blue > 0,
    redRatio: Number((red / pixelCount).toFixed(4)),
    greenRatio: Number((green / pixelCount).toFixed(4)),
    blueRatio: Number((blue / pixelCount).toFixed(4)),
    whiteRatio: Number((white / pixelCount).toFixed(4)),
    redRegions: redRegions.slice(0, 12),
    edgeDensity: Number((edgeCount / pixelCount).toFixed(4)),
    meanEdgeMagnitude: Number((edgeMagnitude / Math.max(1, edgeCount)).toFixed(2)),
    orientationHistogram: normalizedOrientation,
    note: "色領域・輪郭方向の画素特徴です。赤い領域を家・建物と断定する物体認識ではありません。"
  };
}

function dedupeElements(elementGroups) {
  const seen = new Map();
  for (const elements of elementGroups) {
    for (const element of elements || []) {
      const id = normalizeOsmId(element);
      if (id && !seen.has(id)) seen.set(id, element);
    }
  }
  return [...seen.values()];
}

function makeAreaGroup(seed, municipality) {
  const key = municipality.relationId
    ? "relation:" + municipality.relationId
    : municipality.prefecture && municipality.municipality !== "市区町村不明"
      ? "name:" + municipality.prefecture + "/" + municipality.municipality
      : "point:" + seed.lat.toFixed(2) + "/" + seed.lon.toFixed(2);
  return { key, municipality, seeds: [seed] };
}

function groupSeedsByMunicipality(rows) {
  const groups = new Map();
  for (const row of rows) {
    const group = makeAreaGroup(row.seed, row.municipality);
    if (groups.has(group.key)) {
      groups.get(group.key).seeds.push(row.seed);
      if (!groups.get(group.key).municipality.relationId && row.municipality.relationId) {
        groups.get(group.key).municipality = row.municipality;
      }
    } else {
      groups.set(group.key, group);
    }
  }
  return [...groups.values()];
}

export function summarizeRegionalReport(regions) {
  return (regions || []).reduce((summary, region) => {
    summary.municipalities++;
    summary.roads += region.features?.counts?.roads || 0;
    summary.buildings += region.features?.counts?.buildings || 0;
    summary.intersections += region.features?.counts?.intersections || 0;
    summary.pois += region.features?.counts?.pois || 0;
    summary.truncated ||= Boolean(region.features?.truncated);
    return summary;
  }, { municipalities: 0, roads: 0, buildings: 0, intersections: 0, pois: 0, truncated: false });
}

export async function investigateJapanRegions(canvas, candidates, onProgress = () => {}, options = {}) {
  const seeds = normalizeRegionalSeeds(candidates, options.maxSeeds, options.separationMeters);
  const report = {
    version: REGIONAL_ENGINE_VERSION,
    status: "started",
    generatedAt: new Date().toISOString(),
    seeds,
    imageClues: extractVisualClues(canvas),
    regions: [],
    summary: { municipalities: 0, roads: 0, buildings: 0, intersections: 0, pois: 0, truncated: false },
    warnings: [],
    streetReferences: [],
    sources: ["OpenStreetMap / Overpass API", "Nominatim"]
  };
  if (!seeds.length) {
    report.status = "no-seeds";
    report.warnings.push("日本国内の有効な座標候補がありません。");
    return report;
  }

  const geocoded = [];
  for (const seed of seeds) {
    try {
      const municipality = await reverseGeocode(seed, onProgress);
      geocoded.push({ seed, municipality });
    } catch (error) {
      report.warnings.push("市区町村逆ジオコード " + seed.name + ": " + (error?.message || String(error)));
      geocoded.push({ seed, municipality: normalizeMunicipality(null, seed) });
    }
  }

  const groups = groupSeedsByMunicipality(geocoded);
  const elementGroups = [];
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    const primarySeed = group.seeds[0];
    let elements = [];
    let endpoint = "";
    let coverage = "候補周辺の限定範囲";
    let areaQuerySucceeded = false;
    const areaId = relationToAreaId(group.municipality.relationId);

    if (areaId) {
      const areaQuery = buildRegionalOverpassQuery(primarySeed, { relationId: group.municipality.relationId });
      const areaResponse = await requestOverpass(areaQuery, onProgress);
      if (!areaResponse.error && Array.isArray(areaResponse.payload?.elements) && areaResponse.payload.elements.length) {
        elements = areaResponse.payload.elements;
        endpoint = areaResponse.endpoint;
        coverage = "行政区域境界に基づくOSMデータ範囲";
        areaQuerySucceeded = true;
      } else if (areaResponse.error) {
        report.warnings.push("市区町村全域のOSM取得 " + group.municipality.displayName
          + ": " + areaResponse.error);
      }
    }

    // When an administrative relation is missing or an area query is empty,
    // inspect every retained seed instead of silently searching only the first.
    if (!areaQuerySucceeded) {
      const fallbackElements = [];
      const fallbackFailures = [];
      const radius = clamp(options.fallbackRadiusMeters, 300, 5000, REGIONAL_LIMITS.fallbackRadiusMeters);
      for (const seed of group.seeds) {
        const fallbackQuery = buildRegionalOverpassQuery(seed, { radiusMeters: radius });
        const fallbackResponse = await requestOverpass(fallbackQuery, onProgress);
        if (!fallbackResponse.error && Array.isArray(fallbackResponse.payload?.elements)) {
          fallbackElements.push(...fallbackResponse.payload.elements);
          endpoint ||= fallbackResponse.endpoint;
        } else if (fallbackResponse.error) {
          fallbackFailures.push(fallbackResponse.error);
        }
      }
      elements = dedupeElements([fallbackElements]);
      coverage = "各候補点から約" + Math.round(radius) + "mの限定範囲";
      if (!elements.length && fallbackFailures.length) {
        report.warnings.push("候補周辺OSM取得 " + (group.municipality.displayName || primarySeed.name)
          + ": " + [...new Set(fallbackFailures)].join(" / "));
      }
    }

    elementGroups.push(elements);
    const features = extractRegionalFeatures(elements);
    const region = {
      id: group.key,
      prefecture: group.municipality.prefecture || primarySeed.region,
      municipality: group.municipality.municipality,
      displayName: group.municipality.displayName || [primarySeed.region, group.municipality.municipality].filter(Boolean).join(" "),
      relationId: group.municipality.relationId,
      source: endpoint || "OpenStreetMap unavailable",
      coverage,
      areaQuerySucceeded,
      // An OSM query never proves complete real-world coverage.
      complete: false,
      limited: !areaQuerySucceeded || features.truncated || elements.length === 0,
      queriedSeedCount: group.seeds.length,
      seedCoordinates: group.seeds.map((item) => ({ id: item.id, lat: item.lat, lon: item.lon, name: item.name })),
      features
    };
    report.regions.push(region);
    onProgress({
      status: "regional-complete",
      message: (region.displayName || primarySeed.name) + " の地理候補を整理しました。",
      progress: Math.round((index + 1) / groups.length * 100),
      counts: features.counts
    });
  }

  const combined = dedupeElements(elementGroups);
  report.combinedFeatures = extractRegionalFeatures(combined, {
    buildingLimit: REGIONAL_LIMITS.maxBuildings,
    poiLimit: REGIONAL_LIMITS.maxPois
  });
  report.summary = summarizeRegionalReport(report.regions);
  if (report.summary.truncated) {
    report.warnings.push("候補データが取得上限に達しました。一覧は一部であり全件ではありません。");
  }
  report.warnings.push("OpenStreetMapの登録状況は地域差があります。建物色・全交差点・住宅が必ず登録されているわけではありません。");
  report.warnings.push("市区町村境界の取得とOSMタグの登録範囲に依存するため、完全な全件総当たりを保証しません。");
  report.warnings.push("個人宅の特定を避けるため、住宅建物の個別住所・所有者・特定候補の提示は行わず、建物は集計と景観特徴として扱います。");
  report.status = report.regions.length > 0
    && report.regions.every((region) => region.areaQuerySucceeded && !region.features?.truncated
      && (region.features?.counts?.elements || 0) > 0)
    && !report.warnings.some((warning) => /Nominatim|Overpass取得|OSM取得|逆ジオコード/.test(warning))
    ? "complete" : "partial";
  return report;
}

export function selectIntersectionReferenceTargets(regions, limit = 20, separationMeters = 180) {
  const source = (regions || []).flatMap((region) =>
    (region.features?.intersections || []).map((item) => ({ ...item, regionName: region.displayName }))
  ).filter(isValidJapanSeed);
  const priority = (item) =>
    Number(Boolean(item.trafficSignal)) * 500
    + Number(Boolean(item.crossing)) * 250
    + (Number(item.roadArms ?? item.roadCount) || 0) * 20;
  source.sort((a, b) => priority(b) - priority(a));
  const max = Math.round(clamp(limit, 1, 40, 20));
  const separation = clamp(separationMeters, 0, 5000, 180);
  if (!source.length) return [];

  // Use farthest-point sampling after the strongest mapped intersection
  // so reference-image requests are spread across the municipality.
  const selected = [source[0]];
  const remaining = source.slice(1);
  while (selected.length < max && remaining.length) {
    let bestIndex = -1;
    let bestValue = -Infinity;
    for (let index = 0; index < remaining.length; index++) {
      const candidate = remaining[index];
      const nearest = Math.min(...selected.map((item) => haversineMeters(item, candidate)));
      if (nearest < separation) continue;
      const spreadValue = Math.min(nearest, 20000);
      const value = spreadValue + priority(candidate) * 3;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) break;
    selected.push(remaining.splice(bestIndex, 1)[0]);
  }
  return selected;
}

export async function searchMunicipalStreetImages(canvas, report, onProgress = () => {}, options = {}) {
  if (!canvas || !Array.isArray(report?.regions) || !report.regions.length) return [];
  const targets = selectIntersectionReferenceTargets(
    report.regions,
    options.maxIntersections,
    options.separationMeters
  );
  report.streetImageSearchTargets = targets.length;
  report.streetImagePhotos = 0;
  if (!targets.length) return [];
  const endpoint = "https://api.kartaview.org/2.0/photo/";
  const existingIds = new Set((Array.isArray(options.existingPhotos) ? options.existingPhotos : [])
    .filter((photo) => photo?.id).map((photo) => String(photo.id)));
  const collected = new Map();
  let requestIndex = 0;
  let lastRequestAt = 0;

  // Requests are deliberately serialized and spaced to avoid bursts at a public API.
  for (const target of targets) {
    const waitMs = Math.max(0, 1050 - (Date.now() - lastRequestAt));
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
    requestIndex++;
    onProgress({
      status: "regional-street-search",
      message: "市区町村の交差点候補に近い公開道路写真を検索中… "
        + requestIndex + " / " + targets.length
    });
    const params = new URLSearchParams({
      lat: Number(target.lat).toFixed(6),
      lng: Number(target.lon).toFixed(6),
      zoomLevel: "20",
      radius: "120",
      join: "sequence",
      orderBy: "id",
      orderDirection: "desc"
    });
    try {
      lastRequestAt = Date.now();
      const payload = await fetchJsonWithRetry(endpoint + "?" + params.toString(), {
        mode: "cors",
        headers: { Accept: "application/json" },
        cache: "no-cache"
      }, {
        attempts: 2,
        timeoutMs: 18000,
        baseDelayMs: 700,
        maxDelayMs: 2500
      });
      const photos = parseKartaViewPhotos(payload, {
        id: target.id,
        lat: target.lat,
        lon: target.lon,
        geoRank: requestIndex
      }, 3);
      for (const photo of photos) {
        if (!existingIds.has(String(photo.id)) && !collected.has(String(photo.id))) {
          collected.set(String(photo.id), photo);
        }
      }
    } catch (error) {
      const warning = "交差点 " + target.id + " の参照画像を取得できません: "
        + (error?.message || String(error));
      report.warnings ||= [];
      report.warnings.push(warning);
      onProgress({ status: "regional-street-warning", message: warning });
    }
  }

  const photos = [...collected.values()].slice(0, 48);
  report.streetImagePhotos = photos.length;
  if (!photos.length) return [];
  try {
    return await rankKartaViewMatches(canvas, photos, onProgress, { useDino: options.useDino !== false });
  } catch (error) {
    const warning = "交差点参照画像の視覚比較を利用できません: " + (error?.message || String(error));
    report.warnings ||= [];
    report.warnings.push(warning);
    onProgress({ status: "regional-street-warning", message: warning });
    return photos.map((photo) => ({
      ...photo,
      visualMatches: null,
      visualSimilarity: null,
      geoclipImageSimilarity: null,
      dinoImageSimilarity: null,
      visualError: error?.message || String(error)
    }));
  }
}

export function attachRegionalStreetEvidence(report, photos = [], maxDistanceMeters = REGIONAL_LIMITS.referenceLinkDistanceMeters) {
  if (!report || !Array.isArray(report.regions)) return report;
  report.summary ||= {};
  const intersections = report.regions.flatMap((region) => region.features?.intersections || []);
  const seenPhotoIds = new Set();
  const links = [];
  const strongMatches = [];
  const regionByIntersection = new Map();
  for (const region of report.regions) {
    for (const intersection of region.features?.intersections || []) {
      regionByIntersection.set(intersection.id, {
        name: region.displayName || region.municipality || "候補地域",
        seedCoordinates: Array.isArray(region.seedCoordinates) ? region.seedCoordinates : []
      });
    }
  }
  const limit = clamp(maxDistanceMeters, 50, 1500, REGIONAL_LIMITS.referenceLinkDistanceMeters);
  for (const photo of Array.isArray(photos) ? photos : []) {
    // KartaView rank results expose latitude/longitude, not lat/lon.
    const photoPoint = { lat: Number(photo?.latitude ?? photo?.lat), lon: Number(photo?.longitude ?? photo?.lon) };
    const photoId = String(photo?.id || "");
    if (!isValidJapanSeed(photoPoint) || (photoId && seenPhotoIds.has(photoId))) continue;
    if (photoId) seenPhotoIds.add(photoId);
    let closest = null;
    for (const intersection of intersections) {
      const distanceMeters = haversineMeters(photoPoint, intersection);
      if (distanceMeters <= limit && (!closest || distanceMeters < closest.distanceMeters)) {
        closest = { intersection, distanceMeters };
      }
    }
    if (!closest) continue;
    const regionInfo = regionByIntersection.get(closest.intersection.id)
      || { name: "候補地域", seedCoordinates: [] };
    const nearestSeed = regionInfo.seedCoordinates.map((seed) => ({
      ...seed,
      distanceMeters: haversineMeters(seed, closest.intersection)
    })).sort((a, b) => a.distanceMeters - b.distanceMeters)[0] || null;
    const evidence = {
      id: String(photo.id || ""),
      pageUrl: String(photo.pageUrl || ""),
      imageUrl: String(photo.imageUrl || ""),
      thumbUrl: String(photo.thumbUrl || ""),
      candidateId: nearestSeed && nearestSeed.distanceMeters <= 8000 ? String(nearestSeed.id) : null,
      candidateDistanceMeters: nearestSeed ? Math.round(nearestSeed.distanceMeters) : null,
      distanceMeters: Math.round(closest.distanceMeters),
      visualMatches: Number.isFinite(photo.visualMatches) ? photo.visualMatches : null,
      visualSimilarity: Number.isFinite(photo.visualSimilarity) ? photo.visualSimilarity : null,
      geoclipImageSimilarity: Number.isFinite(photo.geoclipImageSimilarity) ? photo.geoclipImageSimilarity : null,
      dinoImageSimilarity: Number.isFinite(photo.dinoImageSimilarity) ? photo.dinoImageSimilarity : null,
      dinoPatch: photo.dinoPatch || null,
      geometricConsistency: Number.isFinite(photo.visualGeometricConsistency) ? photo.visualGeometricConsistency : null,
      intersectionId: closest.intersection.id,
      intersectionLat: closest.intersection.lat,
      intersectionLon: closest.intersection.lon,
      photoLat: photoPoint.lat,
      photoLon: photoPoint.lon,
      regionName: regionInfo.name,
      source: "KartaView"
    };
    const geoConsistent = Number(evidence.geoclipImageSimilarity) >= 0.84;
    const orbConsistent = Number(evidence.visualMatches) >= 4
      && Number(evidence.geometricConsistency) >= 0.45;
    const patch = evidence.dinoPatch || {};
    const dinoConsistent = Number(evidence.dinoImageSimilarity) >= 0.78
      && Number(patch.inliers) >= 8
      && Number(patch.coverage) >= 0.2
      && Number(patch.geometricConsistency) >= 0.45;
    evidence.strongVisualMatch = geoConsistent && (orbConsistent || dinoConsistent);
    if (evidence.strongVisualMatch) {
      strongMatches.push({
        ...evidence,
        matchMethods: [orbConsistent ? "FAST/BRIEF幾何照合" : "", dinoConsistent ? "DINOv2パッチ照合" : ""].filter(Boolean)
      });
    }
    closest.intersection.streetReferences ||= [];
    closest.intersection.streetReferences.push(evidence);
    links.push(evidence);
  }
  for (const region of report.regions) {
    for (const intersection of region.features?.intersections || []) {
      intersection.streetReferences ||= [];
      intersection.streetReferences.sort((a, b) =>
        ((b.dinoPatch?.inliers ?? -1) - (a.dinoPatch?.inliers ?? -1))
        || ((b.visualMatches ?? -1) - (a.visualMatches ?? -1))
        || a.distanceMeters - b.distanceMeters
      );
    }
  }
  report.streetReferences = links;
  report.strongReferenceMatches = strongMatches.sort((a, b) =>
    Number(b.dinoPatch?.inliers || 0) - Number(a.dinoPatch?.inliers || 0)
    || Number(b.visualMatches || 0) - Number(a.visualMatches || 0)
    || Number(b.geoclipImageSimilarity || 0) - Number(a.geoclipImageSimilarity || 0)
  ).slice(0, 20);
  report.summary.streetReferences = links.length;
  report.summary.strongReferenceMatches = report.strongReferenceMatches.length;
  return report;
}
