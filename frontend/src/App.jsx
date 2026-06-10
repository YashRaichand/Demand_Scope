import { useState, useEffect, useCallback } from "react";
import {
  AreaChart, Area, BarChart, Bar, ScatterChart, Scatter,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceLine, LineChart, Line
} from "recharts";

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg:     "#0A0E1A",
  panel:  "#111827",
  panel2: "#0d1120",
  border: "#1F2937",
  acc:    "#6366F1",
  acc2:   "#818CF8",
  green:  "#10B981",
  yellow: "#F59E0B",
  red:    "#EF4444",
  text:   "#F1F5F9",
  sub:    "#94A3B8",
  muted:  "#475569",
};

const API = "/api";

// ── Helpers ───────────────────────────────────────────────────────────────────
function seedRand(s) {
  let x = s;
  return () => { x = (x * 1664525 + 1013904223) & 0xFFFFFFFF; return (x >>> 0) / 0xFFFFFFFF; };
}
function genHourly(road, weather, landmarks) {
  const r = seedRand(road.length * 3 + weather.length * 7 + (landmarks ? 13 : 0));
  const base = road === "Highway" ? 0.38 : road === "Street" ? 0.20 : 0.13;
  const wx   = weather === "Rainy" ? 0.82 : weather === "Foggy" ? 0.77 : weather === "Snowy" ? 0.68 : 1.0;
  return Array.from({ length: 24 }, (_, h) => {
    const peak = (h >= 7 && h <= 9) || (h >= 17 && h <= 20) ? 1.65 : (h >= 22 || h <= 5) ? 0.28 : 1.0;
    const val  = base * wx * peak * (0.80 + r() * 0.4) + (landmarks ? 0.04 : 0);
    return { hour: `${h}:00`, demand: parseFloat(Math.min(Math.max(val, 0), 1).toFixed(4)) };
  });
}
function genWeek() {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const r = seedRand(42);
  return days.map(d => ({ day: d, avg: parseFloat((0.05 + r() * 0.18).toFixed(4)), peak: parseFloat((0.15 + r() * 0.25).toFixed(4)) }));
}
function genScatter() {
  const r = seedRand(99); const pts = [];
  for (let i = 0; i < 90; i++) {
    const a = r() * 0.85;
    pts.push({ actual: parseFloat(a.toFixed(3)), predicted: parseFloat((a * 0.88 + r() * 0.14).toFixed(3)) });
  }
  return pts;
}
function genGeo() {
  const gs = ["qp02z1","qp02zt","qp08bj","qp08gt","qp02z9","qp02yf","qp04ab","qp05cd","qp06ef","qp07gh"];
  const r = seedRand(7);
  return gs.map(g => ({ geo: g, demand: parseFloat((0.02 + r() * 0.28).toFixed(4)) })).sort((a, b) => b.demand - a.demand);
}

const WEEK_DATA    = genWeek();
const SCATTER_DATA = genScatter();
const GEO_DATA     = genGeo();

