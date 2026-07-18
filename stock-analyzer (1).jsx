import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  Area, Line, Bar, Cell, ReferenceLine, ReferenceArea, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ComposedChart, LineChart
} from "recharts";
import { Search, TrendingUp, TrendingDown, Activity, ChevronRight, ChevronDown, LayoutGrid, GitCompare, PieChart, Flame, Building2, Gauge, Info, StickyNote, CalendarClock } from "lucide-react";

const COMPARE_COLORS = ["#E8A33D", "#3DDC84", "#6FA8FF", "#FF5C5C"];
const SECTOR_PALETTE = ["#E8A33D", "#3DDC84", "#6FA8FF", "#FF5C5C", "#B37FEB", "#4FD1C5", "#F6AD55", "#F687B3", "#68D391", "#63B3ED", "#FC8181", "#D6BCFA"];

// ---------- Palette / tokens ----------
const COL = {
  bg: "#0B0E11",
  panel: "#12161C",
  panel2: "#161B22",
  border: "#232830",
  text: "#E8EAED",
  muted: "#7A8390",
  faint: "#4B5460",
  up: "#3DDC84",
  down: "#FF5C5C",
  amber: "#E8A33D",
};

// ---------- Deterministic pseudo-random walk (seeded) ----------
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genSeries(base, seedNum, days = 180, drift = 0.0003, vol = 0.018) {
  const rand = mulberry32(seedNum);
  let prevClose = base;
  const out = [];
  const today = new Date();
  for (let i = days; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const shock = (rand() - 0.5) * 2 * vol;
    const close = Math.max(1, prevClose * (1 + drift + shock));
    // Open gaps randomly (either direction) from the prior close — this is
    // what actually makes close land above OR below open on a given day.
    const gap = (rand() - 0.5) * vol * 0.6 * prevClose;
    const open = Math.max(0.5, prevClose + gap);
    const dayVol = Math.abs(close - open) + Math.abs(rand() - 0.5) * vol * close * 0.5;
    const high = Math.max(open, close) + dayVol * 0.5 * rand();
    const low = Math.min(open, close) - dayVol * 0.5 * rand();
    out.push({
      date: d.toISOString().slice(0, 10),
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      open: +open.toFixed(2),
      close: +close.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      volume: Math.floor(8_000_000 + rand() * 40_000_000),
    });
    prevClose = close;
  }
  return out;
}

function withMA(series, window = 20) {
  return series.map((pt, i) => {
    if (i < window - 1) return { ...pt, ma: null };
    const slice = series.slice(i - window + 1, i + 1);
    const avg = slice.reduce((s, p) => s + p.close, 0) / window;
    return { ...pt, ma: +avg.toFixed(2) };
  });
}

// Simulated intraday series for the 1D timeframe — 15-minute bars across a
// standard 9:30–16:00 session (26 points). Live intraday isn't wired up
// (see the note near the range buttons for why), so 1D always uses this.
function genIntradaySeries(base, seedNum) {
  const rand = mulberry32(seedNum + 313);
  let prevClose = base * (0.995 + rand() * 0.01); // small gap from prior close
  const out = [];
  let hour = 9, minute = 30;
  for (let i = 0; i < 26; i++) {
    const shock = (rand() - 0.5) * 2 * 0.004;
    const close = Math.max(0.5, prevClose * (1 + shock));
    const gap = (rand() - 0.5) * 0.002 * prevClose;
    const open = Math.max(0.25, prevClose + gap);
    const dayVol = Math.abs(close - open) + Math.abs(rand() - 0.5) * 0.003 * close;
    const high = Math.max(open, close) + dayVol * 0.5 * rand();
    const low = Math.min(open, close) - dayVol * 0.5 * rand();
    const label = `${hour}:${minute.toString().padStart(2, "0")}`;
    out.push({
      date: label,
      label,
      open: +open.toFixed(2),
      close: +close.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      volume: Math.floor(200_000 + rand() * 2_000_000),
    });
    prevClose = close;
    minute += 15;
    if (minute >= 60) { minute -= 60; hour += 1; }
  }
  return withMA(out, 8); // shorter MA window makes sense at this granularity
}

// ---------- Technical indicators ----------

function emaArray(values, period) {
  const k = 2 / (period + 1);
  const out = [];
  let prev;
  values.forEach((v, i) => {
    if (i === 0) { out.push(v); prev = v; return; }
    const e = v * k + prev * (1 - k);
    out.push(e);
    prev = e;
  });
  return out;
}

function computeBollinger(series, period = 20, mult = 2) {
  return series.map((p, i) => {
    if (i < period - 1) return { ...p, bbMid: null, bbUpper: null, bbLower: null };
    const slice = series.slice(i - period + 1, i + 1).map((s) => s.close);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
    const sd = Math.sqrt(variance);
    return { ...p, bbMid: +mean.toFixed(2), bbUpper: +(mean + mult * sd).toFixed(2), bbLower: +(mean - mult * sd).toFixed(2) };
  });
}

function computeRSI(series, period = 14) {
  const closes = series.map((p) => p.close);
  const rsi = new Array(closes.length).fill(null);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
      if (i === period) {
        const rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
        rsi[i] = avgLoss === 0 ? 100 : +(100 - 100 / (1 + rs)).toFixed(2);
      }
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      const rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
      rsi[i] = avgLoss === 0 ? 100 : +(100 - 100 / (1 + rs)).toFixed(2);
    }
  }
  return series.map((p, i) => ({ ...p, rsi: rsi[i] }));
}

function computeMACD(series, fast = 12, slow = 26, signalPeriod = 9) {
  const closes = series.map((p) => p.close);
  const emaFast = emaArray(closes, fast);
  const emaSlow = emaArray(closes, slow);
  const macdLine = closes.map((_, i) => emaFast[i] - emaSlow[i]);
  const signalLine = emaArray(macdLine, signalPeriod);
  return series.map((p, i) => ({
    ...p,
    macd: +macdLine[i].toFixed(3),
    signal: +signalLine[i].toFixed(3),
    hist: +(macdLine[i] - signalLine[i]).toFixed(3),
  }));
}

// Fast Stochastic Oscillator: %K from the close's position within the
// period's high/low range, %D is a 3-period SMA of %K.
function computeStochastic(series, period = 14, dPeriod = 3) {
  const withK = series.map((p, i) => {
    if (i < period - 1) return { ...p, stochK: null };
    const slice = series.slice(i - period + 1, i + 1);
    const lowestLow = Math.min(...slice.map((s) => s.low));
    const highestHigh = Math.max(...slice.map((s) => s.high));
    const range = highestHigh - lowestLow || 0.01;
    return { ...p, stochK: +(((p.close - lowestLow) / range) * 100).toFixed(2) };
  });
  return withK.map((p, i) => {
    if (p.stochK == null) return { ...p, stochD: null };
    const window = withK.slice(Math.max(0, i - dPeriod + 1), i + 1).map((s) => s.stochK).filter((v) => v != null);
    if (window.length < dPeriod) return { ...p, stochD: null };
    return { ...p, stochD: +(window.reduce((a, b) => a + b, 0) / window.length).toFixed(2) };
  });
}

// Average True Range (Wilder's smoothing) — a volatility measure, not
// directional. Larger values mean bigger daily swings.
function computeATR(series, period = 14) {
  const trueRanges = series.map((p, i) => {
    if (i === 0) return p.high - p.low;
    const prevClose = series[i - 1].close;
    return Math.max(p.high - p.low, Math.abs(p.high - prevClose), Math.abs(p.low - prevClose));
  });
  const atr = new Array(trueRanges.length).fill(null);
  let avg = 0;
  for (let i = 0; i < trueRanges.length; i++) {
    if (i < period) {
      avg += trueRanges[i] / period;
      if (i === period - 1) atr[i] = +avg.toFixed(3);
    } else {
      avg = (avg * (period - 1) + trueRanges[i]) / period;
      atr[i] = +avg.toFixed(3);
    }
  }
  return series.map((p, i) => ({ ...p, atr: atr[i] }));
}

// On-Balance Volume — running total that adds the day's volume on an up
// close and subtracts it on a down close. Direction of the OBV line matters
// more than its absolute level.
function computeOBV(series) {
  let obv = 0;
  return series.map((p, i) => {
    if (i === 0) return { ...p, obv: 0 };
    const prev = series[i - 1];
    if (p.close > prev.close) obv += p.volume;
    else if (p.close < prev.close) obv -= p.volume;
    return { ...p, obv };
  });
}

// Estimated buy/sell volume split, via the Close Location Value (the same
// heuristic behind Chaikin Money Flow / the Accumulation-Distribution
// Line): where the close sits within that day's high-low range decides how
// much of the day's volume gets attributed to buying vs. selling pressure.
// This is NOT real trade-by-trade order flow — that needs Level 2/tick data
// no free API here provides — it's an approximation from OHLCV alone.
function computeBuySellVolume(series) {
  return series.map((p) => {
    const range = p.high - p.low || 0.01;
    const clv = ((p.close - p.low) - (p.high - p.close)) / range; // -1..1
    const buyRatio = (clv + 1) / 2;
    const buyVolume = Math.round(p.volume * buyRatio);
    const sellVolume = p.volume - buyVolume;
    return { ...p, buyVolume, sellVolume };
  });
}

// ---------- Composite technical rating ----------
// Combines 10 well-known indicators into one -100..+100 score, in the same
// spirit as TradingView/Investing.com's "Technical Rating" gauges: five
// trend-following tools (bullish when price/fast average is above its
// reference) and five mean-reversion tools (bullish when oversold, bearish
// when overbought). Each casts one vote; the score is the average.

function computeSMASeries(series, period) {
  return series.map((p, i) => {
    if (i < period - 1) return null;
    const slice = series.slice(i - period + 1, i + 1);
    return slice.reduce((s, x) => s + x.close, 0) / period;
  });
}

function computeCCISeries(series, period = 20) {
  const tp = series.map((p) => (p.high + p.low + p.close) / 3);
  return series.map((p, i) => {
    if (i < period - 1) return null;
    const slice = tp.slice(i - period + 1, i + 1);
    const sma = slice.reduce((a, b) => a + b, 0) / period;
    const meanDev = slice.reduce((a, b) => a + Math.abs(b - sma), 0) / period;
    if (meanDev === 0) return 0;
    return (tp[i] - sma) / (0.015 * meanDev);
  });
}

function computeWilliamsRSeries(series, period = 14) {
  return series.map((p, i) => {
    if (i < period - 1) return null;
    const slice = series.slice(i - period + 1, i + 1);
    const hh = Math.max(...slice.map((s) => s.high));
    const ll = Math.min(...slice.map((s) => s.low));
    const range = hh - ll || 0.01;
    return ((hh - p.close) / range) * -100;
  });
}

// `series` must already carry ma (SMA20, from withMA), rsi, stochK, macd,
// signal, bbUpper/bbLower, and obv — i.e. it's been through the same
// computeBollinger/computeRSI/computeMACD/computeStochastic/computeOBV
// chain used elsewhere, just on a long-enough history for 50-period tools.
function computeSignalSummary(series) {
  if (!series || series.length < 21) return null;
  const closes = series.map((p) => p.close);
  const i = series.length - 1;
  const last = series[i];

  const sma50 = computeSMASeries(series, 50)[i];
  const ema9 = emaArray(closes, 9)[i];
  const ema21 = emaArray(closes, 21)[i];
  const cci = computeCCISeries(series, 20)[i];
  const willR = computeWilliamsRSeries(series, 14)[i];
  const obvPrev = series[Math.max(0, i - 5)].obv;

  const signals = [];
  const vote = (name, group, v, detail) => signals.push({ name, group, vote: v, detail });

  vote("SMA20", "Trend", last.ma != null ? (last.close > last.ma ? 1 : last.close < last.ma ? -1 : 0) : 0,
    last.ma != null ? `Price ${last.close > last.ma ? "above" : "below"} SMA20` : "Insufficient data");
  vote("SMA50", "Trend", sma50 != null ? (last.close > sma50 ? 1 : last.close < sma50 ? -1 : 0) : 0,
    sma50 != null ? `Price ${last.close > sma50 ? "above" : "below"} SMA50` : "Insufficient data");
  vote("EMA 9/21 Cross", "Trend", ema9 > ema21 ? 1 : ema9 < ema21 ? -1 : 0,
    ema9 > ema21 ? "EMA9 above EMA21" : "EMA9 below EMA21");
  vote("MACD", "Trend", last.macd != null ? (last.macd > last.signal ? 1 : last.macd < last.signal ? -1 : 0) : 0,
    last.macd != null ? (last.macd > last.signal ? "Line above signal" : "Line below signal") : "Insufficient data");
  vote("Bollinger Position", "Trend", last.bbUpper != null ? (last.close > last.bbUpper ? -1 : last.close < last.bbLower ? 1 : 0) : 0,
    last.bbUpper != null ? (last.close > last.bbUpper ? "Above upper band" : last.close < last.bbLower ? "Below lower band" : "Within bands") : "Insufficient data");

  vote("RSI (14)", "Momentum", last.rsi != null ? (last.rsi < 30 ? 1 : last.rsi > 70 ? -1 : 0) : 0,
    last.rsi != null ? `Reading ${last.rsi.toFixed(1)}` : "Insufficient data");
  vote("Stochastic", "Momentum", last.stochK != null ? (last.stochK < 20 ? 1 : last.stochK > 80 ? -1 : 0) : 0,
    last.stochK != null ? `%K ${last.stochK.toFixed(1)}` : "Insufficient data");
  vote("Williams %R", "Momentum", willR != null ? (willR < -80 ? 1 : willR > -20 ? -1 : 0) : 0,
    willR != null ? `Reading ${willR.toFixed(1)}` : "Insufficient data");
  vote("CCI (20)", "Momentum", cci != null ? (cci < -100 ? 1 : cci > 100 ? -1 : 0) : 0,
    cci != null ? `Reading ${cci.toFixed(0)}` : "Insufficient data");

  vote("OBV Trend", "Volume", last.obv > obvPrev ? 1 : last.obv < obvPrev ? -1 : 0,
    last.obv > obvPrev ? "Rising (accumulation)" : last.obv < obvPrev ? "Falling (distribution)" : "Flat");

  const score = Math.round((signals.reduce((s, x) => s + x.vote, 0) / signals.length) * 100);
  let rating;
  if (score <= -60) rating = "Strong Sell";
  else if (score <= -20) rating = "Sell";
  else if (score < 20) rating = "Neutral";
  else if (score < 60) rating = "Buy";
  else rating = "Strong Buy";

  return { score, rating, signals };
}

function computeSignalSummaryHistory(series) {
  const history = [];
  if (!series || series.length < 21) return history;
  for (let i = 20; i < series.length; i++) {
    const prefix = series.slice(0, i + 1);
    let d = computeBollinger(prefix);
    d = computeRSI(d);
    d = computeMACD(d);
    d = computeStochastic(d);
    d = computeOBV(d);
    const summary = computeSignalSummary(d);
    if (!summary) continue;
    history.push({
      label: prefix[prefix.length - 1].label,
      score: summary.score,
      rating: summary.rating,
      close: prefix[prefix.length - 1].close,
    });
  }
  return history;
}

function getTechnicalRatingForStock(stock) {
  if (!stock?.series || stock.series.length < 21) return { rating: "Neutral", score: 0 };
  let d = computeBollinger(stock.series);
  d = computeRSI(d);
  d = computeMACD(d);
  d = computeStochastic(d);
  d = computeOBV(d);
  return computeSignalSummary(d) || { rating: "Neutral", score: 0 };
}

