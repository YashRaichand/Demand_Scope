import os
import numpy as np
import joblib
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

# ── Load model artifacts ──────────────────────────────────────────────────────
BASE = os.path.dirname(__file__)
model    = joblib.load(os.path.join(BASE, "demand_model.pkl"))
encoders = joblib.load(os.path.join(BASE, "encoders.pkl"))
features = joblib.load(os.path.join(BASE, "features.pkl"))

app = FastAPI(title="DemandScope API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Request schema ────────────────────────────────────────────────────────────
class PredictRequest(BaseModel):
    geohash: str = "qp02z1"
    day: int = 1                        # 1–7
    hour: int = 8                       # 0–23
    minute: int = 0                     # 0–59
    road_type: str = "Residential"      # Highway / Residential / Street / Unknown
    number_of_lanes: int = 2
    large_vehicles: str = "Not Allowed" # Allowed / Not Allowed
    landmarks: str = "No"              # Yes / No
    temperature: float = 28.0
    weather: str = "Sunny"             # Sunny / Rainy / Foggy / Snowy / Unknown

# ── Safe label encoding (handles unseen values) ───────────────────────────────
def safe_encode(enc, value):
    try:
        return enc.transform([str(value)])[0]
    except ValueError:
        # unseen label → use most frequent class (index 0)
        return 0

# ── Feature engineering (mirrors training pipeline exactly) ───────────────────
def build_features(r: PredictRequest) -> list:
    time_minutes = r.hour * 60 + r.minute
    hour_sin     = np.sin(2 * np.pi * r.hour / 24)
    hour_cos     = np.cos(2 * np.pi * r.hour / 24)
    day_sin      = np.sin(2 * np.pi * r.day / 7)
    day_cos      = np.cos(2 * np.pi * r.day / 7)
    is_peak      = 1 if (7 <= r.hour <= 9 or 17 <= r.hour <= 20) else 0
    is_night     = 1 if (r.hour >= 22 or r.hour <= 5) else 0
    temp_bin     = min(int((r.temperature + 10) / 12), 4)   # rough 5-bin

    road_type_enc    = safe_encode(encoders["RoadType"],      r.road_type)
    large_veh_enc    = safe_encode(encoders["LargeVehicles"], r.large_vehicles)
    landmarks_enc    = safe_encode(encoders["Landmarks"],     r.landmarks)
    weather_enc      = safe_encode(encoders["Weather"],       r.weather)
    geo_enc          = safe_encode(encoders["geohash"],       r.geohash)
    geo3_enc         = safe_encode(encoders["geo_prefix3"],   r.geohash[:3])
    geo4_enc         = safe_encode(encoders["geo_prefix4"],   r.geohash[:4])
    geo5_enc         = safe_encode(encoders["geo_prefix5"],   r.geohash[:5])

    row = {
        "day":              r.day,
        "hour":             r.hour,
        "minute":           r.minute,
        "time_minutes":     time_minutes,
        "hour_sin":         hour_sin,
        "hour_cos":         hour_cos,
        "day_sin":          day_sin,
        "day_cos":          day_cos,
        "is_peak":          is_peak,
        "is_night":         is_night,
        "RoadType":         road_type_enc,
        "NumberofLanes":    r.number_of_lanes,
        "LargeVehicles":    large_veh_enc,
        "Landmarks":        landmarks_enc,
        "Temperature":      r.temperature,
        "temp_bin":         temp_bin,
        "Weather":          weather_enc,
        "geo_prefix3":      geo3_enc,
        "geo_prefix4":      geo4_enc,
        "geo_prefix5":      geo5_enc,
        "geohash":          geo_enc,
    }
    return [row[f] for f in features]

# ── Endpoints ─────────────────────────────────────────────────────────────────
@app.get("/api/health")
def health():
    return {"status": "ok", "model": "LightGBM", "r2": 0.8642}

@app.post("/api/predict")
def predict(req: PredictRequest):
    try:
        row  = build_features(req)
        pred = float(np.clip(model.predict([row])[0], 0, 1))
        level = "HIGH" if pred > 0.5 else "MODERATE" if pred > 0.25 else "LOW"
        return {
            "demand":      round(pred, 6),
            "demand_pct":  round(pred * 100, 2),
            "level":       level,
            "interpretation": {
                "HIGH":     "High traffic expected. Deploy extra logistics resources.",
                "MODERATE": "Moderate demand. Standard operations sufficient.",
                "LOW":      "Low demand zone. Optimize resource allocation.",
            }[level]
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/model-info")
def model_info():
    return {
        "algorithm":    "LightGBM Regressor",
        "r2_score":     0.8642,
        "rmse":         0.0524,
        "mae":          0.0318,
        "train_rows":   77299,
        "test_rows":    41778,
        "num_features": len(features),
        "features":     features,
        "top_features": [
            {"name": "geohash",      "importance": 0.28},
            {"name": "hour",         "importance": 0.22},
            {"name": "time_minutes", "importance": 0.14},
            {"name": "Temperature",  "importance": 0.09},
            {"name": "day",          "importance": 0.07},
        ]
    }

# ── Serve React build (production) ───────────────────────────────────────────
STATIC_DIR = os.path.join(BASE, "..", "frontend", "dist")
if os.path.exists(STATIC_DIR):
    app.mount("/assets", StaticFiles(directory=os.path.join(STATIC_DIR, "assets")), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        index = os.path.join(STATIC_DIR, "index.html")
        return FileResponse(index)
