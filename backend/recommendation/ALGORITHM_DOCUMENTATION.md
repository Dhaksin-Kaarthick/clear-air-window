# Clear Air Window — Recommendation Engine Algorithm Documentation

This document describes the Member 2 AQI intelligence and recommendation engine (`backend/recommendation/`), designed to integrate cleanly with Member 1's AWS backend via `recommendation/engine_interface.py`.

---

## 1. Haversine Distance (`distance.py`)

Given ground coordinates $(\phi_1, \lambda_1)$ and station coordinates $(\phi_2, \lambda_2)$ in decimal degrees (converted to radians):

$$
a = \sin^2\!\left(\frac{\phi_2 - \phi_1}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\!\left(\frac{\lambda_2 - \lambda_1}{2}\right)
$$

$$
c = 2 \cdot \operatorname{atan2}\!\left(\sqrt{a}, \sqrt{1 - a}\right), \qquad d = R_{\oplus} \cdot c
$$

where $R_{\oplus} = 6371.0\text{ km}$.

- Invalid, missing, boolean, `NaN`/`Inf`, or out-of-range coordinates ($\phi \notin [-90, 90]$ or $\lambda \notin [-180, 180]$) are rejected (`None`).
- Stations are ranked ascending by distance and filtered by configurable `max_distance_km` (default `25.0 km`).

---

## 2. Reading Freshness Decay (`freshness.py`)

Age is computed strictly from the station's original timezone-aware measurement `timestamp` relative to `reference_time` (UTC), never from `ingestion_timestamp`:

$$
\text{age}_i = \frac{t_{\text{eval}} - t_{\text{measured}, i}}{60} \quad (\text{minutes})
$$

$$
F_i = \exp\!\left(-\frac{\text{age}_i}{\tau}\right)
$$

Default configurable thresholds (`FreshnessConfig`):
- $\tau = 60.0$ minutes
- `FRESH`: $\text{age}_i \le 30$ min
- `AGING`: $30 < \text{age}_i \le 90$ min
- `STALE`: $90 < \text{age}_i \le 180$ min
- `EXPIRED`: $\text{age}_i > 180$ min (`is_usable = False`)
- Missing, malformed, timezone-naive, or future timestamps ($\text{age}_i < 0$) are rejected (`INVALID`, $F_i = 0$).

---

## 3. Distance- & Freshness-Weighted AQI Estimation (`estimation.py`)

### Compatible AQI & CPCB Sub-Index Calculation
Raw pollutant concentrations (e.g., $\text{PM}_{2.5}$ in $\mu\text{g/m}^3$) are **never** treated directly as AQI.
- If a station provides an explicit compatible `aqi` (`CPCB` scale), it is used directly.
- Otherwise, each valid pollutant concentration $C_p$ is converted into an Indian CPCB National Air Quality Index (NAQI) sub-index via linear interpolation across official CPCB breakpoints $[B_{\text{Lo}}, B_{\text{Hi}}] \to [I_{\text{Lo}}, I_{\text{Hi}}]$:

$$
I_p = \frac{I_{\text{Hi}} - I_{\text{Lo}}}{B_{\text{Hi}} - B_{\text{Lo}}} (C_p - B_{\text{Lo}}) + I_{\text{Lo}}
$$

- A station's derived AQI is $\max_p I_p$ across its valid compatible pollutants.
- Individual pollutant concentrations (`pm25`, `pm10`, etc.) are estimated per pollutant separately; incompatible pollutants are never averaged together.

### Spatial + Temporal Weighting
For each usable station $i$ within `max_distance_km` and `stale_max_minutes`:

$$
D_i = \frac{1}{(d_i + \epsilon)^2}, \qquad W_i = D_i \cdot F_i
$$

$$
\text{Estimated\_AQI} = \operatorname{round}\!\left(\frac{\sum_i W_i \cdot \text{AQI}_i}{\sum_i W_i}\right)
$$

Default parameters: $\epsilon = 0.5\text{ km}$, `max_distance_km = 25.0 km`.

### Baseline Comparison
`compare_with_baseline` compares this weighted estimate against a naive **nearest-station-only** baseline (`estimate_nearest_station_baseline`), highlighting when the nearest station is stale/expired, distant, or differs significantly.

---

## 4. Station Disagreement Analysis (`station_analysis.py`)

Given station values $\{x_1, \dots, x_n\}$ ($n \ge 2$):
- **Mean:** $\mu = \frac{1}{n}\sum x_i$, **Median:** $M$
- **Sample Standard Deviation:** $s = \sqrt{\frac{1}{n-1}\sum (x_i - \mu)^2}$
- **Coefficient of Variation:** $\text{CV} = s / \mu$ (when $\mu > 0$)
- **Outlier Detection ($n \ge 3$):** Modified Z-score using Median Absolute Deviation ($\text{MAD} = \operatorname{median}(|x_i - M|)$):
  $$M_i = \frac{0.6745 \, |x_i - M|}{\text{MAD}}$$
  Flagged when $M_i \ge 3.5$ (with absolute/relative deviation fallback when $\text{MAD} = 0$).

Disagreeing stations are **not** automatically discarded; instead, disagreement is classified (`LOW`, `MODERATE`, `HIGH`, `SINGLE_STATION`, `INSUFFICIENT_DATA`), warnings are attached, and confidence is penalized.

---

## 5. Confidence Scoring (`confidence.py`)

Confidence is scored on $0\text{–}100$ purely from evidence quality (low AQI never increases confidence):

$$
\text{Score}_{\text{raw}} = 25 f_{\text{proximity}} + 25 f_{\text{freshness}} + 15 f_{\text{count}} + 15 f_{\text{agreement}} + 10 f_{\text{availability}} + 10 f_{\text{coverage}}
$$

Classification (`ConfidenceConfig`):
- `80–100`: `HIGH`
- `50–79`: `MODERATE`
- `1–49`: `LOW`
- `0`: `INSUFFICIENT DATA`

Conservative safety caps:
- `0` usable stations $\to 0$ (`INSUFFICIENT DATA`)
- Single `STALE` station $\to \le 45$ (`LOW`)
- All stations `STALE` $\to \le 49$ (`LOW`)
- Single station (even fresh) $\to \le 75$ (`MODERATE`, explicit coverage warning)
- `HIGH` inter-station disagreement $\to \le 65$ (`MODERATE`)

---

## 6. Practice Time Window Recommendation (`time_recommendation.py`)

Evaluates configurable candidate windows (default `06:00–07:00`, `07:00–08:00`, `08:00–09:00`, `09:00–10:00`):
1. **`CURRENT_OBSERVATION`:** Used only when `reference_time` falls within or up to `30` minutes before the candidate window and readings are not `STALE`.
2. **`EXPLICIT_FORECAST`:** Used when explicitly labelled forecast data is supplied for that ground/window.
3. **`HISTORICAL_PATTERN`:** Used when historical hourly patterns are supplied (with a confidence penalty).
4. **`INSUFFICIENT_DATA`:** Assigned when no live observation applies and no forecast/historical pattern exists—future AQI values are never fabricated from current readings.

A window is `SUITABLE` only when `expected_aqi <= 100` (CPCB `Good`/`Satisfactory`) and `confidence_score >= 50`. Outputs include CPCB health guidance and an explicit decision-support disclaimer.

---

## 7. Assumptions & Limitations

- **Instantaneous vs. 24-hour CPCB averaging:** OpenAQ v3 `/latest` reports point-in-time/recent sensor measurements rather than 24-hour rolling averages; CPCB sub-indices computed from latest readings are prototype estimates, not official CPCB daily bulletins.
- **No statistical calibration:** Confidence weights and caps are prototype heuristics and have not been calibrated against ground-truth reference monitors placed on cricket grounds.
- **Local micro-sources:** Roadside traffic, dust from pitch preparation, or localized burning near a ground may not be captured by regional monitoring stations.
- **Decision-support only:** Practice recommendations do not constitute medical advice or a safety guarantee.

---

## 8. Example Input & Output

### Input (Passed by `engine_interface.py`)
```json
{
  "grounds": [
    {"ground_id": "G001", "ground_name": "Main Cricket Ground", "latitude": 28.685, "longitude": 77.207}
  ],
  "stations": [
    {"station_id": "S001", "station_name": "North Station", "latitude": 28.6892, "longitude": 77.2115},
    {"station_id": "S002", "station_name": "South Station", "latitude": 28.6805, "longitude": 77.2025}
  ],
  "readings": [
    {"station_id": "S001", "timestamp": "2026-12-17T06:50:00Z", "pm25": 42.0, "pm10": 78.0},
    {"station_id": "S002", "timestamp": "2026-12-17T06:50:00Z", "pm25": 46.0, "pm10": 82.0}
  ],
  "reference_time": "2026-12-17T07:00:00Z"
}
```

### Output (One Ground Entry from `generate_recommendations`)
```json
{
  "ground_id": "G001",
  "ground_name": "Main Cricket Ground",
  "estimated_aqi": 80,
  "is_estimated": true,
  "aqi_basis": "CPCB_SUB_INDEX",
  "confidence": "MODERATE",
  "confidence_score": 76,
  "confidence_details": {
    "score": 76,
    "level": "MODERATE",
    "factors": {
      "proximity": 0.87,
      "freshness": 0.8465,
      "station_count": 0.6667,
      "agreement": 1.0,
      "data_availability": 1.0,
      "geographic_coverage": 0.8667
    }
  },
  "recommended_window": {
    "start": "07:00",
    "end": "08:00",
    "expected_aqi": 80,
    "confidence_score": 76,
    "data_source": "CURRENT_OBSERVATION"
  },
  "stations_used": [
    {
      "station_id": "S001",
      "distance_km": 0.64,
      "last_reported": "2026-12-17T06:50:00Z",
      "age_minutes": 10.0,
      "freshness": "FRESH",
      "freshness_score": 0.846482,
      "weight": 0.5015,
      "aqi": 78
    },
    {
      "station_id": "S002",
      "distance_km": 0.67,
      "last_reported": "2026-12-17T06:50:00Z",
      "age_minutes": 10.0,
      "freshness": "FRESH",
      "freshness_score": 0.846482,
      "weight": 0.4985,
      "aqi": 82
    }
  ],
  "warnings": [],
  "comparison_status": "RANKED",
  "rank": 1,
  "reason": "Estimated AQI 80 from 2 station(s) (nearest 0.64 km, confidence MODERATE [76/100]). Best candidate window: 07:00–08:00."
}
```