// Pearson correlation of daily returns — used by the Portfolio view to show
// how closely a set of symbols move together.
function pearsonCorrelation(seriesA, seriesB) {
  const len = Math.min(seriesA.length, seriesB.length);
  const a = seriesA.slice(-len), b = seriesB.slice(-len);
  const retA = [], retB = [];
  for (let i = 1; i < len; i++) {
    retA.push((a[i].close - a[i - 1].close) / a[i - 1].close);
    retB.push((b[i].close - b[i - 1].close) / b[i - 1].close);
  }
  const n = retA.length;
  if (n === 0) return 0;
  const meanA = retA.reduce((s, v) => s + v, 0) / n;
  const meanB = retB.reduce((s, v) => s + v, 0) / n;
  let cov = 0, varA = 0, varB = 0;
  for (let i = 0; i < n; i++) {
    cov += (retA[i] - meanA) * (retB[i] - meanB);
    varA += (retA[i] - meanA) ** 2;
    varB += (retB[i] - meanB) ** 2;
  }
  const denom = Math.sqrt(varA * varB);
  return denom === 0 ? 0 : cov / denom;
}

// ---------- Upcoming events (earnings calendar) ----------
// This shows scheduled corporate events — known dates, not a price
// forecast. Simulated mode picks an illustrative date and says so
// explicitly; it is never presented as a real date for a real company.
function genSimulatedEarnings(stock) {
  const rand = mulberry32(stock.seed + 909);
  const daysOut = 20 + Math.floor(rand() * 70); // ~20-90 days out
  const date = new Date();
  date.setDate(date.getDate() + daysOut);
  const quarter = Math.floor((date.getMonth() / 3)) + 1;
  return { date: date.toISOString().slice(0, 10), daysOut, quarter, year: date.getFullYear() };
}

