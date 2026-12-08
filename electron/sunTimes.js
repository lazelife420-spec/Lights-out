// Sunrise and sunset, computed on this PC with no network (sunset-aware
// light rules). The formulas are the standard low-precision solar position
// ones (Astronomical Algorithms, as used by NOAA's calculator): good to about
// a minute between the polar circles, which is all a light rule needs.
//
// - sunEvents(day, location) takes a local calendar day ('YYYY-MM-DD') and
//   { lat, lon } and returns { sunrise, sunset } as epoch ms, or null for an
//   event that does not happen that day (polar day or night).
// - guessLocation(timeZone) gives a rough { lat, lon, label } from the PC's
//   IANA time zone, so sunset works before the user types a place. A guess
//   can be off by 20-40 minutes in wide zones; the editor says so.
//
// Pure: no clock, no I/O.

'use strict';

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const J0 = 0.0009;
const OBLIQUITY = RAD * 23.4397;
// Sun's upper edge at the horizon, with standard refraction.
const HORIZON = RAD * -0.833;

const toDays = ms => ms / DAY_MS - 0.5 + J1970 - J2000;
const fromJulian = j => (j + 0.5 - J1970) * DAY_MS;
const meanAnomaly = d => RAD * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M) {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + RAD * 102.9372 + Math.PI;
}
const declination = L => Math.asin(Math.sin(OBLIQUITY) * Math.sin(L));
const approxTransit = (Ht, lw, n) => J0 + (Ht + lw) / (2 * Math.PI) + n;
const solarTransitJ = (ds, M, L) => J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);

function validLocation(location) {
  return Boolean(location && Number.isFinite(location.lat) && Number.isFinite(location.lon)
    && location.lat >= -90 && location.lat <= 90 && location.lon >= -180 && location.lon <= 180);
}

function parseDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  // 2026-02-30 would roll into March: refuse it.
  if (date.getFullYear() !== Number(m[1]) || date.getMonth() !== Number(m[2]) - 1 || date.getDate() !== Number(m[3])) return null;
  return date;
}

// -> { sunrise: ms | null, sunset: ms | null } | null (bad input)
function sunEvents(day, location) {
  const noon = parseDay(day);
  if (!noon || !validLocation(location)) return null;
  const lw = RAD * -location.lon;
  const phi = RAD * location.lat;
  const d = toDays(noon.getTime());
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = approxTransit(0, lw, n);
  const M = meanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L);
  const Jnoon = solarTransitJ(ds, M, L);
  const cosW = (Math.sin(HORIZON) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (!(cosW >= -1 && cosW <= 1)) return { sunrise: null, sunset: null };
  const w = Math.acos(cosW);
  const Jset = solarTransitJ(approxTransit(w, lw, n), M, L);
  const Jrise = Jnoon - (Jset - Jnoon);
  return { sunrise: Math.round(fromJulian(Jrise)), sunset: Math.round(fromJulian(Jset)) };
}

// The minute a rule runs on a local day: the event plus an offset, rounded
// to the minute. null when the sun does not rise or set that day, or the
// shifted time falls on another local day.
function eventMinute(day, location, event, offsetMinutes = 0) {
  const events = sunEvents(day, location);
  if (!events) return null;
  const at = events[event === 'sunrise' ? 'sunrise' : 'sunset'];
  if (!Number.isFinite(at)) return null;
  const shifted = new Date(Math.round((at + offsetMinutes * 60000) / 60000) * 60000);
  shifted.setSeconds(0, 0);
  const key = `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-${String(shifted.getDate()).padStart(2, '0')}`;
  return key === day ? shifted : null;
}

