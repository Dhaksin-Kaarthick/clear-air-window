# Clear Air Window — AWS Serverless Backend

Serverless backend for **Clear Air Window**, helping campus cricket captains compare cricket grounds and practice time windows using multi-station air-quality readings.

## Architecture Overview

- **Runtime:** Python 3.12 on AWS Lambda
- **Data Ingestion:** Scheduled Amazon EventBridge rule invokes `collector.lambda_function.lambda_handler` to fetch OpenAQ v3 station metadata and latest pollutant measurements, preserve original measurement timestamps, prevent duplicate writes, and store normalized records in Amazon DynamoDB.
- **Persistence:** Three on-demand (`PAY_PER_REQUEST`) DynamoDB tables (`Stations`, `Readings`, `Grounds`).
- **REST API:** Amazon API Gateway (`prod` stage, CORS enabled) routes `GET` requests to `api.lambda_function.lambda_handler`.
- **Recommendation Integration:** `recommendation/engine_interface.py` provides a clean adapter for the independently developed recommendation algorithm module (`recommendation/engine.py`), with a clearly labelled placeholder fallback when unavailable.

---

## Project Structure

```text
backend/
├── api/
│   ├── handlers.py            # Route handlers and response/CORS formatting
│   └── lambda_function.py     # API Gateway Lambda router
├── collector/
│   ├── aq_api.py              # OpenAQ v3 client + Secrets Manager/env auth
│   ├── data_normalizer.py     # Validation, normalization, staleness checks
│   └── lambda_function.py     # EventBridge-triggered collector entrypoint
├── config/
│   └── settings.py            # Environment-driven configuration
├── database/
│   └── dynamodb.py            # DynamoDB repository + conditional deduplication
├── recommendation/
│   ├── __init__.py
│   └── engine_interface.py    # Teammate algorithm adapter + placeholder fallback
├── tests/
│   ├── test_api.py            # API & recommendation integration unit tests
│   └── test_collector.py      # Collector, deduplication & staleness unit tests
├── requirements.txt
├── template.yaml              # AWS SAM infrastructure definition
└── README.md
```

---

## 1. Python Environment & Dependency Setup

