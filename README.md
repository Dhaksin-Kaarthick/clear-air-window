<div align="center">

# 🍉 Clear Air Window

**Know the air before you play.**

A cricket practice briefing app that finds the cleanest ground and the best time to train.

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-7-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev)
[![AWS](https://img.shields.io/badge/AWS-Serverless-FF9900?style=for-the-badge&logo=amazonwebservices&logoColor=white)](https://aws.amazon.com)

[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org)
[![AWS SAM](https://img.shields.io/badge/AWS-SAM-FF9900?style=for-the-badge&logo=amazonwebservices&logoColor=white)](https://aws.amazon.com/serverless/sam/)
[![DynamoDB](https://img.shields.io/badge/DynamoDB-On--Demand-4053D6?style=for-the-badge&logo=amazondynamodb&logoColor=white)](https://aws.amazon.com/dynamodb/)
[![OpenAQ](https://img.shields.io/badge/OpenAQ-v3-00A67E?style=for-the-badge&logo=leaflet&logoColor=white)](https://openaq.org)

**Winter Hacks 2026 · WeMakeDevs × AWS Builder Center**

</div>

---

## 📖 The Short Story

> Cricket practice is held outdoors. Poor air can harm players.
> Air quality changes through the day. Grounds do not show which nearby station is closest, or when the air is safest.

**Clear Air Window** reads nearby air-quality stations, estimates the air at every cricket ground, and gives the team **one clear answer**:

| Question | Answer |
| --- | --- |
| 🏟️ Which ground? | The cleanest ground, ranked by estimated AQI |
| ⏰ Which time? | The best practice window in the next hours |
| 🎯 How sure? | A confidence level with the full evidence |

---

## ✨ What It Does

<table>
<tr>
<td width="50%" valign="top">

### 🌅 Briefing
The main call. Shows the top ground and window, a **24-hour air clock** (red arc = practice window, inner arc = AQI), key stats, a day ribbon of hourly air for today, and practice windows.

</td>
<td width="50%" valign="top">

### 🏆 Grounds
Scoreboard cards for every ground. Rank, AQI, category, confidence, practice window, latest reading, station count and stale note.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🗺️ Map
An SVG map of grounds and stations. Zoom to all grounds or one ground. Rank circles, freshness rings, dashed links to the stations used, tooltips and keyboard selection.

</td>
<td width="50%" valign="top">

### 📈 Trends
Per-station AQI trend lines with a **suitable-limit band** (AQI 0–100) and a dashed ground-estimate line.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🔬 Method
The five engine steps and the full evidence for the selected ground: confidence score, factors, outlier note, weighted vs nearest comparison, stations used and warnings.

</td>
<td width="50%" valign="top">

### ⌨️ Shortcuts
`1`–`5` switch views. `Cmd/Ctrl+K` or `/` opens the command palette. `R` refreshes. `[` / `]` cycle grounds.

</td>
</tr>
</table>

### 🍉 The Look

The UI is a **watermelon scoreboard**. Dark rind-green night background. Flesh-red accents. Seed-brown ink. Pale pith text. Two rind greens for data.

- **Type:** Unbounded (display), Space Mono (labels), Instrument Sans (body)
- **Effects:** film grain, rind-to-flesh strip, soft glows, shine sweep on hover
- **Motion:** count-up numbers, staggered cards, chart line draw, scroll progress. All motion stops for reduced motion.
- **Access:** keyboard controls, visible focus rings, labelled charts and map, semantic headings

---

## 🛠️ Tech Stack

<div align="center">

| Frontend | Backend | Cloud |
| :---: | :---: | :---: |
| React + TypeScript | Python 3.12 | AWS Lambda |
| Vite | OpenAQ v3 client | Amazon API Gateway |
| Hand-drawn SVG charts | Unit tests with stubs | Amazon DynamoDB |
| Five hash-routed views | Recommendation adapter | Amazon EventBridge |
| Watermelon theme | Staleness + dedupe checks | AWS SAM + CloudFormation |

</div>

---

## 🏗️ Architecture

```mermaid
flowchart LR
    A[OpenAQ v3 API] -->|station data + readings| B[Collector Lambda]
    E[EventBridge<br/>every 15 min] --> B
    B -->|no duplicate writes| D[(DynamoDB<br/>Stations · Readings · Grounds)]
    U[React App<br/>Briefing · Grounds · Map · Trends · Method] -->|GET| G[API Gateway]
    G --> F[API Lambda]
    F --> D
    F --> R[Recommendation Engine]
    R --> F
```

- **Collector Lambda:** scheduled by EventBridge. Fetches station data and readings, keeps the original measurement times, checks for stale data, and writes to DynamoDB without duplicates.
- **API Lambda:** routes `GET` requests from API Gateway. Reads the tables and calls the recommendation engine.
- **Recommendation engine:** an adapter (`recommendation/engine_interface.py`) connects the scoring module. If the module is missing, the API returns a clearly marked placeholder.
- **Frontend:** a single-page app with five hash-routed views. It calls the API and shows the results.

---

## 📂 Project Structure

```text
clear-air-window/
├── README.md
├── frontend/
│   ├── index.html                  # fonts + favicon
│   ├── package.json
│   ├── vite.config.ts
│   ├── .env.example
│   └── src/
│       ├── App.tsx                 # views, hash routing, palette, shortcuts
│       ├── styles.css              # watermelon theme and motion
│       ├── api/                    # live client, mock adapter, errors
│       ├── lib/                    # AQI helpers, formatting, views
│       ├── data/mock/              # sample stations, grounds, readings
│       └── components/             # Header, AirClock, AirRibbon, GroundCard,
│                                   # MapView, AqiTrendChart, GroundDetail, ...
└── backend/
    ├── template.yaml               # AWS SAM infrastructure
    ├── requirements.txt
    ├── api/                        # API Lambda router and handlers
    ├── collector/                  # OpenAQ client, normalizer, Lambda
    ├── database/                   # DynamoDB repository
    ├── recommendation/             # engine adapter and fallback
    └── tests/                      # unit tests with in-memory stubs
```

---

## 🚀 Quick Start

### Frontend

> Requires Node.js 18 or later.

```bash
cd frontend
npm install
npm run dev
```

Open the printed URL (default `http://localhost:5173`). With no environment file, the app uses sample data. The header shows a **Mock data** badge.

<details>
<summary><b>🔌 Connect the live backend</b></summary>

1. Deploy the backend and copy the `ApiBaseUrl` output.
2. Create `frontend/.env.local`:

   ```bash
   VITE_API_BASE_URL=https://abc123.execute-api.ap-south-1.amazonaws.com/prod
   ```

3. Restart the dev server. The badge changes to **Live API**.

If the live call fails, a clear error shows with a retry button. Make sure the backend `AllowedOrigin` matches the frontend origin.

</details>

<details>
<summary><b>📦 Build for production</b></summary>

```bash
npm run build     # type-check and production build in dist/
npm run preview   # serve the production build locally
```

</details>

### Backend

> Requires Python 3.12, the AWS CLI, the AWS SAM CLI and AWS credentials with deploy rights.

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt pytest
pytest tests -v
```

```bash
sam validate --lint
sam build
sam deploy --guided
```

<details>
<summary><b>⚙️ Non-interactive deploy example</b></summary>

```bash
sam deploy \
  --stack-name clear-air-window-backend \
  --region ap-south-1 \
  --capabilities CAPABILITY_IAM \
  --resolve-s3 \
  --parameter-overrides \
    CollectionSchedule="rate(15 minutes)" \
    SearchLatitude=28.6863 \
    SearchLongitude=77.2110 \
    SearchRadiusMeters=25000 \
    AllowedOrigin="http://localhost:5173" \
    OpenAqApiKey="YOUR_OPENAQ_API_KEY"
```

For a hosted frontend, set `AllowedOrigin` to the Amplify URL. Never commit keys.

</details>

---

## 🔗 API Reference

<div align="center">

| Route | Purpose |
| --- | --- |
| `GET /grounds` | Map ground markers |
| `GET /stations` | Map station markers and names |
| `GET /readings?limit=100` | Trend chart and day ribbon. Optional `station_id` and `limit` (1–100). |
| `GET /recommendations` | Briefing, ground cards, windows, confidence, evidence. Optional `ground_id`. |

</div>

All responses are JSON with CORS headers. Readings keep their original timestamps, age in minutes and a stale flag.

---

## 🗄️ Data Tables

| Table | Partition key | Sort key | Holds |
| --- | --- | --- | --- |
| `Stations` | `station_id` | — | Station name, coordinates, provider |
| `Readings` | `station_id` | `timestamp` | PM2.5, PM10, pollutant values, source time, ingestion time |
| `Grounds` | `ground_id` | — | Ground name and coordinates |

---

## ☁️ How AWS Is Used

| Service | Role |
| --- | --- |
| ⚡ **AWS Lambda** | Runs the collector and API code. No servers to manage. |
| ⏱️ **Amazon EventBridge** | Triggers the collector on a schedule. |
| 🌐 **Amazon API Gateway** | One public REST URL with CORS support. |
| 🗃️ **Amazon DynamoDB** | Stores stations, readings and grounds. On-demand mode. Conditional writes stop duplicates. |
| 🧱 **AWS SAM + CloudFormation** | Deploy the whole backend from one template. |
| 🚢 **AWS Amplify** | Hosts the built frontend and serves the public URL. |

---

## ⚠️ Limits

- The trend chart and day ribbon compute a station-level AQI from PM2.5 and PM10 using CPCB sub-index breakpoints. They are for display only. Ground estimates and confidence always come from the backend engine.
- The day ribbon averages the stations used in the selected ground estimate. Hours with no stored reading show **no reading**. Future hours show **no forecast** and are never invented.
- The map is a simple latitude/longitude drawing made with SVG. It does not load map tiles, so it works offline.
- A ground without usable stations shows **Insufficient data** and **Not ranked**. The app never shows a fake AQI.
- Fonts load from Google Fonts. Without internet the app falls back to system fonts and still works.
- This app gives decision support. It is not medical advice.

---

## 👥 Team

<table>
<tr>
<th>Member</th>
<th>Role</th>
<th>Key deliverables</th>
</tr>
<tr>
<td><b>Member 1</b></td>
<td>Backend &amp; Cloud</td>
<td>OpenAQ collector, DynamoDB tables, API handlers, SAM template, deploy</td>
</tr>
<tr>
<td><b>Member 2</b></td>
<td>Recommendation Engine</td>
<td>Station selection, AQI estimate, confidence scoring, practice windows</td>
</tr>
<tr>
<td><b>Member 3</b></td>
<td>Frontend &amp; Design</td>
<td>Five views, watermelon theme, air clock, map, charts, accessibility</td>
</tr>
</table>

> Replace the names and roles above with your real team details.

---

<div align="center">

### 🏏 Built for Winter Hacks 2026

**WeMakeDevs × AWS Builder Center**

*Play smarter. Breathe better.*

</div>