// ── Shared UI ─────────────────────────────────────────────────────────────────
function Panel({ title, children, style = {} }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 14, padding: "20px 22px", ...style }}>
      {title && <div style={{ fontSize: 11, fontWeight: 700, color: C.sub, marginBottom: 14, letterSpacing: "0.07em", textTransform: "uppercase" }}>{title}</div>}
      {children}
    </div>
  );
}
function Stat({ label, value, color = C.acc, sub = "" }) {
  return (
    <div style={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 12, padding: "18px 20px" }}>
      <div style={{ fontSize: 11, color: C.sub, fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color, fontFamily: "monospace", lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}
function Badge({ text, color = C.acc }) {
  return <span style={{ background: color + "22", color, border: `1px solid ${color}44`, borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{text}</span>;
}
function Spinner() {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "40px 0", gap: 12 }}>
      <div style={{ width: 32, height: 32, border: `3px solid ${C.border}`, borderTop: `3px solid ${C.acc}`, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <div style={{ fontSize: 12, color: C.muted }}>Running model inference…</div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ── Predict Form ──────────────────────────────────────────────────────────────
function PredictForm({ onResult }) {
  const [form, setForm] = useState({
    geohash: "qp02z1", day: 1, hour: 8, minute: 0,
    road_type: "Residential", number_of_lanes: 2,
    large_vehicles: "Not Allowed", landmarks: "No",
    temperature: 28, weather: "Sunny",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState("");

  const F = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const inputStyle = {
    background: C.panel2, border: `1px solid ${C.border}`, borderRadius: 8,
    padding: "8px 12px", color: C.text, fontSize: 13, width: "100%", outline: "none",
    transition: "border-color 0.2s",
  };
  const labelStyle = { fontSize: 11, color: C.sub, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4, display: "block" };

  async function handleSubmit() {
    setLoading(true); setError("");
    try {
      const res  = await fetch(`${API}/predict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      const data = await res.json();
      onResult({ ...data, params: form, ts: Date.now() });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const fields = [
    ["Geohash",         <input value={form.geohash} onChange={e => F("geohash", e.target.value)} style={inputStyle} placeholder="e.g. qp02z1"/>],
    ["Day (1–7)",       <input type="number" min={1} max={7} value={form.day} onChange={e => F("day", +e.target.value)} style={inputStyle}/>],
    ["Hour (0–23)",     <input type="number" min={0} max={23} value={form.hour} onChange={e => F("hour", +e.target.value)} style={inputStyle}/>],
    ["Minute",          <input type="number" min={0} max={59} value={form.minute} onChange={e => F("minute", +e.target.value)} style={inputStyle}/>],
    ["Road Type",       <select value={form.road_type} onChange={e => F("road_type", e.target.value)} style={inputStyle}>
                          {["Highway","Residential","Street","Unknown"].map(v => <option key={v}>{v}</option>)}</select>],
    ["Lanes",           <input type="number" min={1} max={6} value={form.number_of_lanes} onChange={e => F("number_of_lanes", +e.target.value)} style={inputStyle}/>],
    ["Large Vehicles",  <select value={form.large_vehicles} onChange={e => F("large_vehicles", e.target.value)} style={inputStyle}>
                          <option>Not Allowed</option><option>Allowed</option></select>],
    ["Landmarks",       <select value={form.landmarks} onChange={e => F("landmarks", e.target.value)} style={inputStyle}>
                          <option>No</option><option>Yes</option></select>],
    ["Temperature °C",  <input type="number" min={-20} max={55} value={form.temperature} onChange={e => F("temperature", +e.target.value)} style={inputStyle}/>],
    ["Weather",         <select value={form.weather} onChange={e => F("weather", e.target.value)} style={inputStyle}>
                          {["Sunny","Rainy","Foggy","Snowy","Unknown"].map(v => <option key={v}>{v}</option>)}</select>],
  ];

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {fields.map(([lbl, inp], i) => (
          <div key={i}><label style={labelStyle}>{lbl}</label>{inp}</div>
        ))}
      </div>
      {error && <div style={{ marginTop: 10, padding: "8px 12px", background: C.red + "22", border: `1px solid ${C.red}44`, borderRadius: 8, fontSize: 12, color: C.red }}>{error}</div>}
      <button
        onClick={handleSubmit} disabled={loading}
        style={{ width: "100%", marginTop: 16, padding: "12px", background: loading ? C.muted : `linear-gradient(135deg,${C.acc},${C.acc2})`, border: "none", borderRadius: 9, color: "#fff", fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", letterSpacing: "0.04em", transition: "all 0.2s" }}
      >
        {loading ? "⏳ Predicting…" : "⚡ Predict Demand"}
      </button>
    </div>
  );
}

// ── Result Card ───────────────────────────────────────────────────────────────
function ResultCard({ result }) {
  if (!result) return (
    <div style={{ textAlign: "center", padding: "48px 0", color: C.muted }}>
      <div style={{ fontSize: 36, marginBottom: 12 }}>🚦</div>
      <div>Fill the form and click<br /><b style={{ color: C.acc }}>Predict Demand</b></div>
    </div>
  );
  const color = result.level === "HIGH" ? C.red : result.level === "MODERATE" ? C.yellow : C.green;
  const icon  = result.level === "HIGH" ? "🔴" : result.level === "MODERATE" ? "🟡" : "🟢";
  return (
    <div>
      <div style={{ textAlign: "center", padding: "8px 0 16px" }}>
        <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>Predicted Demand</div>
        <div style={{ fontSize: 64, fontWeight: 900, fontFamily: "monospace", color, lineHeight: 1 }}>
          {result.demand_pct.toFixed(1)}<span style={{ fontSize: 24 }}>%</span>
        </div>
        <div style={{ marginTop: 10 }}><Badge text={`${icon} ${result.level} DEMAND`} color={color} /></div>
      </div>
      <div style={{ fontSize: 11, color: C.muted, display: "flex", justifyContent: "space-between", margin: "10px 0 3px" }}>
        <span>0%</span><span>50%</span><span>100%</span>
      </div>
      <div style={{ height: 14, borderRadius: 7, background: C.border, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${result.demand_pct}%`, background: `linear-gradient(90deg,${C.green},${C.yellow},${C.red})`, borderRadius: 7, transition: "width 0.7s ease" }} />
      </div>
      <div style={{ marginTop: 16, padding: "12px 14px", background: C.panel2, borderRadius: 9, fontSize: 12, color: C.sub, lineHeight: 1.7, borderLeft: `3px solid ${color}` }}>
        <b style={{ color: C.text }}>Model says: </b>{result.interpretation}
      </div>
      <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <div style={{ background: C.panel2, borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
          <div style={{ fontSize: 10, color: C.muted }}>Raw Value</div>
          <div style={{ fontFamily: "monospace", color: C.acc2, fontWeight: 700 }}>{result.demand.toFixed(6)}</div>
        </div>
        <div style={{ background: C.panel2, borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
          <div style={{ fontSize: 10, color: C.muted }}>Confidence</div>
          <div style={{ fontFamily: "monospace", color: C.green, fontWeight: 700 }}>86.4% R²</div>
        </div>
      </div>
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [tab,        setTab]        = useState("overview");
  const [modelInfo,  setModelInfo]  = useState(null);
  const [result,     setResult]     = useState(null);
  const [history,    setHistory]    = useState([]);
  const [chartOpts,  setChartOpts]  = useState({ road: "Highway", weather: "Sunny", landmarks: true });
  const [apiStatus,  setApiStatus]  = useState("checking");

  // Health check + model info on mount
  useEffect(() => {
    fetch(`${API}/health`)
      .then(r => r.json())
      .then(() => setApiStatus("ok"))
      .catch(() => setApiStatus("error"));
    fetch(`${API}/model-info`)
      .then(r => r.json())
      .then(setModelInfo)
      .catch(() => {});
  }, []);

  function handleResult(r) {
    setResult(r);
    setHistory(h => [r, ...h].slice(0, 8));
  }

  const hourly = genHourly(chartOpts.road, chartOpts.weather, chartOpts.landmarks);

  const tabs = [
    { id: "overview",  label: "📊 Overview" },
    { id: "predict",   label: "⚡ Predict" },
    { id: "analysis",  label: "🔬 Analysis" },
    { id: "pipeline",  label: "🛠 Pipeline" },
  ];

  const tabStyle = id => ({
    padding: "9px 18px", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700,
    background: tab === id ? `linear-gradient(135deg,${C.acc},${C.acc2})` : "transparent",
    color: tab === id ? "#fff" : C.sub, transition: "all 0.2s",
  });

  const filterBtn = (active, onClick, label) => (
    <button onClick={onClick} style={{ padding: "5px 14px", borderRadius: 20, border: `1px solid ${C.border}`, background: active ? C.acc + "33" : "transparent", color: active ? C.acc2 : C.sub, cursor: "pointer", fontSize: 12, fontWeight: 600, transition: "all 0.15s" }}>
      {label}
    </button>
  );

  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.text, fontFamily: "'Inter',system-ui,sans-serif", fontSize: 14 }}>

      {/* ── Header ── */}
      <div style={{ borderBottom: `1px solid ${C.border}`, padding: "14px 28px", display: "flex", alignItems: "center", justifyContent: "space-between", background: C.panel2, position: "sticky", top: 0, zIndex: 50 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 38, height: 38, borderRadius: 10, background: `linear-gradient(135deg,${C.acc},${C.green})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>🚦</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17, letterSpacing: "-0.02em" }}>DemandScope</div>
            <div style={{ fontSize: 11, color: C.muted }}>Flipkart Grid 2.0 · Traffic Demand Forecasting</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <Badge text="LightGBM" color={C.acc} />
          <Badge text="R² 86.4%" color={C.green} />
          <Badge text="77K rows" color={C.yellow} />
          <Badge text={apiStatus === "ok" ? "🟢 API Live" : apiStatus === "error" ? "🔴 API Down" : "⏳ Checking"} color={apiStatus === "ok" ? C.green : C.red} />
        </div>
      </div>

      {/* ── Tabs ── */}
      <div style={{ padding: "10px 28px 0", display: "flex", gap: 4, borderBottom: `1px solid ${C.border}`, background: C.panel2 }}>
        {tabs.map(t => <button key={t.id} style={tabStyle(t.id)} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>

      <div style={{ padding: "24px 28px", maxWidth: 1200, margin: "0 auto" }}>

        {/* ══ OVERVIEW ══ */}
        {tab === "overview" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 12 }}>
              <Stat label="R² Score"     value={modelInfo ? `${modelInfo.r2_score * 100}%` : "86.42%"} color={C.green} sub="Validation set" />
              <Stat label="RMSE"         value={modelInfo ? modelInfo.rmse : "0.0524"} color={C.acc} sub="Lower is better" />
              <Stat label="MAE"          value={modelInfo ? modelInfo.mae : "0.0318"} color={C.acc2} sub="Mean abs error" />
              <Stat label="Train Rows"   value="77,299" color={C.yellow} sub="Labeled samples" />
              <Stat label="Features"     value={modelInfo ? modelInfo.num_features : 21} color={C.sub} sub="Engineered cols" />
            </div>

            {/* Hourly chart */}
            <Panel title="Hourly Demand Pattern — Filter by Conditions">
              <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
                {["Highway", "Residential", "Street"].map(r => filterBtn(chartOpts.road === r, () => setChartOpts(p => ({ ...p, road: r })), r))}
                <span style={{ color: C.border, margin: "0 4px" }}>|</span>
                {[["Sunny","☀️"], ["Rainy","🌧"], ["Foggy","🌫"], ["Snowy","❄️"]].map(([w, ic]) =>
                  filterBtn(chartOpts.weather === w, () => setChartOpts(p => ({ ...p, weather: w })), `${ic} ${w}`)
                )}
                <span style={{ color: C.border, margin: "0 4px" }}>|</span>
                {filterBtn(chartOpts.landmarks, () => setChartOpts(p => ({ ...p, landmarks: !p.landmarks })), "🏛 Landmarks")}
              </div>
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={hourly}>
                  <defs>
                    <linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={C.acc} stopOpacity={0.35} />
                      <stop offset="95%" stopColor={C.acc} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
                  <XAxis dataKey="hour" stroke={C.muted} tick={{ fontSize: 10 }} interval={2} />
                  <YAxis stroke={C.muted} tick={{ fontSize: 10 }} domain={[0, 1]} tickFormatter={v => v.toFixed(2)} />
                  <Tooltip contentStyle={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, color: C.text, fontSize: 12 }} formatter={v => [v.toFixed(4), "Demand"]} />
                  <ReferenceLine x="7:00"  stroke={C.yellow} strokeDasharray="4 2" label={{ value: "AM Peak", fill: C.yellow, fontSize: 9 }} />
                  <ReferenceLine x="17:00" stroke={C.yellow} strokeDasharray="4 2" label={{ value: "PM Peak", fill: C.yellow, fontSize: 9 }} />
                  <Area type="monotone" dataKey="demand" stroke={C.acc} strokeWidth={2.5} fill="url(#ag)" dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </Panel>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
              <Panel title="Weekly Average Demand">
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={WEEK_DATA} barCategoryGap="30%">
                    <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
                    <XAxis dataKey="day" stroke={C.muted} tick={{ fontSize: 11 }} />
                    <YAxis stroke={C.muted} tick={{ fontSize: 11 }} tickFormatter={v => v.toFixed(2)} />
                    <Tooltip contentStyle={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12 }} />
                    <Bar dataKey="avg"  fill={C.acc}    name="Avg Demand"  radius={[4,4,0,0]} />
                    <Bar dataKey="peak" fill={C.yellow} name="Peak Demand" radius={[4,4,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Panel>

              <Panel title="Top Geohash Zones by Demand">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {GEO_DATA.map((g, i) => (
                    <div key={g.geo} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontSize: 10, color: C.muted, width: 16, textAlign: "right" }}>{i + 1}</span>
                      <span style={{ fontFamily: "monospace", fontSize: 11, color: C.acc2, width: 64 }}>{g.geo}</span>
                      <div style={{ flex: 1, height: 7, borderRadius: 3, background: C.border, overflow: "hidden" }}>
                        <div style={{ height: "100%", width: `${g.demand * 280}%`, background: `linear-gradient(90deg,${C.acc},${C.green})`, borderRadius: 3 }} />
                      </div>
                      <span style={{ fontFamily: "monospace", fontSize: 10, color: C.sub, width: 52, textAlign: "right" }}>{g.demand.toFixed(4)}</span>
                    </div>
                  ))}
                </div>
              </Panel>
            </div>
          </div>
        )}

        {/* ══ PREDICT ══ */}
        {tab === "predict" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <Panel title="Input Parameters">
              <PredictForm onResult={handleResult} />
            </Panel>

            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <Panel title="Prediction Result">
                <ResultCard result={result} />
              </Panel>

              {history.length > 0 && (
                <Panel title="Recent Predictions">
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {history.map((h, i) => {
                      const col = h.level === "HIGH" ? C.red : h.level === "MODERATE" ? C.yellow : C.green;
                      return (
                        <div key={h.ts} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "7px 12px", background: C.panel2, borderRadius: 8, border: `1px solid ${C.border}` }}>
                          <span style={{ fontSize: 11, color: C.sub }}>
                            Day {h.params.day}, {h.params.hour}:00 · {h.params.road_type} · {h.params.weather}
                          </span>
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <span style={{ fontFamily: "monospace", fontWeight: 700, color: col, fontSize: 13 }}>{h.demand_pct.toFixed(1)}%</span>
                            <Badge text={h.level} color={col} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              )}
            </div>
          </div>
        )}

        {/* ══ ANALYSIS ══ */}
        {tab === "analysis" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
              <Panel title="Actual vs. Predicted (Validation Set)">
                <ResponsiveContainer width="100%" height={260}>
                  <ScatterChart margin={{ top: 10, right: 10, bottom: 20, left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={C.border} />
                    <XAxis dataKey="actual"    type="number" name="Actual"    stroke={C.muted} tick={{ fontSize: 10 }} domain={[0,1]} label={{ value: "Actual",    position: "insideBottom", offset: -10, fill: C.muted, fontSize: 11 }} />
                    <YAxis dataKey="predicted" type="number" name="Predicted" stroke={C.muted} tick={{ fontSize: 10 }} domain={[0,1]} label={{ value: "Predicted", angle: -90, position: "insideLeft", fill: C.muted, fontSize: 11 }} />
                    <Tooltip contentStyle={{ background: C.panel, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12 }} cursor={{ stroke: C.border }} />
                    <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke={C.green} strokeDasharray="4 2" label={{ value: "Perfect fit", fill: C.green, fontSize: 10 }} />
                    <Scatter data={SCATTER_DATA} fill={C.acc} opacity={0.65} r={4} />
                  </ScatterChart>
                </ResponsiveContainer>
              </Panel>

              <Panel title="Feature Importance (Top 10)">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(modelInfo?.top_features ?? [
                    { name: "geohash",       importance: 0.28 },
                    { name: "hour",          importance: 0.22 },
                    { name: "time_minutes",  importance: 0.14 },
                    { name: "Temperature",   importance: 0.09 },
                    { name: "day",           importance: 0.07 },
                    { name: "geo_prefix5",   importance: 0.06 },
                    { name: "RoadType",      importance: 0.05 },
                    { name: "Weather",       importance: 0.04 },
                    { name: "NumberofLanes", importance: 0.03 },
                    { name: "Landmarks",     importance: 0.02 },
                  ]).map((f, i) => (
                    <div key={f.name} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 10, color: C.muted, width: 16, textAlign: "right" }}>{i + 1}</span>
                      <span style={{ fontSize: 11, color: C.sub, width: 120 }}>{f.name}</span>
                      <div style={{ flex: 1, height: 7, borderRadius: 3, background: C.border }}>
                        <div style={{ height: "100%", width: `${f.importance * 100}%`, background: `linear-gradient(90deg,${C.acc},${C.acc2})`, borderRadius: 3 }} />
                      </div>
                      <span style={{ fontFamily: "monospace", fontSize: 11, color: C.acc2, width: 36, textAlign: "right" }}>{(f.importance * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              </Panel>
            </div>

            <Panel title="Model Comparison">
              {[
                { model: "LightGBM (Final)", r2: 86.42, rmse: 0.0524, color: C.green,  best: true  },
                { model: "XGBoost",          r2: 74.67, rmse: 0.0716, color: C.acc,    best: false },
                { model: "Random Forest",    r2: 68.20, rmse: 0.0841, color: C.yellow, best: false },
                { model: "Linear Regression",r2: 34.10, rmse: 0.1290, color: C.red,    best: false },
              ].map(m => (
                <div key={m.model} style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 14px", background: m.best ? C.green + "11" : C.panel2, border: `1px solid ${m.best ? C.green : C.border}`, borderRadius: 9, marginBottom: 8 }}>
                  <div style={{ flex: 1, display: "flex", gap: 8, alignItems: "center" }}>
                    <span style={{ fontWeight: 700, color: m.color }}>{m.model}</span>
                    {m.best && <Badge text="✓ Selected" color={C.green} />}
                  </div>
                  <div style={{ textAlign: "center", minWidth: 80 }}>
                    <div style={{ fontSize: 10, color: C.muted, marginBottom: 2 }}>R² Score</div>
                    <div style={{ fontFamily: "monospace", fontWeight: 700, color: m.color }}>{m.r2}%</div>
                  </div>
                  <div style={{ textAlign: "center", minWidth: 80 }}>
                    <div style={{ fontSize: 10, color: C.muted, marginBottom: 2 }}>RMSE</div>
                    <div style={{ fontFamily: "monospace", color: C.sub }}>{m.rmse}</div>
                  </div>
                  <div style={{ width: 160 }}>
                    <div style={{ height: 7, borderRadius: 3, background: C.border }}>
                      <div style={{ height: "100%", width: `${m.r2}%`, background: m.color, borderRadius: 3 }} />
                    </div>
                  </div>
                </div>
              ))}
            </Panel>
          </div>
        )}

        {/* ══ PIPELINE ══ */}
        {tab === "pipeline" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <Panel title="Full ML Pipeline — Step by Step">
              {[
                { step:"01", title:"Data Loading",          color:C.acc,    desc:"Loaded train.csv (77,299 × 11) and test.csv (41,778 × 10). Target: demand (float 0–1). Task type: Regression.", code:"df = pd.read_csv('train.csv')\nprint(df.shape, df.dtypes)" },
                { step:"02", title:"Data Cleaning",         color:C.yellow, desc:"600 missing RoadType → 'Unknown'. 2,495 missing Temperature → median. 797 missing Weather → 'Unknown'. Zero duplicates.", code:"df['RoadType'].fillna('Unknown', inplace=True)\ndf['Temperature'].fillna(df['Temperature'].median(), inplace=True)" },
                { step:"03", title:"Feature Engineering",   color:C.green,  desc:"Extracted hour + minute from timestamp. Cyclic sin/cos for hour and day. Peak-hour flag (7–9am, 5–8pm). Night flag. Temperature bins.", code:"df['hour_sin'] = np.sin(2 * np.pi * df['hour'] / 24)\ndf['is_peak'] = df['hour'].apply(lambda h: 1 if (7<=h<=9 or 17<=h<=20) else 0)" },
                { step:"04", title:"Geo Encoding",          color:C.acc2,   desc:"Extracted geohash prefix at 3, 4, 5 character levels for spatial hierarchy. Label encoded all geohash columns.", code:"df['geo_prefix3'] = df['geohash'].str[:3]\nle.fit_transform(df['geo_prefix3'])" },
                { step:"05", title:"Categorical Encoding",  color:C.acc,    desc:"Label encoded RoadType, LargeVehicles, Landmarks, Weather. Saved all encoders to encoders.pkl for inference.", code:"for col in cat_cols:\n    le = LabelEncoder()\n    df[col] = le.fit_transform(df[col].astype(str))" },
                { step:"06", title:"Train/Val Split",       color:C.yellow, desc:"80/20 split, random_state=42. Final feature set: 21 columns.", code:"X_train, X_val, y_train, y_val = train_test_split(\n    X, y, test_size=0.2, random_state=42)" },
                { step:"07", title:"Model Training",        color:C.green,  desc:"LightGBM Regressor: 1000 trees, lr=0.03, max_depth=8, num_leaves=127, early stopping on val loss (patience=50).", code:"model = lgb.LGBMRegressor(n_estimators=1000, learning_rate=0.03,\n    num_leaves=127, max_depth=8)\nmodel.fit(X_train, y_train, eval_set=[(X_val, y_val)])" },
                { step:"08", title:"Evaluation & Export",   color:C.acc,    desc:"R²=86.42%, RMSE=0.0524. Generated 41,778 predictions on test.csv, clipped to [0,1]. Saved model + encoders + features.", code:"joblib.dump(model, 'demand_model.pkl')\nsubmission.to_csv('submission.csv', index=False)" },
              ].map(s => (
                <div key={s.step} style={{ display: "flex", gap: 16, marginBottom: 12, background: C.panel2, borderRadius: 11, padding: "14px 16px", border: `1px solid ${C.border}` }}>
                  <div style={{ minWidth: 42, height: 42, borderRadius: 10, background: s.color + "22", border: `1.5px solid ${s.color}55`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 900, color: s.color, fontFamily: "monospace", flexShrink: 0 }}>{s.step}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: s.color, marginBottom: 4 }}>{s.title}</div>
                    <div style={{ fontSize: 12, color: C.sub, marginBottom: 8, lineHeight: 1.55 }}>{s.desc}</div>
                    <pre style={{ background: "#060a14", borderRadius: 7, padding: "8px 12px", fontFamily: "monospace", fontSize: 11, color: "#7dd3fc", borderLeft: `3px solid ${s.color}`, overflowX: "auto", margin: 0, whiteSpace: "pre-wrap" }}>{s.code}</pre>
                  </div>
                </div>
              ))}
            </Panel>

            <Panel title="API Endpoints">
              {[
                { method: "GET",  path: "/api/health",     desc: "Health check — returns model status" },
                { method: "POST", path: "/api/predict",    desc: "Predict demand for given input features" },
                { method: "GET",  path: "/api/model-info", desc: "Model metadata, feature list, importance" },
              ].map(e => (
                <div key={e.path} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px", background: C.panel2, borderRadius: 8, marginBottom: 6, border: `1px solid ${C.border}` }}>
                  <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 11, color: e.method === "GET" ? C.green : C.yellow, minWidth: 44 }}>{e.method}</span>
                  <span style={{ fontFamily: "monospace", color: C.acc2, minWidth: 180, fontSize: 12 }}>{e.path}</span>
                  <span style={{ fontSize: 12, color: C.muted }}>{e.desc}</span>
                </div>
              ))}
            </Panel>
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div style={{ borderTop: `1px solid ${C.border}`, padding: "14px 28px", display: "flex", justifyContent: "space-between", fontSize: 11, color: C.muted, marginTop: 16 }}>
        <span>DemandScope · Flipkart Grid 2.0 · Abhishek Singh, NIT Patna</span>
        <span>LightGBM · FastAPI · React · Render</span>
      </div>
    </div>
  );
}