From the repository root (`Clean-Air-Flow/`):

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt pytest
```

---

## 2. Local Testing Commands

Run the full unit test suite (uses synthetic fixtures and in-memory DynamoDB stubs; makes zero live AWS or external API calls):

```bash
pytest tests -v
```

> **Linux / ROS note:** If your shell sources ROS (`PYTHONPATH` pointing to `/opt/ros/...`), `pytest` may attempt to autoload ROS plugins. Run with:
> ```bash
> PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 pytest tests -v
> ```

---

## 3. AWS Configuration

Configure credentials for an IAM user/role with permissions to deploy CloudFormation/SAM stacks:

```bash
aws configure
```

Verify your active AWS identity before deploying:

```bash
aws sts get-caller-identity
```

Never hardcode AWS keys or OpenAQ credentials in source files. Pass `OpenAqApiKey` (or `OpenAqSecretArn`) at deploy time.

---

## 4. SAM Build & Deployment Commands

Ensure the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) is installed, then run from `backend/`:

### Validate and Build

```bash
sam validate --lint
sam build
```

### Deploy (Interactive Guided Setup)

```bash
sam deploy --guided
```

### Deploy (Non-Interactive Example)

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

After deployment, note the `ApiBaseUrl` output from CloudFormation/SAM for the React frontend.

---

## 5. DynamoDB Schema

### `Stations`
- **Partition Key:** `station_id` (`S`)
- **Sample Record:**
```json
{
  "station_id": "S001",
  "station_name": "North Campus Monitoring Station",
  "latitude": 28.6892,
  "longitude": 77.2115,
  "provider": "openaq"
}
```

### `Readings`
- **Partition Key:** `station_id` (`S`)
- **Sort Key:** `timestamp` (`S`, ISO-8601 UTC original measurement timestamp)
- Deduplication is enforced via DynamoDB conditional puts (`attribute_not_exists(station_id) AND attribute_not_exists(#ts)`).
- **Sample Record:**
```json
{
  "station_id": "S001",
  "timestamp": "2026-12-17T06:50:00Z",
  "pm25": 54.2,
  "pm10": 98.6,
  "pollutant_values": {
    "pm25": 54.2,
    "pm10": 98.6
  },
  "ingestion_timestamp": "2026-12-17T07:00:05Z",
  "source": "openaq"
}
```

### `Grounds`
- **Partition Key:** `ground_id` (`S`)
- **Sample Record:**
```json
{
  "ground_id": "G001",
  "ground_name": "Main Cricket Ground",
  "latitude": 28.685,
  "longitude": 77.207
}
```

---

## 6. API Endpoint Documentation

All responses are JSON and include CORS headers (`Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`).

### `GET /stations`
Returns all monitoring stations and coordinates.
- **200 OK:**
```json
{
  "stations": [
    {
      "station_id": "S001",
      "station_name": "North Campus Monitoring Station",
      "latitude": 28.6892,
      "longitude": 77.2115,
      "provider": "openaq"
    }
  ],
  "count": 1
}
```

### `GET /grounds`
Returns all registered cricket grounds.
- **200 OK:**
```json
{
  "grounds": [
    {
      "ground_id": "G001",
      "ground_name": "Main Cricket Ground",
      "latitude": 28.685,
      "longitude": 77.207
    }
  ],
  "count": 1
}
```

### `GET /readings`
Returns readings with original timestamps, computed `age_minutes`, `is_stale`, and associated station info.
- **Query Parameters (optional):**
  - `station_id` — filter to a specific station
  - `limit` — integer `1..100` (default `20`)
- **Status Codes:** `200 OK`, `400 Bad Request` (invalid query param), `500 Internal Server Error`

### `GET /recommendations`
Passes grounds, stations, and recent readings to `recommendation/engine_interface.py`.
- **Query Parameters (optional):**
  - `ground_id` — filter recommendations to one ground
- **Status Codes:** `200 OK`, `400 Bad Request`, `404 Not Found` (unknown `ground_id`), `500 Internal Server Error`
- **Integration Contract (per ground):**
```json
{
  "ground_id": "G001",
  "ground_name": "Main Cricket Ground",
  "estimated_aqi": 92,
  "confidence": "HIGH",
  "recommended_window": {
    "start": "07:00",
    "end": "08:00"
  },
  "stations_used": [
    {
      "station_id": "S001",
      "distance_km": 1.2,
      "last_reported": "2026-12-17T06:50:00Z",
      "age_minutes": 10
    }
  ],
  "reason": "Recent readings from nearby stations"
}
```

---

## 7. Integrating the Recommendation Algorithm

To plug in the recommendation engine without changing API or database code:
1. Create `backend/recommendation/engine.py` (or set `RECOMMENDATION_ENGINE_MODULE` to another import path).
2. Implement:
   ```python
   def generate_recommendations(grounds, stations, readings, reference_time=None):
       ...
   ```
3. Return a list of dictionaries matching the `/recommendations` contract above. Until that module exists, the API returns `"engine_status": "placeholder"` with `"is_placeholder": true`.

---

## 8. Troubleshooting

- **OpenAQ returns 401/403 or empty results:** Check `OPENAQ_API_KEY` (or `OPENAQ_SECRET_ARN`) and ensure `SearchLatitude`/`SearchLongitude` are valid WGS84 coordinates and `SearchRadiusMeters` is `<= 25000`.
- **Collector reports `"status": "degraded"`:** Upstream API timed out or returned an error. Inspect CloudWatch Logs under `/aws/lambda/<stack>-collector`. No fake readings are written during outages.
- **`/grounds` or `/recommendations` returns empty lists:** Seed initial cricket ground items into the `Grounds` DynamoDB table (`ground_id`, `ground_name`, `latitude`, `longitude`).
- **CORS blocked in browser:** Verify `AllowedOrigin` in SAM parameters matches your React dev/prod origin (e.g., `http://localhost:5173`).
- **`pytest` fails with `launch_testing` / `No module named 'yaml'`:** Run `PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 pytest tests -v` to prevent global ROS plugins from loading inside the virtualenv.
