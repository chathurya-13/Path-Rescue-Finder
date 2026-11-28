# Path Rescue Finder – Traveller Dashboards Edition

A Flask-based student project for safer journeys. The app keeps the original A* emergency grid planner and dispatcher portal, and adds a traveller-focused set of separate dashboards.

## Dashboards

- **Overview (`/`)** – navigation hub for all services.
- **Journey Planner (`/journey`)** – origin/destination search, route distance, estimated time, community road alerts, alternative route options and A* route selection.
- **Road Alerts (`/roads`)** – submit and view community road reports.
- **Nearby Hospitals (`/hospitals`)** – search OpenStreetMap hospital locations around a typed place or current location.
- **Nearby Cabs (`/cabs`)** – cab listing interface using explicitly labelled prototype/demo vehicles.
- **Women's Safety (`/safety`)** – choose a day or night travel time and get a 0–100 risk prediction (time of day, nearby road reports, weather at that hour, route length, travelling alone) with an SMS / WhatsApp alert message to a trusted contact.
- **Weather (`/weather`)** – current conditions and hourly forecast from Open-Meteo.
- **Safety Insights (`/analytics`)** – charts based on reports saved by this local project.
- **Authority portal (`/login`)** – original dispatcher login and A* grid rescue planner.
- **Classic traveller page (`/classic`)** – original combined traveller screen retained for compatibility.

## Run locally (Windows / VS Code)

Open the extracted project folder (the folder containing `app.py` and `requirements.txt`) in VS Code.

### Git Bash

```bash
python -m venv .venv
source .venv/Scripts/activate
python -m pip install -r requirements.txt
python app.py
```

### Windows PowerShell

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
py -m pip install -r requirements.txt
py app.py
```

Open http://127.0.0.1:5000 in your browser.

## APIs and data sources

- **OpenStreetMap tiles** display the interactive maps.
- **Nominatim** geocodes typed locations and performs reverse geocoding.
- **OSRM public demo routing service** supplies road-route geometry and route alternatives. The app's existing A* logic selects a path across the available route-candidate road segments and penalizes or avoids locally reported hazards.
- **OpenStreetMap Overpass / Nominatim** supply nearby hospital place records where available.
- **Open-Meteo Forecast API** supplies current and hourly weather. It does not require an API key for non-commercial use. See https://open-meteo.com/ and provide attribution when presenting or distributing the project.

Public community map services are shared services and may rate-limit requests or be temporarily unavailable. Do not use them as guaranteed emergency dispatch infrastructure.

## Important prototype limitations

- Community road reports are stored locally in `data/road_reports.json`. They are not official verified road closures and are not shared across different computers or deployments.
- Route geometry is provided by the public OSRM demo service. It is not a live incident feed. A* uses route alternatives plus this project's submitted reports; do not claim that all traffic jams, road closures or hazards are detected automatically.
- Safety prediction is a rule-based advisory estimate, not crime data. Alert buttons open the phone's SMS/WhatsApp app with a pre-filled message; nothing is sent automatically.
- Cab driver names, phone numbers (+91 90000 000xx) and plates are dummy demo values; replace them with real driver data from an operator.
- Cab listings, ETAs and fare ranges are sample data. There is no real driver location, cab booking, Uber/Ola integration or provider availability feed.
- Hospital search returns mapped locations only. It does not know live bed capacity, doctors on duty, emergency-room status or opening hours.
- Weather is forecast/model data and is not a substitute for official IMD or disaster-management alerts.
- Google Maps Platform Routes/Places can be integrated later if a Google Cloud project, enabled APIs, API key, billing and applicable quotas are configured. Keep any key server-side in an environment variable; never commit it to GitHub.

## Existing dispatcher demo login

- Username: `dispatcher`
- Password: `rescue123`

For a deployed/public version, set `DISPATCH_USERNAME`, `DISPATCH_PASSWORD` and a strong `FLASK_SECRET_KEY` environment variable. The demo credentials are for local evaluation only.

## Project files

- `app.py` – Flask routes and API endpoints.
- `pathfinder.py` – original A* grid path-finding implementation.
- `emergency_data.py` – original emergency grid and cell types.
- `templates/` – original pages plus separate dashboard pages.
- `static/` – original styles/scripts plus the new dashboard styles and client logic.
- `data/road_reports.json` – created automatically when the first road report is submitted.