// A rough place for common time zones: the zone's main city.
const ZONE_PLACES = Object.freeze({
  'America/New_York': [40.71, -74.01, 'New York'], 'America/Toronto': [43.65, -79.38, 'Toronto'],
  'America/Chicago': [41.88, -87.63, 'Chicago'], 'America/Denver': [39.74, -104.99, 'Denver'],
  'America/Phoenix': [33.45, -112.07, 'Phoenix'], 'America/Los_Angeles': [34.05, -118.24, 'Los Angeles'],
  'America/Vancouver': [49.28, -123.12, 'Vancouver'], 'America/Anchorage': [61.22, -149.9, 'Anchorage'],
  'Pacific/Honolulu': [21.31, -157.86, 'Honolulu'], 'America/Halifax': [44.65, -63.57, 'Halifax'],
  'America/Edmonton': [53.55, -113.49, 'Edmonton'], 'America/Winnipeg': [49.9, -97.14, 'Winnipeg'],
  'America/Mexico_City': [19.43, -99.13, 'Mexico City'], 'America/Bogota': [4.71, -74.07, 'Bogota'],
  'America/Lima': [-12.05, -77.04, 'Lima'], 'America/Sao_Paulo': [-23.55, -46.63, 'Sao Paulo'],
  'America/Argentina/Buenos_Aires': [-34.6, -58.38, 'Buenos Aires'], 'America/Santiago': [-33.45, -70.67, 'Santiago'],
  'Europe/London': [51.51, -0.13, 'London'], 'Europe/Dublin': [53.35, -6.26, 'Dublin'],
  'Europe/Lisbon': [38.72, -9.14, 'Lisbon'], 'Europe/Madrid': [40.42, -3.7, 'Madrid'],
  'Europe/Paris': [48.86, 2.35, 'Paris'], 'Europe/Brussels': [50.85, 4.35, 'Brussels'],
  'Europe/Amsterdam': [52.37, 4.9, 'Amsterdam'], 'Europe/Berlin': [52.52, 13.4, 'Berlin'],
  'Europe/Zurich': [47.37, 8.54, 'Zurich'], 'Europe/Rome': [41.9, 12.5, 'Rome'],
  'Europe/Vienna': [48.21, 16.37, 'Vienna'], 'Europe/Prague': [50.08, 14.44, 'Prague'],
  'Europe/Warsaw': [52.23, 21.01, 'Warsaw'], 'Europe/Stockholm': [59.33, 18.07, 'Stockholm'],
  'Europe/Oslo': [59.91, 10.75, 'Oslo'], 'Europe/Copenhagen': [55.68, 12.57, 'Copenhagen'],
  'Europe/Helsinki': [60.17, 24.94, 'Helsinki'], 'Europe/Athens': [37.98, 23.73, 'Athens'],
  'Europe/Istanbul': [41.01, 28.98, 'Istanbul'], 'Europe/Kyiv': [50.45, 30.52, 'Kyiv'],
  'Europe/Moscow': [55.76, 37.62, 'Moscow'], 'Africa/Cairo': [30.04, 31.24, 'Cairo'],
  'Africa/Lagos': [6.52, 3.38, 'Lagos'], 'Africa/Nairobi': [-1.29, 36.82, 'Nairobi'],
  'Africa/Johannesburg': [-26.2, 28.05, 'Johannesburg'], 'Asia/Dubai': [25.2, 55.27, 'Dubai'],
  'Asia/Karachi': [24.86, 67.0, 'Karachi'], 'Asia/Kolkata': [19.08, 72.88, 'Mumbai'],
  'Asia/Dhaka': [23.81, 90.41, 'Dhaka'], 'Asia/Bangkok': [13.76, 100.5, 'Bangkok'],
  'Asia/Jakarta': [-6.21, 106.85, 'Jakarta'], 'Asia/Singapore': [1.35, 103.82, 'Singapore'],
  'Asia/Manila': [14.6, 120.98, 'Manila'], 'Asia/Shanghai': [31.23, 121.47, 'Shanghai'],
  'Asia/Hong_Kong': [22.32, 114.17, 'Hong Kong'], 'Asia/Taipei': [25.03, 121.57, 'Taipei'],
  'Asia/Seoul': [37.57, 126.98, 'Seoul'], 'Asia/Tokyo': [35.68, 139.69, 'Tokyo'],
  'Australia/Perth': [-31.95, 115.86, 'Perth'], 'Australia/Adelaide': [-34.93, 138.6, 'Adelaide'],
  'Australia/Brisbane': [-27.47, 153.03, 'Brisbane'], 'Australia/Sydney': [-33.87, 151.21, 'Sydney'],
  'Australia/Melbourne': [-37.81, 144.96, 'Melbourne'], 'Pacific/Auckland': [-36.85, 174.76, 'Auckland']
});

function guessLocation(timeZone) {
  const place = ZONE_PLACES[String(timeZone || '')];
  return place ? { lat: place[0], lon: place[1], label: place[2] } : null;
}

module.exports = { sunEvents, eventMinute, guessLocation, validLocation, ZONE_PLACES };
