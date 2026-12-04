'use strict';

// Geographic envelope around the Solomon Islands, including outer islands.
// Tighter limits prevent unrelated coordinates from being pinned to map edges.
const BOUNDS = Object.freeze({ west: 155, east: 170, north: -5, south: -12.5 });

// Settlement coordinates are map references, not a claim that a project site
// is at the centre of its town. Values are decimal latitude/longitude.
const SETTLEMENTS = Object.freeze({
  auki: { label: 'Auki', latitude: -8.76, longitude: 160.70 },
  buala: { label: 'Buala', latitude: -8.16, longitude: 159.62 },
  gizo: { label: 'Gizo', latitude: -8.10, longitude: 156.85 },
  honiara: { label: 'Honiara', latitude: -9.43, longitude: 159.91 },
  kakabona: { label: 'Kakabona', latitude: -9.427615, longitude: 159.914883 },
  kakambona: { label: 'Kakabona', latitude: -9.427615, longitude: 159.914883 },
  kokumbona: { label: 'Kakabona', latitude: -9.427615, longitude: 159.914883 },
  kirakira: { label: 'Kirakira', latitude: -10.44, longitude: 161.88 },
  lata: { label: 'Lata', latitude: -10.71, longitude: 165.83 },
  malango: { label: 'Malango', latitude: -9.433, longitude: 160.050 },
  munda: { label: 'Munda', latitude: -8.33, longitude: 157.27 },
  ngalito: { label: "Ngalito'o", latitude: -9.766667, longitude: 159.883333 },
  ngalato: { label: 'Ngalato', latitude: -9.766667, longitude: 159.883333 },
  noro: { label: 'Noro', latitude: -8.22, longitude: 157.22 },
  taro: { label: 'Taro Island', latitude: -6.72, longitude: 156.43 },
  tigoa: { label: 'Tigoa', latitude: -11.54, longitude: 160.03 },
  tulagi: { label: 'Tulagi', latitude: -9.09, longitude: 160.15 },
});

const PROVINCE_CENTRES = Object.freeze({
  'central province': 'tulagi',
  'choiseul province': 'taro',
  'guadalcanal province': 'honiara',
  'honiara': 'honiara',
  'isabel province': 'buala',
  'makira-ulawa province': 'kirakira',
  'malaita province': 'auki',
  'rennell and bellona province': 'tigoa',
  'temotu province': 'lata',
  'western province': 'gizo',
});

function inSolomonIslandsBounds(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= BOUNDS.south && lat <= BOUNDS.north
    && lon >= BOUNDS.west && lon <= BOUNDS.east;
}

function normalizedText(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function findSettlement(project) {
  const parts = [project?.city, project?.village, project?.specificLocation, project?.location]
    .map(normalizedText).filter(Boolean);
  for (const part of parts) {
    for (const [key, point] of Object.entries(SETTLEMENTS)) {
      if (part === key || part.startsWith(`${key} `) || part.includes(` ${key} `)) return point;
    }
  }
  return null;
}

function resolveProjectCoordinates(project) {
  if (inSolomonIslandsBounds(project?.latitude, project?.longitude)) {
    return { latitude: Number(project.latitude), longitude: Number(project.longitude), coordinateSource: 'project' };
  }

  const settlement = findSettlement(project);
  if (settlement) return { ...settlement, coordinateSource: 'settlement-reference' };

  const province = normalizedText(project?.province || project?.region);
  const key = PROVINCE_CENTRES[province];
  if (key) return { ...SETTLEMENTS[key], coordinateSource: 'province-reference' };

  return { latitude: null, longitude: null, coordinateSource: 'missing' };
}

function validSolomonCoordinateInput(latitude, longitude) {
  return inSolomonIslandsBounds(latitude, longitude);
}

module.exports = { BOUNDS, SETTLEMENTS, inSolomonIslandsBounds, resolveProjectCoordinates, validSolomonCoordinateInput };
