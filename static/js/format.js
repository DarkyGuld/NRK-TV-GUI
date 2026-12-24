/* ==========================================================================
   NRK Nedlaster – formatering av tall og varighet
   Rene formatteringsfunksjoner på nb-NO.
   ========================================================================== */

import { clamp, toFiniteNumber } from './util.js';

const numberFormat0 = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 0 });
const numberFormat1 = new Intl.NumberFormat('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const numberFormat2 = new Intl.NumberFormat('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatSpeed(bytesPerSecond) {
  const bytes = toFiniteNumber(bytesPerSecond);
  if (bytes === null || bytes < 0) return null;
  const mb = bytes / 1048576;
  if (mb === 0) return '0 MB/s';
  if (mb < 0.01) return '< 0,01 MB/s';
  if (mb < 1) return `${numberFormat2.format(mb)} MB/s`;
  if (mb < 100) return `${numberFormat1.format(mb)} MB/s`;
  return `${numberFormat0.format(mb)} MB/s`;
}

export function formatEta(seconds) {
  const value = toFiniteNumber(seconds);
  if (value === null || value < 0) return null;
  const total = Math.round(value);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

// Aktive jobber (nedlasting/behandling) viser aldri 100 % før jobben faktisk er fullført.
export function formatPercent(progress, active = false) {
  const value = clamp(toFiniteNumber(progress) ?? 0, 0, 100);
  if (value > 0 && value < 1) return '< 1 %';
  let rounded = Math.round(value);
  if (active && rounded >= 100) rounded = 99;
  return `${rounded} %`;
}

export function formatDuration(seconds) {
  const value = toFiniteNumber(seconds);
  if (value === null || value < 0) return null;
  const total = Math.round(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function formatIsoDuration(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  const match = text.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i);
  if (!match) return null;
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  return formatDuration(seconds);
}