function useLiveEarnings(symbol, enabled) {
  const [state, setState] = useState({ loading: false, error: null, events: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(`/api/earnings?symbol=${symbol}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.error) throw new Error(json.error);
        setState({ loading: false, error: null, events: json.events || [] });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ loading: false, error: err.message, events: null });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, enabled]);
  return state;
}

function daysUntil(dateStr) {
  const target = new Date(dateStr + "T00:00:00");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((target - now) / (24 * 60 * 60 * 1000));
}

function formatEarningsHour(hour) {
  if (hour === "bmo") return "Before market open";
  if (hour === "amc") return "After market close";
  if (hour === "dmh") return "During market hours";
  return "Time not specified";
}

// ---------- Per-symbol notes ----------
// Tries window.storage first (available when this runs as a Claude
// artifact — persists per-user, no backend needed). Falls back to
// localStorage, which is what applies once this component is copied into
// your own deployed Next.js app, where window.storage won't exist but a
// real browser's localStorage works fine.
const NOTE_KEY_PREFIX = "notes:";

async function saveNoteToStorage(symbol, text) {
  const key = `${NOTE_KEY_PREFIX}${symbol}`;
  const payload = JSON.stringify({ text, updatedAt: new Date().toISOString() });
  if (typeof window !== "undefined" && window.storage) {
    try {
      await window.storage.set(key, payload, false);
      return true;
    } catch (e) {
      // fall through to localStorage
    }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem(key, payload);
      return true;
    } catch (e) {
      // storage unavailable/full — note just won't persist
    }
  }
  return false;
}

async function loadNoteFromStorage(symbol) {
  const key = `${NOTE_KEY_PREFIX}${symbol}`;
  if (typeof window !== "undefined" && window.storage) {
    try {
      const res = await window.storage.get(key, false);
      if (res && res.value) return JSON.parse(res.value);
    } catch (e) {
      // key doesn't exist yet — fall through
    }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (e) {
      // ignore
    }
  }
  return null;
}

async function deleteNoteFromStorage(symbol) {
  const key = `${NOTE_KEY_PREFIX}${symbol}`;
  if (typeof window !== "undefined" && window.storage) {
    try {
      await window.storage.delete(key, false);
    } catch (e) {
      // ignore
    }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      // ignore
    }
  }
}

async function listNotedSymbols() {
  const found = new Set();
  if (typeof window !== "undefined" && window.storage) {
    try {
      const res = await window.storage.list(NOTE_KEY_PREFIX, false);
      (res?.keys || []).forEach((k) => found.add(k.replace(NOTE_KEY_PREFIX, "")));
      return found;
    } catch (e) {
      // fall through to localStorage
    }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      Object.keys(window.localStorage).forEach((k) => {
        if (k.startsWith(NOTE_KEY_PREFIX)) found.add(k.replace(NOTE_KEY_PREFIX, ""));
      });
    } catch (e) {
      // ignore
    }
  }
  return found;
}

// ---------- Live data (hits the /api/quote, /api/history routes from
// backend/ — see backend/README.md). /api/quote is backed by Finnhub
// (generous free tier, good for frequent checks); /api/history is backed
// by Alpha Vantage (tight 25/day free tier, fine since daily bars only
// change once a day). These are same-origin calls, so they only resolve
// when this component is running inside that Next.js app. In this artifact
// preview there is no outbound network access, so Live mode will show a
// connection error here — that's expected, not a bug. ----------

function dateToLabel(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

async function fetchQuote(symbol) {
  const res = await fetch(`/api/quote?symbol=${symbol}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  return json;
}

async function fetchHistory(symbol, days) {
  const res = await fetch(`/api/history?symbol=${symbol}&days=${days}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  return json.history.map((h) => ({ ...h, label: dateToLabel(h.date) }));
}

// Single-symbol live quote + history, used by the detail view.
function useLiveStock(symbol, days, enabled) {
  const [state, setState] = useState({ loading: false, error: null, quote: null, history: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.all([fetchQuote(symbol), fetchHistory(symbol, days)])
      .then(([quote, history]) => {
        if (cancelled) return;
        setState({ loading: false, error: null, quote, history: withMA(history) });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ loading: false, error: err.message, quote: null, history: null });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, days, enabled]);
  return state;
}

// Multi-symbol live history for compare mode. Fetched sequentially with a
// stagger because Alpha Vantage's free tier allows only 5 requests/minute.
function useLiveHistories(symbols, days, enabled) {
  const [state, setState] = useState({ loading: false, error: null, data: {} });
  const key = symbols.join(",");
  useEffect(() => {
    if (!enabled || symbols.length === 0) {
      setState({ loading: false, error: null, data: {} });
      return;
    }
    let cancelled = false;
    setState({ loading: true, error: null, data: {} });
    (async () => {
      const data = {};
      let error = null;
      for (const sym of symbols) {
        try {
          data[sym] = await fetchHistory(sym, days);
        } catch (err) {
          error = `${sym}: ${err.message}`;
        }
        await new Promise((r) => setTimeout(r, 900));
      }
      if (!cancelled) setState({ loading: false, error, data });
    })();
    return () => {
      cancelled = true;
    };
  }, [key, days, enabled]);
  return state;
}

const UNIVERSE = [
  { symbol: "AAPL", name: "Apple Inc.", sector: "Technology", base: 214, seed: 11 },
  { symbol: "MSFT", name: "Microsoft Corp.", sector: "Technology", base: 441, seed: 22 },
  { symbol: "NVDA", name: "NVIDIA Corp.", sector: "Semiconductors", base: 132, seed: 33 },
  { symbol: "GOOGL", name: "Alphabet Inc.", sector: "Communication", base: 178, seed: 44 },
  { symbol: "AMZN", name: "Amazon.com Inc.", sector: "Consumer Disc.", base: 196, seed: 55 },
  { symbol: "TSLA", name: "Tesla Inc.", sector: "Automotive", base: 248, seed: 66 },
  { symbol: "META", name: "Meta Platforms", sector: "Communication", base: 512, seed: 77 },
  { symbol: "AMD", name: "Advanced Micro Devices", sector: "Semiconductors", base: 152, seed: 88 },
  { symbol: "ORCL", name: "Oracle Corp.", sector: "Technology", base: 142, seed: 101 },
  { symbol: "IBM", name: "International Business Machines", sector: "Technology", base: 188, seed: 102 },
  { symbol: "CRM", name: "Salesforce Inc.", sector: "Technology", base: 264, seed: 103 },
  { symbol: "CSCO", name: "Cisco Systems Inc.", sector: "Technology", base: 48, seed: 104 },
  { symbol: "ACN", name: "Accenture plc", sector: "Technology", base: 344, seed: 105 },
  { symbol: "INTC", name: "Intel Corp.", sector: "Semiconductors", base: 24, seed: 106 },
  { symbol: "AVGO", name: "Broadcom Inc.", sector: "Semiconductors", base: 202, seed: 107 },
  { symbol: "QCOM", name: "QUALCOMM Inc.", sector: "Semiconductors", base: 164, seed: 108 },
  { symbol: "TXN", name: "Texas Instruments Inc.", sector: "Semiconductors", base: 182, seed: 109 },
  { symbol: "TSM", name: "Taiwan Semiconductor", sector: "Semiconductors", base: 160, seed: 110 },
  { symbol: "ADBE", name: "Adobe Inc.", sector: "Technology", base: 515, seed: 111 },
  { symbol: "PYPL", name: "PayPal Holdings Inc.", sector: "Fintech", base: 69, seed: 112 },
  { symbol: "SQ", name: "Block Inc.", sector: "Fintech", base: 73, seed: 113 },
  { symbol: "SNOW", name: "Snowflake Inc.", sector: "Technology", base: 179, seed: 114 },
  { symbol: "PLTR", name: "Palantir Technologies", sector: "Technology", base: 21, seed: 115 },
  { symbol: "NOW", name: "ServiceNow Inc.", sector: "Technology", base: 776, seed: 116 },
  { symbol: "SAP", name: "SAP SE", sector: "Technology", base: 218, seed: 117 },
  { symbol: "ASML", name: "ASML Holding", sector: "Technology", base: 764, seed: 118 },
  { symbol: "ADP", name: "Automatic Data Processing", sector: "Technology", base: 293, seed: 119 },
  { symbol: "AMAT", name: "Applied Materials Inc.", sector: "Semiconductors", base: 182, seed: 120 },
  { symbol: "LRCX", name: "Lam Research Corp.", sector: "Semiconductors", base: 760, seed: 121 },
  { symbol: "KLAC", name: "KLA Corp.", sector: "Semiconductors", base: 739, seed: 122 },
  { symbol: "NXPI", name: "NXP Semiconductors", sector: "Semiconductors", base: 224, seed: 123 },
  { symbol: "MCHP", name: "Microchip Technology", sector: "Semiconductors", base: 84, seed: 124 },
  { symbol: "FTNT", name: "Fortinet Inc.", sector: "Technology", base: 74, seed: 125 },
  { symbol: "PANW", name: "Palo Alto Networks", sector: "Technology", base: 181, seed: 126 },
  { symbol: "ZS", name: "Zscaler Inc.", sector: "Technology", base: 211, seed: 127 },
  { symbol: "CTAS", name: "Cintas Corp.", sector: "Industrials", base: 609, seed: 128 },
  { symbol: "CDNS", name: "Cadence Design Systems", sector: "Technology", base: 295, seed: 129 },
  { symbol: "DOCU", name: "DocuSign Inc.", sector: "Technology", base: 78, seed: 130 },
  { symbol: "TEAM", name: "Atlassian Corp.", sector: "Technology", base: 261, seed: 131 },
  { symbol: "FISV", name: "Fiserv Inc.", sector: "Technology", base: 122, seed: 132 },
  { symbol: "WDAY", name: "Workday Inc.", sector: "Technology", base: 254, seed: 133 },
  { symbol: "UBER", name: "Uber Technologies Inc.", sector: "Consumer Disc.", base: 72, seed: 134 },
  { symbol: "LYFT", name: "Lyft Inc.", sector: "Consumer Disc.", base: 16, seed: 135 },
  { symbol: "SNAP", name: "Snap Inc.", sector: "Communication", base: 12, seed: 136 },
  { symbol: "HOOD", name: "Robinhood Markets", sector: "Fintech", base: 17, seed: 137 },
  { symbol: "COIN", name: "Coinbase Global", sector: "Fintech", base: 261, seed: 138 },
  { symbol: "ROKU", name: "Roku Inc.", sector: "Communication", base: 67, seed: 139 },
  { symbol: "DIS", name: "The Walt Disney Co.", sector: "Communication", base: 111, seed: 140 },
  { symbol: "NFLX", name: "Netflix Inc.", sector: "Communication", base: 616, seed: 141 },
  { symbol: "PARA", name: "Paramount Global", sector: "Communication", base: 12, seed: 142 },
  { symbol: "EA", name: "Electronic Arts Inc.", sector: "Communication", base: 146, seed: 143 },
  { symbol: "TTWO", name: "Take-Two Interactive", sector: "Communication", base: 140, seed: 144 },
  { symbol: "JNJ", name: "Johnson & Johnson", sector: "Healthcare", base: 158, seed: 145 },
  { symbol: "PFE", name: "Pfizer Inc.", sector: "Healthcare", base: 26, seed: 146 },
  { symbol: "MRK", name: "Merck & Co.", sector: "Healthcare", base: 110, seed: 147 },
  { symbol: "UNH", name: "UnitedHealth Group", sector: "Healthcare", base: 502, seed: 148 },
  { symbol: "LLY", name: "Eli Lilly and Co.", sector: "Healthcare", base: 801, seed: 149 },
  { symbol: "ABBV", name: "AbbVie Inc.", sector: "Healthcare", base: 156, seed: 150 },
  { symbol: "CVS", name: "CVS Health Corp.", sector: "Healthcare", base: 73, seed: 151 },
  { symbol: "DHR", name: "Danaher Corp.", sector: "Healthcare", base: 205, seed: 152 },
  { symbol: "TMO", name: "Thermo Fisher Scientific", sector: "Healthcare", base: 533, seed: 153 },
  { symbol: "BMY", name: "Bristol Myers Squibb", sector: "Healthcare", base: 46, seed: 154 },
  { symbol: "REGN", name: "Regeneron Pharmaceuticals", sector: "Healthcare", base: 800, seed: 155 },
  { symbol: "ISRG", name: "Intuitive Surgical", sector: "Healthcare", base: 357, seed: 156 },
  { symbol: "IDXX", name: "IDEXX Laboratories", sector: "Healthcare", base: 432, seed: 157 },
  { symbol: "ZTS", name: "Zoetis Inc.", sector: "Healthcare", base: 171, seed: 158 },
  { symbol: "CMCSA", name: "Comcast Corp.", sector: "Communication", base: 41, seed: 159 },
  { symbol: "VZ", name: "Verizon Communications", sector: "Communication", base: 40, seed: 160 },
  { symbol: "T", name: "AT&T Inc.", sector: "Communication", base: 16, seed: 161 },
  { symbol: "TMUS", name: "T-Mobile US Inc.", sector: "Communication", base: 163, seed: 162 },
  { symbol: "V", name: "Visa Inc.", sector: "Financials", base: 265, seed: 163 },
  { symbol: "MA", name: "Mastercard Inc.", sector: "Financials", base: 451, seed: 164 },
  { symbol: "JPM", name: "JPMorgan Chase & Co.", sector: "Financials", base: 213, seed: 165 },
  { symbol: "BAC", name: "Bank of America Corp.", sector: "Financials", base: 38, seed: 166 },
  { symbol: "GS", name: "Goldman Sachs Group", sector: "Financials", base: 517, seed: 167 },
  { symbol: "C", name: "Citigroup Inc.", sector: "Financials", base: 72, seed: 168 },
  { symbol: "MS", name: "Morgan Stanley", sector: "Financials", base: 105, seed: 169 },
  { symbol: "AXP", name: "American Express Co.", sector: "Financials", base: 226, seed: 170 },
  { symbol: "BLK", name: "BlackRock Inc.", sector: "Financials", base: 979, seed: 171 },
  { symbol: "SPGI", name: "S&P Global Inc.", sector: "Financials", base: 458, seed: 172 },
  { symbol: "ICE", name: "Intercontinental Exchange", sector: "Financials", base: 140, seed: 173 },
  { symbol: "SCHW", name: "Charles Schwab Corp.", sector: "Financials", base: 71, seed: 174 },
  { symbol: "BRK.B", name: "Berkshire Hathaway", sector: "Financials", base: 438, seed: 175 },
  { symbol: "CAT", name: "Caterpillar Inc.", sector: "Industrials", base: 347, seed: 176 },
  { symbol: "DE", name: "Deere & Co.", sector: "Industrials", base: 392, seed: 177 },
  { symbol: "GE", name: "General Electric Co.", sector: "Industrials", base: 161, seed: 178 },
  { symbol: "HON", name: "Honeywell International", sector: "Industrials", base: 214, seed: 179 },
  { symbol: "UPS", name: "United Parcel Service", sector: "Industrials", base: 133, seed: 180 },
  { symbol: "LMT", name: "Lockheed Martin Corp.", sector: "Industrials", base: 471, seed: 181 },
  { symbol: "RTX", name: "RTX Corp.", sector: "Industrials", base: 108, seed: 182 },
  { symbol: "BA", name: "Boeing Co.", sector: "Industrials", base: 190, seed: 183 },
  { symbol: "NOC", name: "Northrop Grumman Corp.", sector: "Industrials", base: 500, seed: 184 },
  { symbol: "GD", name: "General Dynamics Corp.", sector: "Industrials", base: 278, seed: 185 },
  { symbol: "F", name: "Ford Motor Co.", sector: "Automotive", base: 12, seed: 186 },
  { symbol: "GM", name: "General Motors Co.", sector: "Automotive", base: 43, seed: 187 },
  { symbol: "HMC", name: "Honda Motor Co.", sector: "Automotive", base: 29, seed: 188 },
  { symbol: "TM", name: "Toyota Motor Corp.", sector: "Automotive", base: 167, seed: 189 },
  { symbol: "XOM", name: "Exxon Mobil Corp.", sector: "Energy", base: 115, seed: 190 },
  { symbol: "CVX", name: "Chevron Corp.", sector: "Energy", base: 164, seed: 191 },
  { symbol: "SLB", name: "Schlumberger Ltd.", sector: "Energy", base: 57, seed: 192 },
  { symbol: "COP", name: "ConocoPhillips", sector: "Energy", base: 113, seed: 193 },
  { symbol: "OXY", name: "Occidental Petroleum", sector: "Energy", base: 53, seed: 194 },
  { symbol: "EOG", name: "EOG Resources Inc.", sector: "Energy", base: 120, seed: 195 },
  { symbol: "KMI", name: "Kinder Morgan Inc.", sector: "Energy", base: 19, seed: 196 },
  { symbol: "LNG", name: "Cheniere Energy Inc.", sector: "Energy", base: 195, seed: 197 },
  { symbol: "FANG", name: "Diamondback Energy", sector: "Energy", base: 167, seed: 198 },
  { symbol: "WMT", name: "Walmart Inc.", sector: "Consumer", base: 62, seed: 199 },
  { symbol: "COST", name: "Costco Wholesale Corp.", sector: "Consumer", base: 807, seed: 200 },
  { symbol: "SPCX", name: "Space Exploration Technologies Corp.", sector: "Aerospace", base: 124, seed: 201 },
];

// ---------- Hype meter (simulated) ----------
// Mention volume loosely tracks how much the stock moved that day, plus
// noise — a stand-in for the real thing until Live mode is on. Bullish
// share skews loosely with that day's price direction (up days lean more
// bullish) plus noise, so the mix isn't just random.
function genHypeSeries(seedNum, priceSeries) {
  const rand = mulberry32(seedNum + 555);
  return priceSeries.map((p, i) => {
    const prev = priceSeries[i - 1] || p;
    const signedMove = (p.close - prev.close) / (prev.close || 1);
    const movePct = Math.abs(signedMove);
    const base = 40 + rand() * 60;
    const spike = movePct * 4000 * (0.6 + rand() * 0.8);
    const reddit = Math.max(0, Math.round(base * 0.6 + spike * 0.6 + rand() * 20));
    const stocktwits = Math.max(0, Math.round(base * 0.4 + spike * 0.4 + rand() * 15));
    const total = reddit + stocktwits;
    const bullishShare = Math.min(0.85, Math.max(0.15, 0.5 + signedMove * 6 + (rand() - 0.5) * 0.25));
    const bullishMentions = Math.round(total * bullishShare);
    const bearishMentions = total - bullishMentions;
    return { date: p.date, label: p.label, reddit, stocktwits, total, bullishMentions, bearishMentions, bullishShare };
  });
}

// ---------- Hype meter (live) ----------
// Hits /api/hype, which is backed by StockTwits' public symbol-stream
// endpoint (see backend/lib/hype.js). Reddit and X/Twitter aren't included:
// Reddit's free API now requires a manually-approved app (2–4 week review
// as of the 2025 Responsible Builder Policy) and its old unauthenticated
// .json endpoints return 403; X's API has no free search tier. StockTwits'
// endpoint is public but unofficial/undocumented, so it can rate-limit or
// change without notice.
function useLiveHype(symbol, enabled) {
  const [state, setState] = useState({ loading: false, error: null, data: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(`/api/hype?symbol=${symbol}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.error) throw new Error(json.error);
        setState({ loading: false, error: null, data: json });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ loading: false, error: err.message, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, enabled]);
  return state;
}

// ---------- Company profile & news (simulated) ----------
// Deliberately generic — we don't fabricate specific facts (CEOs, employee
// counts, founding dates) about real companies. Live mode is where real
// profile/news data comes from.
function genSimulatedProfile(stock) {
  return {
    blurb: `${stock.name} is a publicly traded company in the ${stock.sector} sector. This is placeholder text for the prototype — switch to Live to pull a real company profile.`,
  };
}

function genSimulatedNews(stock) {
  const rand = mulberry32(stock.seed + 777);
  const templates = [
    `${stock.symbol} shares traded actively in today's session.`,
    `Analyst commentary roundup mentions ${stock.symbol} among ${stock.sector.toLowerCase()} names to watch.`,
    `${stock.name} included in a broader ${stock.sector.toLowerCase()} sector recap.`,
    `Trading volume for ${stock.symbol} tracked near recent averages.`,
    `${stock.name} appears in a watchlist roundup for ${stock.sector.toLowerCase()} investors.`,
  ];
  return templates.map((headline, i) => ({
    id: `sim-${i}`,
    headline,
    source: "Simulated Feed",
    daysAgo: i + Math.floor(rand() * 2),
  }));
}

// ---------- Company profile & news (live) ----------
// Hits /api/company, backed by Finnhub's /stock/profile2 and /company-news
// endpoints — same free-tier key already used for quotes.
function useLiveCompany(symbol, enabled) {
  const [state, setState] = useState({ loading: false, error: null, data: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(`/api/company?symbol=${symbol}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.error) throw new Error(json.error);
        setState({ loading: false, error: null, data: json });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ loading: false, error: err.message, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, enabled]);
  return state;
}

// ---------- Bull/bear read on real news, via the Anthropic API ----------
// For each article, asks Claude to pull out a short bullish angle and/or a
// short bearish angle — an article can have both, one, or neither. This is
// interpretive framing of what's in the article, not investment advice, and
// it only runs on real fetched headlines (Live mode), never on the
// simulated placeholder headlines.
async function analyzeNewsWithClaude(newsItems) {
  const articles = newsItems
    .map((n, i) => `${i}. Headline: ${n.headline}\nSummary: ${n.summary || "(no summary provided)"}`)
    .join("\n\n");

  const prompt = `You are annotating recent news headlines about a publicly traded company for a stock dashboard. For each numbered article below, identify:
- "bull": a short phrase (under 15 words) describing why this article could be read as bullish (positive) for the stock, or null if there's no clear bullish angle.
- "bear": a short phrase (under 15 words) describing why this article could be read as bearish (negative) for the stock, or null if there's no clear bearish angle.

A single article can have both a bull and a bear angle, just one, or neither (e.g. purely factual news with no clear directional read). Be conservative — only fill in a field if the article genuinely supports that read. This is framing, not a recommendation.

Respond with ONLY a JSON array, no other text, no markdown code fences. Format exactly:
[{"index": 0, "bull": "..." or null, "bear": "..." or null}, ...]

Articles:
${articles}`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      max_tokens: 1000,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await response.json();
  const text = (data.content || []).map((block) => block.text || "").join("");
  const cleaned = text.replace(/```json|```/g, "").trim();
  return JSON.parse(cleaned);
}

function useNewsSentiment(newsItems, enabled) {
  const [state, setState] = useState({ loading: false, error: null, results: null });
  useEffect(() => {
    if (!enabled || !newsItems || newsItems.length === 0) {
      setState({ loading: false, error: null, results: null });
      return;
    }
    let cancelled = false;
    setState({ loading: true, error: null, results: null });
    analyzeNewsWithClaude(newsItems)
      .then((results) => {
        if (cancelled) return;
        setState({ loading: false, error: null, results });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ loading: false, error: err.message, results: null });
      });
    return () => {
      cancelled = true;
    };
  }, [newsItems, enabled]);
  return state;
}

function buildStock(def) {
  const series = withMA(genSeries(def.base, def.seed));
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  const change = last.close - prev.close;
  const changePct = (change / prev.close) * 100;
  const highs = series.map((p) => p.high);
  const lows = series.map((p) => p.low);
  const rand = mulberry32(def.seed + 999);
  return {
    ...def,
    series,
    price: last.close,
    change,
    changePct,
    high52: Math.max(...highs),
    low52: Math.min(...lows),
    volume: last.volume,
    avgVolume: Math.floor(series.reduce((s, p) => s + p.volume, 0) / series.length),
    marketCap: last.close * (1.2 + rand() * 24) * 1e9,
    pe: +(12 + rand() * 38).toFixed(1),
  };
}

const STOCKS = UNIVERSE.map(buildStock);

const SORT_OPTIONS = [
  { key: "symbol", label: "Symbol (A–Z)", cmp: (a, b) => a.symbol.localeCompare(b.symbol) },
  { key: "changeDesc", label: "Change % (High→Low)", cmp: (a, b) => b.changePct - a.changePct },
  { key: "changeAsc", label: "Change % (Low→High)", cmp: (a, b) => a.changePct - b.changePct },
  { key: "mcapDesc", label: "Market Cap (High→Low)", cmp: (a, b) => b.marketCap - a.marketCap },
  { key: "peAsc", label: "P/E (Low→High)", cmp: (a, b) => a.pe - b.pe },
  { key: "volDesc", label: "Volume (High→Low)", cmp: (a, b) => b.volume - a.volume },
];

function fmtMoney(n) {
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  return `$${n.toFixed(2)}`;
}
function fmtVol(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return `${n}`;
}

// ---------- Mini sparkline (pure SVG, no chart lib needed) ----------
function Sparkline({ data, width = 84, height = 28, color }) {
  const vals = data.map((d) => d.close);
  const min = Math.min(...vals), max = Math.max(...vals);
  const range = max - min || 1;
  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * width;
    const y = height - ((v - min) / range) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// Ticker tape speed scales with item count so it always crosses the
// screen at a comfortable, readable pace regardless of watchlist size.
function TickerTape() {
  const items = [...STOCKS, ...STOCKS];
  const duration = Math.max(24, STOCKS.length * 3.2);
  return (
    <div style={{ borderBottom: `1px solid ${COL.border}`, background: COL.panel2, overflow: "hidden" }}>
      <div className="tape-track" style={{ display: "flex", width: "max-content", animationDuration: `${duration}s` }}>
        {items.map((s, i) => {
          const up = s.change >= 0;
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 22px", fontFamily: "'JetBrains Mono', monospace", fontSize: 12, whiteSpace: "nowrap", borderRight: `1px solid ${COL.border}` }}>
              <span style={{ color: COL.text, fontWeight: 600, letterSpacing: 0.3 }}>{s.symbol}</span>
              <span style={{ color: COL.muted }}>{s.price.toFixed(2)}</span>
              <span style={{ color: up ? COL.up : COL.down }}>
                {up ? "▲" : "▼"} {Math.abs(s.changePct).toFixed(2)}%
              </span>
            </div>
          );
        })}
      </div>
      <style>{`
        .tape-track { animation-name: tapeScroll; animation-timing-function: linear; animation-iteration-count: infinite; }
        @keyframes tapeScroll { from { transform: translateX(0); } to { transform: translateX(-50%); } }
      `}</style>
    </div>
  );
}

function StatBlock({ label, value, valueColor }) {
  return (
    <div style={{ padding: "12px 16px", borderRight: `1px solid ${COL.border}`, borderBottom: `1px solid ${COL.border}` }}>
      <div style={{ fontSize: 10.5, letterSpacing: 0.6, textTransform: "uppercase", color: COL.faint, marginBottom: 5 }}>{label}</div>
      <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 15, color: valueColor || COL.text, fontWeight: 600 }}>{value}</div>
    </div>
  );
}

// Collapsible accordion-style section: header row (icon, title, optional
// subtitle, optional right-side controls) always visible; body toggles.
// `right` clicks are stopped from bubbling so toggle buttons inside the
// header (e.g. Simulated/Live) don't also collapse the section.
// Horizontal Strong Sell → Strong Buy gauge with a marker positioned at the
// composite score (-100..+100).
function SignalGauge({ score, labels = ["Strong Sell", "Sell", "Neutral", "Buy", "Strong Buy"] }) {
  const clamped = Math.max(-100, Math.min(100, score));
  const pct = ((clamped + 100) / 200) * 100;
  const segments = [
    { label: labels[0], color: COL.down },
    { label: labels[1], color: "#FF9466" },
    { label: labels[2], color: COL.faint },
    { label: labels[3], color: "#8FDB9E" },
    { label: labels[4], color: COL.up },
  ];
  return (
    <div style={{ position: "relative", paddingTop: 10 }}>
      <div
        style={{
          position: "absolute",
          left: `calc(${pct}% - 5px)`,
          top: 0,
          width: 0,
          height: 0,
          borderLeft: "5px solid transparent",
          borderRight: "5px solid transparent",
          borderTop: `8px solid ${COL.text}`,
        }}
      />
      <div style={{ display: "flex", height: 14, overflow: "hidden" }}>
        {segments.map((s) => (
          <div key={s.label} style={{ flex: 1, background: s.color }} />
        ))}
      </div>
      <div style={{ display: "flex", marginTop: 5 }}>
        {segments.map((s) => (
          <div key={s.label} style={{ flex: 1, fontSize: 9, color: COL.faint, fontFamily: "'JetBrains Mono', monospace", textAlign: "center" }}>
            {s.label}
          </div>
        ))}
      </div>
    </div>
  );
}

function CollapsibleSection({ icon, title, subtitle, right, defaultOpen = true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ borderTop: `1px solid ${COL.border}` }}>
      <div
        onClick={() => setOpen((v) => !v)}
        style={{
          padding: "20px 24px", display: "flex", justifyContent: "space-between",
          alignItems: "center", flexWrap: "wrap", gap: 10, cursor: "pointer",
          paddingBottom: open ? 14 : 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ChevronDown
            size={14}
            color={COL.faint}
            style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)", transition: "transform .15s ease" }}
          />
          {icon}
          <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>{title}</span>
          {subtitle && <span style={{ fontSize: 10.5, color: COL.faint }}>{subtitle}</span>}
        </div>
        {right && (
          <div onClick={(e) => e.stopPropagation()} style={{ display: "flex" }}>
            {right}
          </div>
        )}
      </div>
      {open && <div style={{ padding: "0 24px 20px" }}>{children}</div>}
    </div>
  );
}

// Plain-language explanations for each indicator: how it's calculated,
// what the numbers mean, and what it's actually useful for. Shown via
// InfoIcon popovers next to each panel/overlay.
const INDICATOR_INFO = {
  ma20: {
    title: "SMA20 — 20-Day Moving Average",
    calc: "Average of the last 20 daily closing prices, recalculated each day (a simple average, not weighted toward recent days).",
    meaning: "A smoothed line that filters out day-to-day noise. Price above the line suggests a short-term uptrend; price below suggests a downtrend.",
    useful: "Quickly gauging short-term trend direction and spotting when price stretches away from (or reverts back toward) its recent average.",
  },
  bb: {
    title: "Bollinger Bands (20, 2σ)",
    calc: "A 20-day SMA (the midline) plus/minus 2 standard deviations of price over the same 20 days, forming an upper and lower band.",
    meaning: "Bands widen when volatility rises and narrow when it falls. Price touching the upper band means it's relatively high versus its recent volatility; the lower band means relatively low.",
    useful: "Spotting periods of unusually high or low volatility, and judging whether a move looks stretched relative to its recent range.",
  },
  volume: {
    title: "Volume",
    calc: "Number of shares traded that period, shown as one bar per day. Bars are colored green if that day closed up, red if it closed down.",
    meaning: "Taller bars mean more shares changed hands. A price move on high volume is generally considered more meaningful than the same move on low volume.",
    useful: "Confirming whether a price move has real participation behind it, or spotting unusual activity that might precede a bigger move.",
  },
  rsi: {
    title: "RSI — Relative Strength Index (14)",
    calc: "Compares the average size of recent up-days to the average size of recent down-days over 14 periods, scaled to 0–100.",
    meaning: "Above 70 is traditionally read as overbought (may be due for a pullback); below 30 as oversold (may be due for a bounce). 50 is the midpoint.",
    useful: "Spotting momentum extremes — though strong trends can stay 'overbought' or 'oversold' for a long time, so it's best used alongside other signals, not alone.",
  },
  stoch: {
    title: "Stochastic Oscillator (14, 3)",
    calc: "%K measures where the current close sits within the highest-high/lowest-low range of the last 14 periods, scaled 0–100. %D is a 3-period average of %K.",
    meaning: "Above 80 suggests overbought conditions; below 20 suggests oversold. A %K/%D crossover is often watched as a possible turning-point signal.",
    useful: "Similar to RSI but more sensitive to short-term swings — useful for spotting near-term reversal points, especially in range-bound markets.",
  },
  macd: {
    title: "MACD (12, 26, 9)",
    calc: "The difference between a 12-day and 26-day exponential moving average (the MACD line), plus a 9-day EMA of that line (the signal line). The histogram is the gap between the two.",
    meaning: "MACD above the signal line (positive histogram) suggests upward momentum; below suggests downward momentum. Crossovers are often read as potential trend-change signals.",
    useful: "Tracking the strength and direction of momentum, and spotting potential trend shifts when the lines cross.",
  },
  atr: {
    title: "ATR — Average True Range (14)",
    calc: "The average of each day's 'true range' — the largest of: today's high minus low, high vs. yesterday's close, or low vs. yesterday's close — over the last 14 periods.",
    meaning: "A higher ATR means bigger typical daily price swings; a lower ATR means calmer trading. It says nothing about direction, only about the size of typical movement.",
    useful: "Sizing stop-losses or position sizes relative to how much a stock typically moves, and comparing volatility across different stocks.",
  },
  obv: {
    title: "OBV — On-Balance Volume",
    calc: "A running total that adds the day's volume when price closes up, and subtracts it when price closes down.",
    meaning: "The absolute level doesn't matter — the slope does. A rising line suggests buying pressure (accumulation); a falling line suggests selling pressure (distribution).",
    useful: "Checking whether volume is confirming a price trend, or diverging from it, which can be an early warning sign of a weakening trend.",
  },
  buysell: {
    title: "Buy/Sell Volume (estimated)",
    calc: "Splits each day's total volume using the Close Location Value — where the close sits within that day's high-low range. A close near the high attributes more volume to 'buy'; a close near the low attributes more to 'sell'.",
    meaning: "This is a heuristic estimate from OHLCV data, not real trade-by-trade order flow — that needs Level 2/tick data feeds that none of the free APIs here provide. Taller green than red suggests that day's volume leaned toward buying pressure, and vice versa.",
    useful: "A rough read on whether a day's volume leaned toward accumulation or distribution without needing tick-level data — but treat it as an approximation, not a precise order-flow measurement.",
  },
  rating: {
    title: "Technical Rating (composite)",
    calc: "Averages the vote of 10 indicators — 5 trend-following (SMA20, SMA50, EMA 9/21 cross, MACD, Bollinger position) and 5 momentum/volume (RSI, Stochastic, Williams %R, CCI, OBV trend) — each casting Buy (+1), Sell (−1), or Neutral (0).",
    meaning: "The average is scaled to −100..+100. Extreme readings mean most of the 10 tools agree; readings near 0 mean they're mixed or the stock isn't showing a clear technical bias either way.",
    useful: "A fast, transparent summary read — check the breakdown below the gauge to see exactly which tools are driving the score, rather than trusting the headline number alone.",
  },
};

// Click-to-toggle explanation popover: how it's calculated, what the
// numbers mean, what it's useful for. Closes on outside click.
function InfoIcon({ info, align = "left" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    function handleClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);
  if (!info) return null;
  return (
    <span ref={ref} style={{ position: "relative", display: "inline-flex", verticalAlign: "middle" }}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        title="What is this?"
        style={{ background: "transparent", border: "none", cursor: "pointer", color: open ? COL.amber : COL.faint, padding: 0, display: "flex", marginLeft: 5 }}
      >
        <Info size={12} />
      </button>
      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute", top: "100%", [align]: 0, marginTop: 6, width: 250, zIndex: 30,
            background: COL.panel2, border: `1px solid ${COL.border}`, padding: 12,
            fontSize: 11, lineHeight: 1.5, color: COL.muted, boxShadow: "0 6px 16px rgba(0,0,0,0.5)",
          }}
        >
          <div style={{ fontSize: 11.5, fontWeight: 700, color: COL.text, marginBottom: 6, letterSpacing: 0.2 }}>{info.title}</div>
          <div style={{ marginBottom: 6 }}><span style={{ color: COL.amber, fontWeight: 600 }}>Calculation — </span>{info.calc}</div>
          <div style={{ marginBottom: 6 }}><span style={{ color: COL.amber, fontWeight: 600 }}>Reading it — </span>{info.meaning}</div>
          <div><span style={{ color: COL.amber, fontWeight: 600 }}>Useful for — </span>{info.useful}</div>
        </div>
      )}
    </span>
  );
}

// Countdown card for a single scheduled event (e.g. an earnings date).
// Color intensity ramps up as the date gets closer, purely as a visual
// "highlight," not a signal about the stock itself.
function EventCard({ label, date, detail, simulated }) {
  const days = daysUntil(date);
  const dateObj = new Date(date + "T00:00:00");
  const dateLabel = dateObj.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const soon = days <= 14;
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 14px", border: `1px solid ${soon ? COL.amber + "66" : COL.border}`, background: soon ? `${COL.amber}0F` : COL.panel2, marginBottom: 8 }}>
      <div>
        <div style={{ fontSize: 12.5, color: COL.text, fontWeight: 600, marginBottom: 3 }}>
          {label}{simulated && <span style={{ color: COL.faint, fontWeight: 400 }}> (illustrative)</span>}
        </div>
        <div style={{ fontSize: 11, color: COL.muted, fontFamily: "'JetBrains Mono', monospace" }}>{dateLabel}</div>
        {detail && <div style={{ fontSize: 10.5, color: COL.faint, marginTop: 2 }}>{detail}</div>}
      </div>
      <div style={{ textAlign: "right", flexShrink: 0, marginLeft: 12 }}>
        <div style={{ fontSize: 18, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: soon ? COL.amber : COL.text }}>
          {days >= 0 ? days : 0}
        </div>
        <div style={{ fontSize: 9.5, color: COL.faint, letterSpacing: 0.4 }}>{days === 1 ? "DAY AWAY" : "DAYS AWAY"}</div>
      </div>
    </div>
  );
}

function ToggleBtn({ active, onClick, children, title }) {
  return (
    <button
      title={title}
      onClick={onClick}
      style={{
        background: active ? COL.panel2 : "transparent",
        color: active ? COL.amber : COL.faint,
        border: "none",
        fontSize: 11.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600,
        padding: "6px 12px", cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

// ---------- Candlestick body+wick, drawn as a custom Bar shape ----------
// Bar's dataKey resolves to [low, high] so recharts scales x/y/height to that
// span; we then place the open/close body and high/low wick within it.
function Candlestick(props) {
  const { x, y, width, height, payload } = props;
  const { open, close, low, high } = payload;
  const isUp = close >= open;
  const color = isUp ? COL.up : COL.down;
  const span = high - low || 0.01;
  const scale = height / span;
  const openY = y + (high - open) * scale;
  const closeY = y + (high - close) * scale;
  const bodyY = Math.min(openY, closeY);
  const bodyHeight = Math.max(Math.abs(closeY - openY), 1);
  const cx = x + width / 2;
  const bodyW = Math.max(width * 0.62, 2);
  return (
    <g>
      <line x1={cx} y1={y} x2={cx} y2={y + height} stroke={color} strokeWidth={1} />
      <rect x={cx - bodyW / 2} y={bodyY} width={bodyW} height={bodyHeight} fill={color} />
    </g>
  );
}

// Rebases a close-price series to % change from the first point, for
// overlaying multiple tickers of very different price levels.
function normalizeSeries(series) {
  const base = series[0].close;
  return series.map((p) => ({ ...p, pct: +(((p.close - base) / base) * 100).toFixed(2) }));
}

function buildCompareData(symbols, range) {
  const trimmed = symbols.map((sym) => {
    const s = STOCKS.find((st) => st.symbol === sym);
    return { symbol: sym, series: normalizeSeries(s.series.slice(-range)) };
  });
  const length = Math.min(...trimmed.map((t) => t.series.length));
  const merged = [];
  for (let i = 0; i < length; i++) {
    const row = { label: trimmed[0].series[trimmed[0].series.length - length + i].label };
    trimmed.forEach((t) => {
      row[t.symbol] = t.series[t.series.length - length + i].pct;
    });
    merged.push(row);
  }
  return merged;
}

function CompareTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "8px 12px", fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}>
      <div style={{ color: COL.faint, marginBottom: 4 }}>{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} style={{ color: p.color }}>
          {p.dataKey} {p.value >= 0 ? "+" : ""}{p.value.toFixed(2)}%
        </div>
      ))}
    </div>
  );
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const close = payload.find((p) => p.dataKey === "close")?.value;
  const ma = payload.find((p) => p.dataKey === "ma")?.value;
  const open = payload.find((p) => p.dataKey === "open")?.value;
  const high = payload.find((p) => p.dataKey === "high")?.value;
  const low = payload.find((p) => p.dataKey === "low")?.value;
  const volume = payload.find((p) => p.dataKey === "volume")?.value;
  const candle = payload.find((p) => p.dataKey === "candle")?.payload;
  const point = candle || payload[0]?.payload;
  const candleOpen = point?.open ?? open;
  const candleHigh = point?.high ?? high;
  const candleLow = point?.low ?? low;
  const candleClose = point?.close ?? close;
  const candleVolume = point?.volume ?? volume;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "8px 12px", fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}>
      <div style={{ color: COL.faint, marginBottom: 4 }}>{label}</div>
      {candleOpen != null && <div style={{ color: COL.text }}>Open ${candleOpen.toFixed(2)}</div>}
      {candleHigh != null && <div style={{ color: COL.text }}>High ${candleHigh.toFixed(2)}</div>}
      {candleLow != null && <div style={{ color: COL.text }}>Low ${candleLow.toFixed(2)}</div>}
      {candleClose != null && <div style={{ color: COL.text }}>Close ${candleClose.toFixed(2)}</div>}
      {candleVolume != null && <div style={{ color: COL.amber }}>Volume {fmtVol(candleVolume)}</div>}
      {ma != null && <div style={{ color: COL.amber }}>MA20 ${ma.toFixed(2)}</div>}
    </div>
  );
}

function RatingHistoryTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const score = payload.find((p) => p.dataKey === "score")?.value;
  const rating = payload.find((p) => p.dataKey === "score")?.payload?.rating;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      <div style={{ color: COL.faint }}>{label}</div>
      <div style={{ color: COL.amber }}>Rating {rating || "—"}</div>
      <div style={{ color: COL.text }}>Score {score != null ? `${score >= 0 ? "+" : ""}${score}` : "—"}</div>
    </div>
  );
}

function RSITooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const v = payload[0]?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      {label} · RSI {v != null ? v.toFixed(1) : "—"}
    </div>
  );
}

function MACDTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const macd = payload.find((p) => p.dataKey === "macd")?.value;
  const signal = payload.find((p) => p.dataKey === "signal")?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      <div style={{ color: COL.faint }}>{label}</div>
      <div style={{ color: COL.amber }}>MACD {macd?.toFixed(3) ?? "—"}</div>
      <div style={{ color: "#6FA8FF" }}>Signal {signal?.toFixed(3) ?? "—"}</div>
    </div>
  );
}

function StochTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const k = payload.find((p) => p.dataKey === "stochK")?.value;
  const d = payload.find((p) => p.dataKey === "stochD")?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      <div style={{ color: COL.faint }}>{label}</div>
      <div style={{ color: COL.amber }}>%K {k != null ? k.toFixed(1) : "—"}</div>
      <div style={{ color: "#6FA8FF" }}>%D {d != null ? d.toFixed(1) : "—"}</div>
    </div>
  );
}

function ATRTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const v = payload[0]?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      {label} · ATR {v != null ? v.toFixed(2) : "—"}
    </div>
  );
}

function OBVTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const v = payload[0]?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      {label} · OBV {v != null ? fmtVol(Math.abs(v)) : "—"}{v < 0 ? " (neg)" : ""}
    </div>
  );
}

function VolumeTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const v = payload[0]?.value;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      {label} · Vol {v != null ? fmtVol(v) : "—"}
    </div>
  );
}

function BuySellVolumeTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const buy = payload.find((p) => p.dataKey === "buyVolume")?.value;
  const sell = payload.find((p) => p.dataKey === "sellVolume")?.value;
  const total = (buy || 0) + (sell || 0);
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      <div style={{ color: COL.faint }}>{label}</div>
      <div style={{ color: COL.up }}>Buy {buy != null ? fmtVol(buy) : "—"}</div>
      <div style={{ color: COL.down }}>Sell {sell != null ? fmtVol(sell) : "—"}</div>
      {total > 0 && <div style={{ color: COL.muted }}>{Math.round((buy / total) * 100)}% buy</div>}
    </div>
  );
}

function HypeTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const reddit = payload.find((p) => p.dataKey === "reddit")?.value ?? 0;
  const stocktwits = payload.find((p) => p.dataKey === "stocktwits")?.value ?? 0;
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.border}`, padding: "6px 10px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}>
      <div style={{ color: COL.faint }}>{label}</div>
      <div style={{ color: COL.amber }}>Reddit {reddit}</div>
      <div style={{ color: "#6FA8FF" }}>StockTwits {stocktwits}</div>
      <div style={{ color: COL.text }}>Total {reddit + stocktwits}</div>
    </div>
  );
}

export default function StockAnalyzer() {
  const [selected, setSelected] = useState("AAPL");
  const [query, setQuery] = useState("");
  const [sectorFilter, setSectorFilter] = useState("All");
  const [ratingFilter, setRatingFilter] = useState("All");
  const [sortKey, setSortKey] = useState("symbol");
  const [range, setRange] = useState(90);
  const [zoomRange, setZoomRange] = useState(null); // {start, end} indices into indicatorData, or null
  const [dragStart, setDragStart] = useState(null);
  const [dragEnd, setDragEnd] = useState(null);
  const [showMA, setShowMA] = useState(true);
  const [showBB, setShowBB] = useState(true);
  const [showRSI, setShowRSI] = useState(false);
  const [showMACD, setShowMACD] = useState(false);
  const [showStoch, setShowStoch] = useState(false);
  const [showATR, setShowATR] = useState(false);
  const [showOBV, setShowOBV] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [showBuySellVol, setShowBuySellVol] = useState(false);
  const [chartType, setChartType] = useState("candle"); // "area" | "candle"
  const [mode, setMode] = useState("single"); // "single" | "compare" | "portfolio"
  const [compareSymbols, setCompareSymbols] = useState(["AAPL", "MSFT"]);
  const [dataSource, setDataSource] = useState("simulated"); // "simulated" | "live"
  const [hypeSource, setHypeSource] = useState("simulated"); // "simulated" | "live"
  const [calendarSource, setCalendarSource] = useState("simulated"); // "simulated" | "live"
  const [companySource, setCompanySource] = useState("simulated"); // "simulated" | "live"
  const [noteText, setNoteText] = useState("");
  const [noteSavedText, setNoteSavedText] = useState("");
  const [noteUpdatedAt, setNoteUpdatedAt] = useState(null);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [notedSymbols, setNotedSymbols] = useState(new Set());
  const [storageBackend, setStorageBackend] = useState("browser"); // "browser" | "claude"

  const isMultiMode = mode === "compare" || mode === "portfolio";

  const uniqueSectors = useMemo(() => ["All", ...Array.from(new Set(STOCKS.map((s) => s.sector))).sort()], []);

  const stock = useMemo(() => STOCKS.find((s) => s.symbol === selected), [selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    let list = STOCKS;
    if (q) list = list.filter((s) => s.symbol.includes(q) || s.name.toUpperCase().includes(q));
    if (sectorFilter !== "All") list = list.filter((s) => s.sector === sectorFilter);
    if (ratingFilter !== "All") {
      list = list.filter((s) => getTechnicalRatingForStock(s).rating === ratingFilter);
    }
    const sortDef = SORT_OPTIONS.find((o) => o.key === sortKey) || SORT_OPTIONS[0];
    return [...list].sort(sortDef.cmp);
  }, [query, sectorFilter, ratingFilter, sortKey]);

  const live = useLiveStock(selected, range, dataSource === "live" && mode === "single" && range !== 1);
  // Compare mode's own range buttons never offer 1D (a single point can't
  // show a trend), but `range` is shared state — clamp defensively in case
  // it was left on 1D from Single view.
  const compareRange = Math.max(range, 2);
  const liveCompare = useLiveHistories(compareSymbols, compareRange, dataSource === "live" && mode === "compare");
  const isLive = dataSource === "live" && mode === "single" && range !== 1 && !!live.quote && !!live.history;

  // 1D always uses simulated intraday bars — there's no free live intraday
  // source wired up (Finnhub's candle endpoints require a paid plan, and
  // Alpha Vantage's intraday endpoint would share the same 25/day cap
  // already tight for daily history). 5D/7D reuse the normal daily-bar
  // path, live or simulated, same as 30/90/180.
  const simChartData = useMemo(
    () => (range === 1 ? genIntradaySeries(stock.base, stock.seed) : stock.series.slice(-range)),
    [stock, range]
  );
  const chartData = isLive ? live.history : simChartData;

  // Technical indicators chain off whichever chartData is active (live or
  // simulated), so BB/RSI/MACD work the same regardless of data source.
  const indicatorData = useMemo(() => {
    let d = computeBollinger(chartData);
    d = computeRSI(d);
    d = computeMACD(d);
    d = computeStochastic(d);
    d = computeATR(d);
    d = computeOBV(d);
    d = computeBuySellVolume(d);
    return d;
  }, [chartData]);
  const lastPoint = indicatorData[indicatorData.length - 1];
  const sessionLow = range === 1 ? Math.min(...indicatorData.map((p) => p.low)) : lastPoint.low;
  const sessionHigh = range === 1 ? Math.max(...indicatorData.map((p) => p.high)) : lastPoint.high;
  const atrValues = indicatorData.map((p) => p.atr).filter((v) => v != null);
  const atrMin = atrValues.length ? Math.min(...atrValues) : 0;
  const atrMax = atrValues.length ? Math.max(...atrValues) : 1;
  const atrRange = Math.max(atrMax - atrMin, 1);
  const currentAtr = lastPoint?.atr ?? 0;
  const volatilityPct = atrRange > 0 ? ((currentAtr - atrMin) / atrRange) * 100 : 50;
  const volatilityLabel = volatilityPct >= 66 ? "High" : volatilityPct >= 33 ? "Medium" : "Low";
  const volatilityColor = volatilityLabel === "High" ? COL.down : volatilityLabel === "Medium" ? COL.amber : COL.up;

  // The Technical Rating gauge needs a long, steady series regardless of
  // whatever range/zoom the chart is showing — SMA50 alone needs 50 points.
  // Prefer live history when there's enough of it; otherwise fall back to
  // the full simulated series (always long enough) rather than showing an
  // unreliable rating built on too little data.
  const signalBasisIsLive = isLive && live.history && live.history.length >= 55;
  const signalBasisData = signalBasisIsLive ? live.history : stock.series;
  const signalSummary = useMemo(() => {
    let d = computeBollinger(signalBasisData);
    d = computeRSI(d);
    d = computeMACD(d);
    d = computeStochastic(d);
    d = computeOBV(d);
    return computeSignalSummary(d);
  }, [signalBasisData]);
  const signalSummaryHistory = useMemo(() => computeSignalSummaryHistory(signalBasisData), [signalBasisData]);

  // Zoom is index-based into indicatorData. Reset it whenever the symbol,
  // range, or data source changes, since old indices wouldn't line up with
  // new data.
  useEffect(() => {
    setZoomRange(null);
    setDragStart(null);
    setDragEnd(null);
  }, [selected, range, dataSource, mode]);

  const zoomedIndicatorData = useMemo(
    () => (zoomRange ? indicatorData.slice(zoomRange.start, zoomRange.end + 1) : indicatorData),
    [indicatorData, zoomRange]
  );

  function handleChartMouseDown(e) {
    if (e && e.activeTooltipIndex != null) setDragStart(e.activeTooltipIndex);
  }
  function handleChartMouseMove(e) {
    if (dragStart !== null && e && e.activeTooltipIndex != null) setDragEnd(e.activeTooltipIndex);
  }
  function handleChartMouseUp() {
    if (dragStart !== null && dragEnd !== null && dragStart !== dragEnd) {
      setZoomRange({ start: Math.min(dragStart, dragEnd), end: Math.max(dragStart, dragEnd) });
    }
    setDragStart(null);
    setDragEnd(null);
  }

  const displayPrice = isLive ? live.quote.price : stock.price;
  const displayChange = isLive ? live.quote.change : stock.change;
  const displayChangePct = isLive ? live.quote.changePercent : stock.changePct;
  const displayVolume = isLive ? (live.quote.volume ?? stock.volume) : stock.volume;
  const displayHigh52 = isLive ? Math.max(...chartData.map((p) => p.high)) : stock.high52;
  const displayLow52 = isLive ? Math.min(...chartData.map((p) => p.low)) : stock.low52;

  const up = displayChange >= 0;
  const accent = up ? COL.up : COL.down;

  // Hype meter — simulated series always tracks simChartData (independent
  // of whether the price panel itself is live), plus a live StockTwits fetch.
  const hypeSimData = useMemo(() => genHypeSeries(stock.seed, simChartData), [stock, simChartData]);
  const hypeStats = useMemo(() => {
    if (!hypeSimData.length) return { volumeScore: 0, today: 0, deltaPct: 0, twoDayMentions: 0, bullBearScore: 0, rating: "Neutral" };
    const totals = hypeSimData.map((d) => d.total);
    const today = totals[totals.length - 1];
    const avg = totals.reduce((a, b) => a + b, 0) / totals.length;
    const max = Math.max(...totals);

    // 2-day mentions: the sum of the last two days' total mention volume —
    // used directly as the basis for the bull/bear sentiment score below,
    // so a single noisy day doesn't swing the reading on its own.
    const last2 = hypeSimData.slice(-2);
    const twoDayMentions = last2.reduce((s, d) => s + d.total, 0);
    const twoDayBullish = last2.reduce((s, d) => s + d.bullishMentions, 0);
    const twoDayBearish = last2.reduce((s, d) => s + d.bearishMentions, 0);
    const bullBearScore = twoDayMentions > 0 ? Math.round(((twoDayBullish - twoDayBearish) / twoDayMentions) * 100) : 0;

    let rating;
    if (bullBearScore <= -60) rating = "Strong Bear";
    else if (bullBearScore <= -20) rating = "Bear";
    else if (bullBearScore < 20) rating = "Neutral";
    else if (bullBearScore < 60) rating = "Bull";
    else rating = "Strong Bull";

    return {
      volumeScore: Math.round(Math.min(100, (today / (max || 1)) * 100)),
      today,
      deltaPct: avg ? ((today - avg) / avg) * 100 : 0,
      twoDayMentions,
      bullBearScore,
      rating,
    };
  }, [hypeSimData]);
  const liveHype = useLiveHype(selected, hypeSource === "live" && mode === "single");
  const simulatedEarnings = useMemo(() => genSimulatedEarnings(stock), [stock]);
  const liveEarnings = useLiveEarnings(selected, calendarSource === "live" && mode === "single");
  // Only sync the hype chart's hover cursor with the price/RSI/MACD charts
  // when their data arrays are the same length (same day sequence) — true
  // by default (both simulated), but not guaranteed once price is Live
  // (live.history may have a different day count than the simulated hype
  // series it's always built from).
  const canSyncHype = hypeSource === "simulated" && hypeSimData.length === indicatorData.length;
  const zoomedHypeData = useMemo(
    () => (zoomRange && canSyncHype ? hypeSimData.slice(zoomRange.start, zoomRange.end + 1) : hypeSimData),
    [hypeSimData, zoomRange, canSyncHype]
  );

  const simulatedProfile = useMemo(() => genSimulatedProfile(stock), [stock]);
  const simulatedNews = useMemo(() => genSimulatedNews(stock), [stock]);
  const liveCompany = useLiveCompany(selected, companySource === "live" && mode === "single");
  const newsSentiment = useNewsSentiment(
    liveCompany.data?.news,
    companySource === "live" && mode === "single" && !!liveCompany.data?.news?.length
  );
  const sentimentByIndex = useMemo(() => {
    const map = {};
    (newsSentiment.results || []).forEach((r) => {
      map[r.index] = r;
    });
    return map;
  }, [newsSentiment.results]);

  const compareData = useMemo(() => {
    if (mode !== "compare" || compareSymbols.length === 0) return [];
    if (dataSource === "live") {
      const available = compareSymbols.filter((s) => liveCompare.data[s]);
      if (available.length === 0) return [];
      const normalized = available.map((sym) => ({ sym, series: normalizeSeries(liveCompare.data[sym]) }));
      const length = Math.min(...normalized.map((n) => n.series.length));
      const merged = [];
      for (let i = 0; i < length; i++) {
        const row = { label: normalized[0].series[normalized[0].series.length - length + i].label };
        normalized.forEach((n) => {
          row[n.sym] = n.series[n.series.length - length + i].pct;
        });
        merged.push(row);
      }
      return merged;
    }
    return buildCompareData(compareSymbols, compareRange);
  }, [mode, compareSymbols, range, dataSource, liveCompare.data]);

  // ---------- Portfolio view data ----------
  const sectorBreakdown = useMemo(() => {
    const map = {};
    STOCKS.forEach((s) => { map[s.sector] = (map[s.sector] || 0) + 1; });
    const entries = Object.entries(map).map(([sector, count]) => ({ sector, count }));
    entries.sort((a, b) => b.count - a.count);
    const max = Math.max(...entries.map((e) => e.count));
    return entries.map((e, i) => ({
      ...e,
      pct: (e.count / STOCKS.length) * 100,
      widthPct: (e.count / max) * 100,
      color: SECTOR_PALETTE[i % SECTOR_PALETTE.length],
    }));
  }, []);

  const correlationMatrix = useMemo(() => {
    if (compareSymbols.length < 2) return null;
    const seriesMap = {};
    compareSymbols.forEach((sym) => {
      const s = STOCKS.find((st) => st.symbol === sym);
      seriesMap[sym] = s.series.slice(-range);
    });
    return compareSymbols.map((a) => {
      const row = { symbol: a };
      compareSymbols.forEach((b) => {
        row[b] = a === b ? 1 : +pearsonCorrelation(seriesMap[a], seriesMap[b]).toFixed(2);
      });
      return row;
    });
  }, [compareSymbols, range]);

  function toggleCompare(sym) {
    setCompareSymbols((prev) => {
      if (prev.includes(sym)) return prev.filter((s) => s !== sym);
      if (prev.length >= 4) return prev; // cap at 4 for legend/matrix readability
      return [...prev, sym];
    });
  }

  // Notes: detect which storage backend is live, and load the full set of
  // symbols that have a saved note (for the sidebar dot indicator) once.
  useEffect(() => {
    if (typeof window !== "undefined" && window.storage) setStorageBackend("claude");
    listNotedSymbols().then(setNotedSymbols);
  }, []);

  // Load the selected symbol's note whenever it changes.
  useEffect(() => {
    let cancelled = false;
    setNoteLoading(true);
    loadNoteFromStorage(selected).then((note) => {
      if (cancelled) return;
      setNoteText(note?.text || "");
      setNoteSavedText(note?.text || "");
      setNoteUpdatedAt(note?.updatedAt || null);
      setNoteLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const noteIsDirty = noteText !== noteSavedText;

  async function handleSaveNote() {
    setNoteSaving(true);
    const trimmed = noteText.trim();
    if (trimmed === "") {
      await deleteNoteFromStorage(selected);
      setNoteUpdatedAt(null);
      setNotedSymbols((prev) => {
        const next = new Set(prev);
        next.delete(selected);
        return next;
      });
    } else {
      await saveNoteToStorage(selected, noteText);
      setNoteUpdatedAt(new Date().toISOString());
      setNotedSymbols((prev) => new Set(prev).add(selected));
    }
    setNoteSavedText(noteText);
    setNoteSaving(false);
  }

  async function handleDeleteNote() {
    setNoteSaving(true);
    await deleteNoteFromStorage(selected);
    setNoteText("");
    setNoteSavedText("");
    setNoteUpdatedAt(null);
    setNotedSymbols((prev) => {
      const next = new Set(prev);
      next.delete(selected);
      return next;
    });
    setNoteSaving(false);
  }

  return (
    <div style={{ background: COL.bg, color: COL.text, minHeight: "100%", fontFamily: "'Inter', -apple-system, sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap');
        * { box-sizing: border-box; }
        .row-hover:hover { background: ${COL.panel2}; cursor: pointer; }
        ::selection { background: ${COL.amber}44; }
        input:focus, select:focus { outline: none; }
        .range-btn { transition: color .12s, background .12s; }
        .watchlist-scroll::-webkit-scrollbar { width: 8px; }
        .watchlist-scroll::-webkit-scrollbar-track { background: ${COL.panel}; }
        .watchlist-scroll::-webkit-scrollbar-thumb { background: ${COL.border}; }
        .watchlist-scroll::-webkit-scrollbar-thumb:hover { background: ${COL.faint}; }
        select { appearance: none; -webkit-appearance: none; }
      `}</style>

      <TickerTape />

      <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", minHeight: 600 }}>
        {/* Sidebar */}
        <div style={{ borderRight: `1px solid ${COL.border}`, background: COL.panel, display: "flex", flexDirection: "column", maxHeight: 800 }}>
          <div style={{ padding: "16px 14px 12px", borderBottom: `1px solid ${COL.border}` }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Activity size={16} color={COL.amber} />
                <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>WATCHLIST</span>
                <span style={{ fontSize: 10.5, color: COL.faint }}>({filtered.length})</span>
              </div>
              <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                <button
                  title="Single view"
                  onClick={() => setMode("single")}
                  style={{ background: mode === "single" ? COL.panel2 : "transparent", border: "none", padding: "4px 6px", cursor: "pointer", color: mode === "single" ? COL.amber : COL.faint, display: "flex" }}
                >
                  <LayoutGrid size={13} />
                </button>
                <button
                  title="Compare mode"
                  onClick={() => setMode("compare")}
                  style={{ background: mode === "compare" ? COL.panel2 : "transparent", border: "none", borderLeft: `1px solid ${COL.border}`, padding: "4px 6px", cursor: "pointer", color: mode === "compare" ? COL.amber : COL.faint, display: "flex" }}
                >
                  <GitCompare size={13} />
                </button>
                <button
                  title="Portfolio analytics"
                  onClick={() => setMode("portfolio")}
                  style={{ background: mode === "portfolio" ? COL.panel2 : "transparent", border: "none", borderLeft: `1px solid ${COL.border}`, padding: "4px 6px", cursor: "pointer", color: mode === "portfolio" ? COL.amber : COL.faint, display: "flex" }}
                >
                  <PieChart size={13} />
                </button>
              </div>
            </div>

            {isMultiMode && (
              <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 10 }}>
                Select up to 4 symbols {mode === "portfolio" ? "to correlate" : "to compare"} ({compareSymbols.length}/4)
              </div>
            )}
            {dataSource === "live" && mode !== "portfolio" && (
              <div style={{ fontSize: 10.5, color: COL.amber, marginBottom: 10 }}>
                Watchlist prices stay simulated (free-tier rate limits) — the {mode === "single" ? "detail panel" : "compare chart"} is live.
              </div>
            )}

            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                style={{ flex: 1, minWidth: 0, background: COL.bg, border: `1px solid ${COL.border}`, color: COL.text, fontSize: 10.5, padding: "6px 4px", fontFamily: "'JetBrains Mono', monospace" }}
              >
                {uniqueSectors.map((sec) => (
                  <option key={sec} value={sec}>{sec}</option>
                ))}
              </select>
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value)}
                style={{ flex: 1, minWidth: 0, background: COL.bg, border: `1px solid ${COL.border}`, color: COL.text, fontSize: 10.5, padding: "6px 4px", fontFamily: "'JetBrains Mono', monospace" }}
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: 10 }}>
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                style={{ width: "100%", background: COL.bg, border: `1px solid ${COL.border}`, color: COL.text, fontSize: 10.5, padding: "6px 4px", fontFamily: "'JetBrains Mono', monospace" }}
              >
                <option value="All">All technical ratings</option>
                <option value="Strong Buy">Strong Buy</option>
                <option value="Neutral">Neutral</option>
                <option value="Strong Sell">Strong Sell</option>
              </select>
            </div>

            <div style={{ position: "relative" }}>
              <Search size={13} color={COL.faint} style={{ position: "absolute", left: 9, top: 9 }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search symbol..."
                style={{
                  width: "100%", background: COL.bg, border: `1px solid ${COL.border}`,
                  color: COL.text, fontSize: 12.5, padding: "7px 8px 7px 28px", fontFamily: "'JetBrains Mono', monospace",
                }}
              />
            </div>
          </div>
          <div className="watchlist-scroll" style={{ overflowY: "auto", flex: 1 }}>
            {filtered.map((s) => {
              const isUp = s.change >= 0;
              const compareIdx = compareSymbols.indexOf(s.symbol);
              const active = mode === "single" ? s.symbol === selected : compareIdx !== -1;
              const swatch = compareIdx !== -1 ? COMPARE_COLORS[compareIdx] : null;
              return (
                <div
                  key={s.symbol}
                  onClick={() => (mode === "single" ? setSelected(s.symbol) : toggleCompare(s.symbol))}
                  className="row-hover"
                  style={{
                    display: "flex", alignItems: "center", justifyContent: "space-between",
                    padding: "10px 14px", borderBottom: `1px solid ${COL.border}`,
                    background: active ? COL.panel2 : "transparent",
                    borderLeft: active ? `2px solid ${swatch || COL.amber}` : "2px solid transparent",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, fontFamily: "'JetBrains Mono', monospace", display: "flex", alignItems: "center", gap: 5 }}>
                      {s.symbol}
                      {notedSymbols.has(s.symbol) && (
                        <span title="Has a note" style={{ width: 5, height: 5, borderRadius: "50%", background: COL.amber, display: "inline-block", flexShrink: 0 }} />
                      )}
                    </div>
                    <div style={{ fontSize: 10.5, color: COL.faint, marginTop: 1 }}>{s.sector}</div>
                  </div>
                  <Sparkline data={s.series.slice(-30)} color={isUp ? COL.up : COL.down} />
                  <div style={{ textAlign: "right", minWidth: 56 }}>
                    <div style={{ fontSize: 12.5, fontFamily: "'JetBrains Mono', monospace" }}>{s.price.toFixed(2)}</div>
                    <div style={{ fontSize: 10.5, color: isUp ? COL.up : COL.down, fontFamily: "'JetBrains Mono', monospace" }}>
                      {isUp ? "+" : ""}{s.changePct.toFixed(2)}%
                    </div>
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div style={{ padding: 16, fontSize: 12, color: COL.faint }}>No symbol matches your filters.</div>
            )}
          </div>
        </div>

        {/* Main */}
        <div>
          {mode === "single" && (
            <>
              {/* Header */}
              <div style={{ padding: "20px 24px", borderBottom: `1px solid ${COL.border}`, display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 14 }}>
                <div>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                    <span style={{ fontSize: 26, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", letterSpacing: 0.5 }}>{stock.symbol}</span>
                    <span style={{ fontSize: 13.5, color: COL.muted }}>{stock.name}</span>
                    <span style={{ fontSize: 10.5, color: COL.faint, border: `1px solid ${COL.border}`, padding: "2px 6px" }}>{stock.sector}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginTop: 8 }}>
                    <span style={{ fontSize: 32, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>
                      ${displayPrice.toFixed(2)}
                    </span>
                    <span style={{ display: "flex", alignItems: "center", gap: 4, color: accent, fontFamily: "'JetBrains Mono', monospace", fontSize: 14, fontWeight: 600 }}>
                      {up ? <TrendingUp size={15} /> : <TrendingDown size={15} />}
                      {up ? "+" : ""}{displayChange.toFixed(2)} ({up ? "+" : ""}{displayChangePct.toFixed(2)}%)
                    </span>
                    <span style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 5, color: dataSource === "live" ? (isLive ? COL.up : COL.amber) : COL.faint }}>
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: dataSource === "live" ? (isLive ? COL.up : COL.amber) : COL.faint, display: "inline-block" }} />
                      {dataSource === "simulated" ? "simulated" : live.loading ? "connecting…" : isLive ? "live" : "live (unavailable)"}
                    </span>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={dataSource === "simulated"} onClick={() => setDataSource("simulated")}>Simulated</ToggleBtn>
                    <ToggleBtn active={dataSource === "live"} onClick={() => setDataSource("live")}>Live</ToggleBtn>
                  </div>
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={chartType === "area"} onClick={() => setChartType("area")}>Area</ToggleBtn>
                    <ToggleBtn active={chartType === "candle"} onClick={() => setChartType("candle")}>Candle</ToggleBtn>
                  </div>
                  {[1, 5, 7, 30, 90, 180].map((r) => (
                    <button
                      key={r}
                      className="range-btn"
                      onClick={() => setRange(r)}
                      style={{
                        background: range === r ? COL.amber : "transparent",
                        color: range === r ? "#0B0E11" : COL.muted,
                        border: `1px solid ${range === r ? COL.amber : COL.border}`,
                        fontSize: 11.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600,
                        padding: "6px 12px", cursor: "pointer",
                      }}
                    >
                      {r}D
                    </button>
                  ))}
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={showMA} onClick={() => setShowMA((v) => !v)} title="20-day moving average">MA20</ToggleBtn>
                    <ToggleBtn active={showBB} onClick={() => setShowBB((v) => !v)} title="Bollinger Bands (20, 2σ)">BB</ToggleBtn>
                  </div>
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={showRSI} onClick={() => setShowRSI((v) => !v)} title="Relative Strength Index (14)">RSI</ToggleBtn>
                    <ToggleBtn active={showStoch} onClick={() => setShowStoch((v) => !v)} title="Stochastic Oscillator (14, 3)">Stoch</ToggleBtn>
                    <ToggleBtn active={showMACD} onClick={() => setShowMACD((v) => !v)} title="MACD (12, 26, 9)">MACD</ToggleBtn>
                    <ToggleBtn active={showATR} onClick={() => setShowATR((v) => !v)} title="Average True Range (14) — volatility">ATR</ToggleBtn>
                    <ToggleBtn active={showOBV} onClick={() => setShowOBV((v) => !v)} title="On-Balance Volume">OBV</ToggleBtn>
                  </div>
                </div>
              </div>

              {dataSource === "live" && range === 1 && (
                <div style={{ margin: "14px 24px 0", padding: "10px 14px", border: `1px solid ${COL.border}`, background: COL.panel2, color: COL.muted, fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>
                  1D always shows simulated intraday bars. Finnhub's candle
                  endpoints require a paid plan, and Alpha Vantage's intraday
                  endpoint would share the same 25/day cap already used by
                  daily history — so there's no free live source wired up
                  for this timeframe yet.
                </div>
              )}

              {dataSource === "live" && range !== 1 && live.error && (
                <div style={{ margin: "14px 24px 0", padding: "10px 14px", border: `1px solid ${COL.down}55`, background: `${COL.down}14`, color: COL.text, fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>
                  Live fetch failed: {live.error}. Falling back to simulated data below. This is
                  expected if you're viewing this in the Claude artifact preview (no outbound
                  network access), or if FINNHUB_API_KEY / ALPHA_VANTAGE_API_KEY aren't set yet
                  — see backend/README.md.
                </div>
              )}

              {/* Composite technical rating */}
              {signalSummary && (
                <div style={{ padding: "18px 24px 0" }}>
                  <CollapsibleSection
                    icon={<Gauge size={15} color={COL.amber} />}
                    title="TECHNICAL RATING"
                    subtitle="10-indicator composite"
                  >
                    <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                      <span
                        style={{
                          fontSize: 24, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", letterSpacing: 0.5,
                          color: signalSummary.score >= 60 ? COL.up : signalSummary.score >= 20 ? "#8FDB9E" : signalSummary.score <= -60 ? COL.down : signalSummary.score <= -20 ? "#FF9466" : COL.faint,
                        }}
                      >
                        {signalSummary.rating.toUpperCase()}
                      </span>
                      <span style={{ fontSize: 12.5, color: COL.faint, fontFamily: "'JetBrains Mono', monospace" }}>
                        score {signalSummary.score >= 0 ? "+" : ""}{signalSummary.score}
                      </span>
                      <InfoIcon info={INDICATOR_INFO.rating} />
                    </div>
                    {dataSource === "live" && !signalBasisIsLive && (
                      <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 12 }}>
                        Based on simulated history — the live day-range loaded isn't long enough yet
                        for reliable 50-day indicators. Try a longer range (90D/180D) with Live on to
                        base this on real data.
                      </div>
                    )}
                    {!(dataSource === "live" && !signalBasisIsLive) && (
                      <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 12 }}>
                        Based on {signalBasisIsLive ? "live" : "simulated"} daily history, independent of the chart's zoom/range above.
                      </div>
                    )}
                    <div style={{ height: 140, marginTop: 8 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={signalSummaryHistory} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                          <CartesianGrid stroke={COL.border} strokeDasharray="0" vertical={false} />
                          <XAxis dataKey="label" stroke={COL.faint} tick={{ fontSize: 10, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={{ stroke: COL.border }} minTickGap={20} />
                          <YAxis domain={[-100, 100]} ticks={[-100, -60, -20, 0, 20, 60, 100]} stroke={COL.faint} tick={{ fontSize: 10, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={44} />
                          <ReferenceLine y={0} stroke={COL.border} />
                          <Tooltip content={<RatingHistoryTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                          <Line type="monotone" dataKey="score" stroke={COL.amber} strokeWidth={1.8} dot={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "2px 24px", marginTop: 20 }}>
                      {signalSummary.signals.map((s) => (
                        <div key={s.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${COL.border}` }}>
                          <div>
                            <div style={{ fontSize: 11.5, color: COL.text }}>{s.name}</div>
                            <div style={{ fontSize: 10, color: COL.faint, marginTop: 1 }}>{s.detail}</div>
                          </div>
                          <span
                            style={{
                              fontSize: 10, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", padding: "3px 8px", flexShrink: 0, marginLeft: 10,
                              color: s.vote === 1 ? COL.up : s.vote === -1 ? COL.down : COL.faint,
                              border: `1px solid ${s.vote === 1 ? COL.up : s.vote === -1 ? COL.down : COL.border}`,
                            }}
                          >
                            {s.vote === 1 ? "BUY" : s.vote === -1 ? "SELL" : "NEUTRAL"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </CollapsibleSection>
                </div>
              )}

              {/* Price chart */}
              <div style={{ padding: "18px 24px 6px", height: 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={zoomedIndicatorData}
                    syncId="singleView"
                    margin={{ top: 4, right: 8, left: -18, bottom: 0 }}
                    onMouseDown={handleChartMouseDown}
                    onMouseMove={handleChartMouseMove}
                    onMouseUp={handleChartMouseUp}
                    onDoubleClick={() => setZoomRange(null)}
                    style={{ cursor: "crosshair" }}
                  >
                    <defs>
                      <linearGradient id="fillClose" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={accent} stopOpacity={0.28} />
                        <stop offset="100%" stopColor={accent} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke={COL.border} strokeDasharray="0" vertical={false} />
                    <XAxis dataKey="label" stroke={COL.faint} tick={{ fontSize: 10.5, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={{ stroke: COL.border }} minTickGap={40} />
                    <YAxis stroke={COL.faint} tick={{ fontSize: 10.5, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} width={54} />
                    <Tooltip content={<CustomTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                    {chartType === "area" ? (
                      <Area type="monotone" dataKey="close" stroke={accent} strokeWidth={1.8} fill="url(#fillClose)" dot={false} />
                    ) : (
                      <Bar dataKey={(d) => [d.low, d.high]} shape={<Candlestick />} isAnimationActive={false} />
                    )}
                    {showMA && <Line type="monotone" dataKey="ma" stroke={COL.amber} strokeWidth={1.4} dot={false} strokeDasharray="4 3" />}
                    {showBB && (
                      <>
                        <Line type="monotone" dataKey="bbUpper" stroke="#6FA8FF" strokeWidth={1} dot={false} strokeDasharray="2 2" />
                        <Line type="monotone" dataKey="bbLower" stroke="#6FA8FF" strokeWidth={1} dot={false} strokeDasharray="2 2" />
                      </>
                    )}
                    {dragStart !== null && dragEnd !== null && dragStart !== dragEnd && (
                      <ReferenceArea
                        x1={zoomedIndicatorData[Math.min(dragStart, dragEnd)]?.label}
                        x2={zoomedIndicatorData[Math.max(dragStart, dragEnd)]?.label}
                        fill={COL.amber}
                        fillOpacity={0.15}
                        stroke={COL.amber}
                        strokeOpacity={0.4}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div style={{ padding: "0 24px 12px", display: "flex", alignItems: "center", gap: 14, marginTop: -4, flexWrap: "wrap" }}>
                <span style={{ fontSize: 10.5, color: COL.faint }}>Drag on the chart to zoom · double-click to reset</span>
                {zoomRange && (
                  <button
                    onClick={() => setZoomRange(null)}
                    style={{ background: "transparent", color: COL.amber, border: `1px solid ${COL.border}`, fontSize: 10.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600, padding: "3px 8px", cursor: "pointer" }}
                  >
                    Reset zoom
                  </button>
                )}
                {showMA && (
                  <span style={{ display: "flex", alignItems: "center", fontSize: 10.5, color: COL.faint }}>
                    <span style={{ width: 8, height: 2, background: COL.amber, display: "inline-block", marginRight: 5 }} /> MA20
                    <InfoIcon info={INDICATOR_INFO.ma20} />
                  </span>
                )}
                {showBB && (
                  <span style={{ display: "flex", alignItems: "center", fontSize: 10.5, color: COL.faint }}>
                    <span style={{ width: 8, height: 2, background: "#6FA8FF", display: "inline-block", marginRight: 5 }} /> Bollinger Bands
                    <InfoIcon info={INDICATOR_INFO.bb} />
                  </span>
                )}
                <div style={{ display: "flex", border: `1px solid ${COL.border}`, marginLeft: "auto" }}>
                  <ToggleBtn active={showVolume} onClick={() => setShowVolume((v) => !v)} title="Volume">Volume</ToggleBtn>
                  <ToggleBtn active={showBuySellVol} onClick={() => setShowBuySellVol((v) => !v)} title="Estimated buy/sell volume split">B/S Vol</ToggleBtn>
                </div>
              </div>
              <div style={{ padding: "0 24px 12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 10.5, color: COL.faint, letterSpacing: 0.4 }}>Volatility</span>
                  <div style={{ flex: 1, minWidth: 180, height: 8, border: `1px solid ${COL.border}`, background: COL.panel2, overflow: "hidden" }}>
                    <div style={{ width: `${Math.min(100, Math.max(4, volatilityPct))}%`, height: "100%", background: volatilityColor }} />
                  </div>
                  <span style={{ fontSize: 10.5, color: COL.faint }}>Low</span>
                  <span style={{ fontSize: 10.5, color: COL.faint }}>High</span>
                  <span style={{ fontSize: 10.5, color: volatilityColor, fontFamily: "'JetBrains Mono', monospace" }}>{volatilityLabel} ({currentAtr.toFixed(2)})</span>
                </div>
              </div>

              {(showVolume || showBuySellVol) && (
                <div style={{ padding: "0 24px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
                  {showVolume && (
                    <div style={{ border: `1px solid ${COL.border}`, background: COL.panel2, padding: 10 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>VOLUME<InfoIcon info={INDICATOR_INFO.volume} /></div>
                      <div style={{ height: 70 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} tickFormatter={fmtVol} />
                            <Tooltip content={<VolumeTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Bar dataKey="volume">
                              {zoomedIndicatorData.map((d, i) => (
                                <Cell key={i} fill={d.close >= d.open ? COL.up : COL.down} fillOpacity={0.55} />
                              ))}
                            </Bar>
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  {showBuySellVol && (
                    <div style={{ border: `1px solid ${COL.border}`, background: COL.panel2, padding: 10 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>BUY/SELL VOLUME (EST.)<InfoIcon info={INDICATOR_INFO.buysell} /></div>
                      <div style={{ height: 80 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} tickFormatter={fmtVol} />
                            <Tooltip content={<BuySellVolumeTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Bar dataKey="buyVolume" stackId="bsv" fill={COL.up} fillOpacity={0.7} />
                            <Bar dataKey="sellVolume" stackId="bsv" fill={COL.down} fillOpacity={0.7} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(showRSI || showStoch || showMACD || showATR || showOBV) && (
                <CollapsibleSection icon={<Activity size={15} color={COL.amber} />} title="TECHNICAL ANALYSIS" subtitle="indicators">
                  {showRSI && (
                    <div style={{ marginBottom: (showStoch || showMACD || showATR || showOBV) ? 14 : 0 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>RSI (14)<InfoIcon info={INDICATOR_INFO.rsi} /></div>
                      <div style={{ height: 80 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis domain={[0, 100]} ticks={[30, 50, 70]} stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} />
                            <ReferenceLine y={70} stroke={COL.down} strokeDasharray="2 2" strokeOpacity={0.5} />
                            <ReferenceLine y={30} stroke={COL.up} strokeDasharray="2 2" strokeOpacity={0.5} />
                            <Tooltip content={<RSITooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Line type="monotone" dataKey="rsi" stroke={COL.amber} strokeWidth={1.5} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  {showStoch && (
                    <div style={{ marginBottom: (showMACD || showATR || showOBV) ? 14 : 0 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>STOCHASTIC (14, 3)<InfoIcon info={INDICATOR_INFO.stoch} /></div>
                      <div style={{ height: 80 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis domain={[0, 100]} ticks={[20, 50, 80]} stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} />
                            <ReferenceLine y={80} stroke={COL.down} strokeDasharray="2 2" strokeOpacity={0.5} />
                            <ReferenceLine y={20} stroke={COL.up} strokeDasharray="2 2" strokeOpacity={0.5} />
                            <Tooltip content={<StochTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Line type="monotone" dataKey="stochK" stroke={COL.amber} strokeWidth={1.3} dot={false} />
                            <Line type="monotone" dataKey="stochD" stroke="#6FA8FF" strokeWidth={1.3} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  {showMACD && (
                    <div style={{ marginBottom: (showATR || showOBV) ? 14 : 0 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>MACD (12, 26, 9)<InfoIcon info={INDICATOR_INFO.macd} /></div>
                      <div style={{ height: 100 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} />
                            <ReferenceLine y={0} stroke={COL.border} />
                            <Tooltip content={<MACDTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Bar dataKey="hist">
                              {zoomedIndicatorData.map((d, i) => (
                                <Cell key={i} fill={d.hist >= 0 ? COL.up : COL.down} fillOpacity={0.55} />
                              ))}
                            </Bar>
                            <Line type="monotone" dataKey="macd" stroke={COL.amber} strokeWidth={1.3} dot={false} />
                            <Line type="monotone" dataKey="signal" stroke="#6FA8FF" strokeWidth={1.3} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  {showATR && (
                    <div style={{ marginBottom: showOBV ? 14 : 0 }}>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>ATR (14) · VOLATILITY<InfoIcon info={INDICATOR_INFO.atr} /></div>
                      <div style={{ height: 70 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} />
                            <Tooltip content={<ATRTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Line type="monotone" dataKey="atr" stroke="#B37FEB" strokeWidth={1.3} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                  {showOBV && (
                    <div>
                      <div style={{ fontSize: 10, color: COL.faint, marginBottom: 4, letterSpacing: 0.5, display: "flex", alignItems: "center" }}>OBV<InfoIcon info={INDICATOR_INFO.obv} /></div>
                      <div style={{ height: 70 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart data={zoomedIndicatorData} syncId="singleView" margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                            <XAxis dataKey="label" hide />
                            <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={54} tickFormatter={(v) => fmtVol(Math.abs(v))} />
                            <ReferenceLine y={0} stroke={COL.border} />
                            <Tooltip content={<OBVTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                            <Line type="monotone" dataKey="obv" stroke="#F687B3" strokeWidth={1.3} dot={false} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </CollapsibleSection>
              )}

              {/* Stats grid */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", borderTop: `1px solid ${COL.border}` }}>
                <StatBlock label="Market Cap" value={fmtMoney(stock.marketCap)} />
                <StatBlock label="P/E Ratio" value={stock.pe} />
                <StatBlock label="52W High" value={`$${displayHigh52.toFixed(2)}`} valueColor={COL.up} />
                <StatBlock label="52W Low" value={`$${displayLow52.toFixed(2)}`} valueColor={COL.down} />
                <StatBlock label="Volume" value={fmtVol(displayVolume)} />
                <StatBlock label="Avg Volume" value={fmtVol(stock.avgVolume)} />
                <StatBlock label="Day Range" value={`${sessionLow.toFixed(2)}–${sessionHigh.toFixed(2)}`} />
                <StatBlock label="Sector" value={stock.sector} />
                <StatBlock
                  label="RSI (14)"
                  value={lastPoint.rsi != null ? lastPoint.rsi.toFixed(1) : "—"}
                  valueColor={lastPoint.rsi == null ? undefined : lastPoint.rsi >= 70 ? COL.down : lastPoint.rsi <= 30 ? COL.up : undefined}
                />
                <StatBlock
                  label="Stoch %K"
                  value={lastPoint.stochK != null ? lastPoint.stochK.toFixed(1) : "—"}
                  valueColor={lastPoint.stochK == null ? undefined : lastPoint.stochK >= 80 ? COL.down : lastPoint.stochK <= 20 ? COL.up : undefined}
                />
                <StatBlock
                  label="ATR (14)"
                  value={lastPoint.atr != null ? lastPoint.atr.toFixed(2) : "—"}
                />
                <StatBlock
                  label="MACD Trend"
                  value={lastPoint.hist != null ? (lastPoint.hist >= 0 ? "Bullish" : "Bearish") : "—"}
                  valueColor={lastPoint.hist == null ? undefined : lastPoint.hist >= 0 ? COL.up : COL.down}
                />
              </div>

              {/* Hype meter */}
              <CollapsibleSection
                icon={<Flame size={15} color={COL.amber} />}
                title="HYPE METER"
                subtitle="social mention volume"
                right={
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={hypeSource === "simulated"} onClick={() => setHypeSource("simulated")}>Simulated</ToggleBtn>
                    <ToggleBtn active={hypeSource === "live"} onClick={() => setHypeSource("live")}>Live</ToggleBtn>
                  </div>
                }
              >
                {hypeSource === "simulated" ? (
                  <>
                    <div style={{ display: "flex", gap: 24, marginBottom: 14, flexWrap: "wrap" }}>
                      <div>
                        <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>HYPE SCORE</div>
                        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700, color: hypeStats.score >= 70 ? COL.down : hypeStats.score >= 40 ? COL.amber : COL.text }}>
                          {hypeStats.score}<span style={{ fontSize: 12, color: COL.faint }}>/100</span>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>TODAY'S MENTIONS</div>
                        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700 }}>{hypeStats.today}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>VS {range}D AVG</div>
                        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700, color: hypeStats.deltaPct >= 0 ? COL.up : COL.down }}>
                          {hypeStats.deltaPct >= 0 ? "+" : ""}{hypeStats.deltaPct.toFixed(0)}%
                        </div>
                      </div>
                    </div>
                    <div style={{ height: 130 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={zoomedHypeData} syncId={canSyncHype ? "singleView" : undefined} margin={{ top: 2, right: 8, left: -18, bottom: 0 }}>
                          <XAxis dataKey="label" stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={{ stroke: COL.border }} minTickGap={40} />
                          <YAxis stroke={COL.faint} tick={{ fontSize: 9, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} width={40} />
                          <Tooltip content={<HypeTooltip />} cursor={{ stroke: COL.faint, strokeWidth: 1, strokeDasharray: "3 3" }} />
                          <Bar dataKey="reddit" stackId="hype" fill={COL.amber} fillOpacity={0.75} />
                          <Bar dataKey="stocktwits" stackId="hype" fill="#6FA8FF" fillOpacity={0.75} />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                    <div style={{ display: "flex", gap: 14, marginTop: 8, fontSize: 10.5, color: COL.faint, flexWrap: "wrap" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <span style={{ width: 8, height: 8, background: COL.amber, display: "inline-block" }} /> Reddit (simulated)
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <span style={{ width: 8, height: 8, background: "#6FA8FF", display: "inline-block" }} /> StockTwits (simulated)
                      </span>
                      {!canSyncHype && (
                        <span>· hover sync pauses here while price is Live (different day counts)</span>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    {liveHype.loading && (
                      <div style={{ fontSize: 12, color: COL.faint, marginBottom: 10 }}>Fetching StockTwits activity…</div>
                    )}
                    {liveHype.error && (
                      <div style={{ padding: "10px 14px", border: `1px solid ${COL.down}55`, background: `${COL.down}14`, color: COL.text, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", marginBottom: 12 }}>
                        Live fetch failed: {liveHype.error}. StockTwits' public endpoint is
                        unofficial and can rate-limit or block requests without notice — this is
                        also expected in the Claude artifact preview (no outbound network access).
                      </div>
                    )}
                    {liveHype.data && (
                      <>
                        <div style={{ display: "flex", gap: 24, marginBottom: 14, flexWrap: "wrap" }}>
                          <div>
                            <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>RECENT MESSAGES (SAMPLE)</div>
                            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700 }}>{liveHype.data.sampledMessages}</div>
                          </div>
                          <div>
                            <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>BULLISH %</div>
                            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700, color: COL.up }}>
                              {liveHype.data.bullishPct != null ? `${liveHype.data.bullishPct}%` : "—"}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 4 }}>WATCHERS</div>
                            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 22, fontWeight: 700 }}>
                              {liveHype.data.watchlistCount != null ? liveHype.data.watchlistCount.toLocaleString() : "—"}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: "flex", height: 10, background: COL.panel2, marginBottom: 6 }}>
                          <div style={{ width: `${liveHype.data.sampledMessages ? (liveHype.data.bullish / liveHype.data.sampledMessages) * 100 : 0}%`, background: COL.up }} />
                          <div style={{ width: `${liveHype.data.sampledMessages ? (liveHype.data.bearish / liveHype.data.sampledMessages) * 100 : 0}%`, background: COL.down }} />
                        </div>
                        <div style={{ fontSize: 10.5, color: COL.faint }}>
                          {liveHype.data.bullish} bullish · {liveHype.data.bearish} bearish · {liveHype.data.neutral} unlabeled, from the most recent StockTwits messages.
                        </div>
                      </>
                    )}
                    <div style={{ fontSize: 10.5, color: COL.faint, marginTop: 12 }}>
                      Reddit and X/Twitter mention counts aren't wired up. Reddit's free API now
                      requires a manually-approved app (2–4 week review) and X has no free search
                      tier — see backend/README.md for details and how to add Reddit once you have
                      access.
                    </div>
                  </>
                )}
              </CollapsibleSection>

              {/* Upcoming events / earnings calendar */}
              <CollapsibleSection
                icon={<CalendarClock size={15} color={COL.amber} />}
                title="UPCOMING EVENTS"
                subtitle="scheduled dates, not a forecast"
                right={
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={calendarSource === "simulated"} onClick={() => setCalendarSource("simulated")}>Simulated</ToggleBtn>
                    <ToggleBtn active={calendarSource === "live"} onClick={() => setCalendarSource("live")}>Live</ToggleBtn>
                  </div>
                }
              >
                <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 14, lineHeight: 1.5 }}>
                  This is a calendar of known, scheduled events — not a price prediction. Nothing
                  here forecasts where the stock will trade.
                </div>
                {calendarSource === "simulated" ? (
                  <>
                    <EventCard
                      label={`Q${simulatedEarnings.quarter} ${simulatedEarnings.year} Earnings`}
                      date={simulatedEarnings.date}
                      simulated
                      detail="Illustrative placeholder date — switch to Live for the real scheduled date."
                    />
                  </>
                ) : (
                  <>
                    {liveEarnings.loading && (
                      <div style={{ fontSize: 12, color: COL.faint, marginBottom: 10 }}>Fetching earnings calendar…</div>
                    )}
                    {liveEarnings.error && (
                      <div style={{ padding: "10px 14px", border: `1px solid ${COL.down}55`, background: `${COL.down}14`, color: COL.text, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", marginBottom: 12 }}>
                        Live fetch failed: {liveEarnings.error}. Expected in this preview (no
                        outbound network access) or if FINNHUB_API_KEY isn't set yet.
                      </div>
                    )}
                    {liveEarnings.events && liveEarnings.events.length === 0 && (
                      <div style={{ fontSize: 12, color: COL.faint }}>
                        No earnings date found in the next 180 days for this symbol — Finnhub may not have announced one yet, or this symbol doesn't report on a standard cycle.
                      </div>
                    )}
                    {liveEarnings.events && liveEarnings.events.map((e) => (
                      <EventCard
                        key={e.date}
                        label={`Q${e.quarter} ${e.year} Earnings`}
                        date={e.date}
                        detail={[
                          formatEarningsHour(e.hour),
                          e.epsEstimate != null ? `EPS est. ${e.epsEstimate}` : null,
                        ].filter(Boolean).join(" · ")}
                      />
                    ))}
                  </>
                )}
              </CollapsibleSection>

              {/* Company profile & news */}
              <CollapsibleSection
                icon={<Building2 size={15} color={COL.amber} />}
                title="COMPANY & NEWS"
                right={
                  <div style={{ display: "flex", border: `1px solid ${COL.border}` }}>
                    <ToggleBtn active={companySource === "simulated"} onClick={() => setCompanySource("simulated")}>Simulated</ToggleBtn>
                    <ToggleBtn active={companySource === "live"} onClick={() => setCompanySource("live")}>Live</ToggleBtn>
                  </div>
                }
              >
                {companySource === "simulated" ? (
                  <>
                    <div style={{ fontSize: 12.5, color: COL.muted, marginBottom: 16, lineHeight: 1.5 }}>
                      {simulatedProfile.blurb}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      {simulatedNews.map((n) => (
                        <div key={n.id} style={{ padding: "10px 0", borderBottom: `1px solid ${COL.border}` }}>
                          <div style={{ fontSize: 12.5, color: COL.text, marginBottom: 4 }}>{n.headline}</div>
                          <div style={{ fontSize: 10.5, color: COL.faint }}>{n.source} · {n.daysAgo === 0 ? "today" : `${n.daysAgo}d ago`}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ fontSize: 10.5, color: COL.faint, marginTop: 12 }}>
                      Bull/bear read-outs only run on real headlines — switch to Live to see them.
                    </div>
                  </>
                ) : (
                  <>
                    {liveCompany.loading && (
                      <div style={{ fontSize: 12, color: COL.faint, marginBottom: 10 }}>Fetching company profile and news…</div>
                    )}
                    {liveCompany.error && (
                      <div style={{ padding: "10px 14px", border: `1px solid ${COL.down}55`, background: `${COL.down}14`, color: COL.text, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", marginBottom: 12 }}>
                        Live fetch failed: {liveCompany.error}. Expected in this preview (no
                        outbound network access) or if FINNHUB_API_KEY isn't set yet.
                      </div>
                    )}
                    {liveCompany.data && (
                      <>
                        <div style={{ display: "flex", gap: 14, alignItems: "flex-start", marginBottom: 16, flexWrap: "wrap" }}>
                          {liveCompany.data.profile?.logo && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={liveCompany.data.profile.logo} alt="" style={{ width: 44, height: 44, background: COL.panel2, objectFit: "contain", padding: 4, flexShrink: 0 }} />
                          )}
                          <div style={{ flex: 1, minWidth: 200 }}>
                            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>{liveCompany.data.profile?.name || stock.name}</div>
                            <div style={{ fontSize: 11.5, color: COL.faint }}>
                              {[liveCompany.data.profile?.industry, liveCompany.data.profile?.country, liveCompany.data.profile?.exchange].filter(Boolean).join(" · ")}
                            </div>
                            <div style={{ display: "flex", gap: 16, marginTop: 8, fontSize: 11, color: COL.muted, flexWrap: "wrap" }}>
                              {liveCompany.data.profile?.ipo && <span>IPO {liveCompany.data.profile.ipo}</span>}
                              {liveCompany.data.profile?.marketCapitalization && (
                                <span>Cap {fmtMoney(liveCompany.data.profile.marketCapitalization * 1e6)}</span>
                              )}
                              {liveCompany.data.profile?.weburl && (
                                <a href={liveCompany.data.profile.weburl} target="_blank" rel="noopener noreferrer" style={{ color: COL.amber, textDecoration: "none" }}>
                                  Website ↗
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          {(!liveCompany.data.news || liveCompany.data.news.length === 0) && (
                            <div style={{ fontSize: 12, color: COL.faint }}>No recent news found for this symbol.</div>
                          )}
                          {liveCompany.data.news && liveCompany.data.news.length > 0 && (
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
                              <span style={{ fontSize: 10.5, color: COL.faint }}>
                                Bull/bear reads are Claude's interpretive take on each headline — not investment advice.
                              </span>
                              {newsSentiment.loading && <span style={{ fontSize: 10.5, color: COL.amber }}>Reading articles…</span>}
                            </div>
                          )}
                          {newsSentiment.error && (
                            <div style={{ padding: "10px 14px", border: `1px solid ${COL.border}`, background: COL.panel2, color: COL.muted, fontSize: 11.5, fontFamily: "'JetBrains Mono', monospace", marginBottom: 10 }}>
                              Bull/bear analysis unavailable: {newsSentiment.error}
                            </div>
                          )}
                          {liveCompany.data.news?.map((n, idx) => {
                            const sentiment = sentimentByIndex[idx];
                            return (
                              <a
                                key={n.id}
                                href={n.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ display: "block", padding: "10px 0", borderBottom: `1px solid ${COL.border}`, textDecoration: "none" }}
                              >
                                <div style={{ fontSize: 12.5, color: COL.text, marginBottom: 4 }}>{n.headline}</div>
                                <div style={{ fontSize: 10.5, color: COL.faint }}>
                                  {n.source}{n.datetime ? ` · ${new Date(n.datetime).toLocaleDateString()}` : ""}
                                </div>
                                {sentiment && (sentiment.bull || sentiment.bear) && (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 6 }}>
                                    {sentiment.bull && (
                                      <div style={{ fontSize: 11, color: COL.up, display: "flex", gap: 5 }}>
                                        <span>▲ Bull</span><span style={{ color: COL.muted }}>{sentiment.bull}</span>
                                      </div>
                                    )}
                                    {sentiment.bear && (
                                      <div style={{ fontSize: 11, color: COL.down, display: "flex", gap: 5 }}>
                                        <span>▼ Bear</span><span style={{ color: COL.muted }}>{sentiment.bear}</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </a>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </>
                )}
              </CollapsibleSection>

              {/* Notes */}
              <CollapsibleSection
                icon={<StickyNote size={15} color={COL.amber} />}
                title="NOTES"
                subtitle={stock.symbol}
              >
                {noteLoading ? (
                  <div style={{ fontSize: 12, color: COL.faint }}>Loading notes…</div>
                ) : (
                  <>
                    <textarea
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder={`Jot down your thesis, price targets, or reminders for ${stock.symbol}...`}
                      rows={5}
                      style={{
                        width: "100%", background: COL.bg, border: `1px solid ${COL.border}`, color: COL.text,
                        fontSize: 12.5, padding: 10, fontFamily: "'JetBrains Mono', monospace", lineHeight: 1.5,
                        resize: "vertical", boxSizing: "border-box",
                      }}
                    />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, flexWrap: "wrap", gap: 8 }}>
                      <div style={{ fontSize: 10.5, color: COL.faint }}>
                        {noteSaving
                          ? "Saving…"
                          : noteIsDirty
                          ? "Unsaved changes"
                          : noteUpdatedAt
                          ? `Saved ${new Date(noteUpdatedAt).toLocaleString()}`
                          : "No note saved yet"}
                        {" · "}
                        {storageBackend === "claude" ? "saved to your Claude account" : "saved to this browser"}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {(noteSavedText || noteText) && (
                          <button
                            onClick={handleDeleteNote}
                            disabled={noteSaving}
                            style={{ background: "transparent", color: COL.down, border: `1px solid ${COL.border}`, fontSize: 10.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600, padding: "6px 12px", cursor: noteSaving ? "default" : "pointer", opacity: noteSaving ? 0.5 : 1 }}
                          >
                            Delete
                          </button>
                        )}
                        <button
                          onClick={handleSaveNote}
                          disabled={!noteIsDirty || noteSaving}
                          style={{
                            background: !noteIsDirty || noteSaving ? "transparent" : COL.amber,
                            color: !noteIsDirty || noteSaving ? COL.faint : "#0B0E11",
                            border: `1px solid ${!noteIsDirty || noteSaving ? COL.border : COL.amber}`,
                            fontSize: 10.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600,
                            padding: "6px 12px", cursor: !noteIsDirty || noteSaving ? "default" : "pointer",
                          }}
                        >
                          {noteSaving ? "Saving…" : "Save Note"}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </CollapsibleSection>
            </>
          )}

          {mode === "compare" && (
            <>
              {/* Compare header */}
              <div style={{ padding: "20px 24px", borderBottom: `1px solid ${COL.border}`, display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 14 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5, color: COL.muted, marginBottom: 6 }}>COMPARE · % CHANGE</div>
                  <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                    {compareSymbols.length === 0 && (
                      <span style={{ fontSize: 13, color: COL.faint }}>Pick symbols from the watchlist to compare.</span>
                    )}
                    {compareSymbols.map((sym, i) => {
                      const s = STOCKS.find((st) => st.symbol === sym);
                      const isUp = s.change >= 0;
                      return (
                        <div key={sym} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ width: 8, height: 8, background: COMPARE_COLORS[i], display: "inline-block" }} />
                          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 14, fontWeight: 700 }}>{sym}</span>
                          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: isUp ? COL.up : COL.down }}>
                            {isUp ? "+" : ""}{s.changePct.toFixed(2)}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {[5, 7, 30, 90, 180].map((r) => (
                    <button
                      key={r}
                      onClick={() => setRange(r)}
                      style={{
                        background: range === r ? COL.amber : "transparent",
                        color: range === r ? "#0B0E11" : COL.muted,
                        border: `1px solid ${range === r ? COL.amber : COL.border}`,
                        fontSize: 11.5, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600,
                        padding: "6px 12px", cursor: "pointer",
                      }}
                    >
                      {r}D
                    </button>
                  ))}
                </div>
              </div>

              {dataSource === "live" && liveCompare.error && (
                <div style={{ margin: "14px 24px 0", padding: "10px 14px", border: `1px solid ${COL.down}55`, background: `${COL.down}14`, color: COL.text, fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>
                  Live fetch issue: {liveCompare.error}. Showing simulated data where a live
                  fetch didn't resolve — expected in this preview or without ALPHA_VANTAGE_API_KEY set.
                </div>
              )}

              {/* Compare chart */}
              <div style={{ padding: "18px 24px 6px", height: 320 }}>
                {dataSource === "live" && liveCompare.loading && compareData.length === 0 ? (
                  <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: COL.faint, fontSize: 12, fontFamily: "'JetBrains Mono', monospace" }}>
                    Fetching live history for {compareSymbols.join(", ")}…
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={compareData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke={COL.border} strokeDasharray="0" vertical={false} />
                      <XAxis dataKey="label" stroke={COL.faint} tick={{ fontSize: 10.5, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={{ stroke: COL.border }} minTickGap={40} />
                      <YAxis stroke={COL.faint} tick={{ fontSize: 10.5, fontFamily: "JetBrains Mono" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} width={54} unit="%" />
                      <Tooltip content={<CompareTooltip />} />
                      {compareSymbols.map((sym, i) => (
                        <Line key={sym} type="monotone" dataKey={sym} stroke={COMPARE_COLORS[i]} strokeWidth={1.8} dot={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>

              {/* Compare stats */}
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(compareSymbols.length, 1)}, 1fr)`, borderTop: `1px solid ${COL.border}` }}>
                {compareSymbols.map((sym, i) => {
                  const s = STOCKS.find((st) => st.symbol === sym);
                  return (
                    <div key={sym} style={{ padding: "12px 16px", borderRight: `1px solid ${COL.border}`, borderBottom: `1px solid ${COL.border}` }}>
                      <div style={{ fontSize: 10.5, letterSpacing: 0.6, textTransform: "uppercase", color: COMPARE_COLORS[i], marginBottom: 5 }}>{sym}</div>
                      <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 15, fontWeight: 600 }}>${s.price.toFixed(2)}</div>
                      <div style={{ fontSize: 11, color: COL.faint, marginTop: 2 }}>P/E {s.pe} · {fmtMoney(s.marketCap)}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {mode === "portfolio" && (
            <>
              <div style={{ padding: "20px 24px", borderBottom: `1px solid ${COL.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.5, color: COL.muted, marginBottom: 4 }}>PORTFOLIO ANALYTICS</div>
                <div style={{ fontSize: 11, color: COL.faint }}>
                  Sector mix across the {STOCKS.length}-symbol watchlist, and how closely your selected
                  symbols have moved together.
                </div>
              </div>

              <div style={{ padding: "20px 24px", borderBottom: `1px solid ${COL.border}` }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: COL.text, marginBottom: 12 }}>
                  SECTOR BREAKDOWN
                </div>
                {sectorBreakdown.map((e) => (
                  <div key={e.sector} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                    <div style={{ width: 110, fontSize: 11.5, color: COL.muted, flexShrink: 0 }}>{e.sector}</div>
                    <div style={{ flex: 1, background: COL.panel2, height: 14, position: "relative" }}>
                      <div style={{ width: `${e.widthPct}%`, height: "100%", background: e.color }} />
                    </div>
                    <div style={{ width: 76, fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: COL.faint, textAlign: "right", flexShrink: 0 }}>
                      {e.count} · {e.pct.toFixed(0)}%
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ padding: "20px 24px" }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: COL.text, marginBottom: 4 }}>
                  CORRELATION MATRIX
                </div>
                <div style={{ fontSize: 10.5, color: COL.faint, marginBottom: 14 }}>
                  Pearson correlation of daily returns over the last {range} simulated days. Closer to
                  +1 means the two move together; closer to −1 means they move opposite each other.
                </div>
                {!correlationMatrix ? (
                  <div style={{ fontSize: 12, color: COL.faint }}>
                    Select at least 2 symbols from the watchlist to see correlation.
                  </div>
                ) : (
                  <table style={{ borderCollapse: "collapse", fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={{ padding: "6px 10px" }} />
                        {compareSymbols.map((sym) => (
                          <th key={sym} style={{ padding: "6px 10px", color: COL.muted, fontWeight: 600, textAlign: "center" }}>{sym}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {correlationMatrix.map((row) => (
                        <tr key={row.symbol}>
                          <td style={{ padding: "6px 10px", color: COL.muted, fontWeight: 600 }}>{row.symbol}</td>
                          {compareSymbols.map((sym) => {
                            const v = row[sym];
                            const isDiag = sym === row.symbol;
                            const alphaHex = Math.min(255, Math.round(Math.abs(v) * 130 + 15)).toString(16).padStart(2, "0");
                            const bg = isDiag ? COL.panel2 : `${v >= 0 ? COL.up : COL.down}${alphaHex}`;
                            return (
                              <td key={sym} style={{ padding: "6px 10px", textAlign: "center", background: bg, color: COL.text, border: `1px solid ${COL.border}` }}>
                                {v.toFixed(2)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {/* Footer note */}
          <div style={{ padding: "14px 24px", display: "flex", alignItems: "center", gap: 8, color: COL.faint, fontSize: 11.5 }}>
            <ChevronRight size={13} />
            Prices are simulated for this prototype, not live market data. Not financial advice.
          </div>
        </div>
      </div>
    </div>
  );
}
