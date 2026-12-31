import { fetchJsonWithRetry } from "./network.js?v=0.22.0";

const GSI_ELEVATION_ENDPOINT = "https://cyberjapandata2.gsi.go.jp/general/dem/scripts/getelevation.php";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseGsiElevation(payload) {
  const elevation = Number(payload?.elevation);
  if (!Number.isFinite(elevation) || !payload?.hsrc || String(payload.hsrc) === "-----") return null;
  return { elevation, source: String(payload.hsrc) };
}

export function makeTerrainSampleCoordinates(latitude, longitude, offsetMeters = 220) {
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new RangeError("標高を調べる座標が不正です。");
  }
  const northSouth = Math.max(30, Math.min(1000, Number(offsetMeters) || 220)) / 1000 / 111.32;
  const eastWest = northSouth / Math.max(0.25, Math.cos(lat * Math.PI / 180));
  return [
    { label: "中心", lat, lon },
    { label: "北", lat: lat + northSouth, lon },
    { label: "東", lat, lon: lon + eastWest },
    { label: "南", lat: lat - northSouth, lon },
    { label: "西", lat, lon: lon - eastWest }
  ];
}

export async function sampleTerrainProfiles(candidates, onProgress = () => {}, options = {}) {
  const fastMode = options.fastMode === true;
  const points = (candidates || []).filter((item) =>
    Number.isFinite(item?.lat) && Number.isFinite(item?.lon)
    && item.lat >= 20 && item.lat <= 45.8 && item.lon >= 122 && item.lon <= 154.5
  ).slice(0, fastMode ? 1 : 3);
  const results = [];
  let requestCount = 0;

  for (let candidateIndex = 0; candidateIndex < points.length; candidateIndex++) {
    const candidate = points[candidateIndex];
    const samples = [];
    const allSamplePoints = makeTerrainSampleCoordinates(candidate.lat, candidate.lon);
    const requestedPoints = fastMode ? allSamplePoints.slice(0, 1) : allSamplePoints;
    for (const point of requestedPoints) {
      if (requestCount && !fastMode) await sleep(350);
      requestCount++;
      const params = new URLSearchParams({
        lon: point.lon.toFixed(6),
        lat: point.lat.toFixed(6),
        outtype: "JSON"
      });
      try {
        const data = await fetchJsonWithRetry(GSI_ELEVATION_ENDPOINT + "?" + params.toString(), {
          mode: "cors",
          headers: { Accept: "application/json" }
        }, { attempts: fastMode ? 1 : 2, timeoutMs: fastMode ? 2500 : 12000, baseDelayMs: 500, maxDelayMs: 1800 });
        const parsed = parseGsiElevation(data);
        samples.push({ ...point, ...parsed, available: !!parsed });
      } catch (error) {
        samples.push({ ...point, elevation: null, source: "", available: false,
          error: error?.message || String(error) });
      }
      onProgress({
        status: "terrain",
        message: "国土地理院DEM標高を照合中… 候補 " + (candidateIndex + 1)
          + " / " + points.length + " · " + samples.length + " / " + requestedPoints.length + "地点"
      });
    }
    const valid = samples.filter((sample) => sample.available);
    const elevations = valid.map((sample) => sample.elevation);
    results.push({
      candidateId: candidate.id,
      rank: candidate.geoRank || candidateIndex + 1,
      centerElevation: samples[0]?.available ? samples[0].elevation : null,
      minElevation: elevations.length ? Math.min(...elevations) : null,
      maxElevation: elevations.length ? Math.max(...elevations) : null,
      reliefMeters: elevations.length >= 2
        ? Number((Math.max(...elevations) - Math.min(...elevations)).toFixed(1)) : null,
      source: [...new Set(valid.map((sample) => sample.source))].join(" / "),
      samples,
      warning: valid.length < (fastMode ? 1 : 3) ? "標高データが十分に取得できませんでした。" : ""
    });
  }
  return results;
}
