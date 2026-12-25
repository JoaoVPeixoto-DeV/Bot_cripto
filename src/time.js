'use strict';
/* Datas do negócio: America/Sao_Paulo, sem dependência externa. */

const TIME_ZONE = 'America/Sao_Paulo';

function zonedParts(value, timeZone = TIME_ZONE) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Data inválida.');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function offsetMinutes(value, timeZone = TIME_ZONE) {
  const date = value instanceof Date ? value : new Date(value);
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

function parseTimestamp(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  let text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text += 'T00:00:00Z';
  else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) text = text.replace(' ', 'T') + 'Z';
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(text)) text += ':00Z';
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function zonedDateTimeToUtc(value, timeZone = TIME_ZONE) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const [, y, m, d, hh = '00', mm = '00', ss = '00'] = match;
  const date = new Date(`${y}-${m}-${d}`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== `${y}-${m}-${d}`) return null;
  const hour = Number(hh); const minute = Number(mm); const second = Number(ss);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const localAsUtc = Date.UTC(Number(y), Number(m) - 1, Number(d), hour, minute, second);
  let utc = new Date(localAsUtc);
  for (let i = 0; i < 2; i += 1) utc = new Date(localAsUtc - offsetMinutes(utc, timeZone) * 60000);
  return utc;
}

function formatZoned(value, timeZone = TIME_ZONE) {
  const date = value instanceof Date ? value : parseTimestamp(value);
  if (!date) return null;
  const p = zonedParts(date, timeZone);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

function zonedDayKey(value, timeZone = TIME_ZONE) {
  const date = value instanceof Date ? value : parseTimestamp(value);
  if (!date) return null;
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function zonedDayStart(day, timeZone = TIME_ZONE) {
  return zonedDateTimeToUtc(`${day}T00:00`, timeZone);
}

function nextDay(day) {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function zonedDayEnd(day, timeZone = TIME_ZONE) {
  const next = nextDay(day);
  return next ? zonedDayStart(next, timeZone) : null;
}

module.exports = {
  TIME_ZONE, zonedParts, offsetMinutes, parseTimestamp, zonedDateTimeToUtc,
  formatZoned, zonedDayKey, zonedDayStart, zonedDayEnd, nextDay,
};
