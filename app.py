import hmac
import math
import heapq
import time
from pathlib import Path
import json
import os
import urllib.parse
import urllib.request
import urllib.error
from functools import wraps
from flask import Flask, render_template, request, jsonify, redirect, session, url_for
from emergency_data import DEFAULT_GRID, CELL_TYPES
from pathfinder import find_emergency_route

app = Flask(__name__)
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "local-demo-secret-change-before-deployment")
DISPATCH_USERNAME = os.environ.get("DISPATCH_USERNAME", "dispatcher")
DISPATCH_PASSWORD = os.environ.get("DISPATCH_PASSWORD", "rescue123")


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("dispatcher"):
            return redirect(url_for("login", next=request.path))
        return view(*args, **kwargs)
    return wrapped


@app.route("/login", methods=["GET", "POST"])
def login():
    error = None
    if request.method == "POST":
        username = request.form.get("username", "")
        password = request.form.get("password", "")
        if hmac.compare_digest(username, DISPATCH_USERNAME) and hmac.compare_digest(password, DISPATCH_PASSWORD):
            session.clear()
            session["dispatcher"] = username
            return redirect(url_for("dispatch"))
        error = "Username or password is incorrect."
    return render_template("login.html", error=error)


@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/api/hospitals", methods=["GET"])
def nearby_hospitals():
    try:
        lat = float(request.args.get("lat", ""))
        lon = float(request.args.get("lon", ""))
        radius = max(1000, min(20000, int(request.args.get("radius", 10000))))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Provide valid latitude and longitude coordinates."}), 400

    query = (
        f'[out:json][timeout:15];(nwr["amenity"="hospital"](around:{radius},{lat},{lon});'
        f'nwr["healthcare"="hospital"](around:{radius},{lat},{lon}););out center tags;'
    )
    payload = urllib.parse.urlencode({"data": query}).encode("utf-8")
    for endpoint in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "AegisRescuePlanner/1.0"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as response:
                data = json.loads(response.read().decode("utf-8"))
            hospitals = {}
            for element in data.get("elements", []):
                tags = element.get("tags", {})
                point = element.get("center", element)
                name = tags.get("name")
                if not name or "lat" not in point or "lon" not in point:
                    continue
                key = (name, round(point["lat"], 5), round(point["lon"], 5))
                hospitals[key] = {
                    "name": name,
                    "point": [point["lat"], point["lon"]],
                    "type": tags.get("healthcare", tags.get("amenity", "Hospital")),
                    "phone": tags.get("phone") or tags.get("contact:phone", ""),
                    "address": ", ".join(filter(None, (tags.get("addr:suburb"), tags.get("addr:city")))),
                }
            if hospitals:
                return jsonify({"hospitals": list(hospitals.values()), "source": "OpenStreetMap"})
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as error:
            continue

    # Nominatim is a separate OpenStreetMap index and serves as a fallback when
    # public Overpass query servers are busy or unreachable.
    import math
    lat_delta = radius / 111000
    lon_delta = radius / max(111000 * math.cos(math.radians(lat)), 1000)
    viewbox = f"{lon-lon_delta},{lat+lat_delta},{lon+lon_delta},{lat-lat_delta}"
    params = urllib.parse.urlencode({
        "format": "jsonv2", "q": "hospital", "limit": 40,
        "viewbox": viewbox, "bounded": 1, "addressdetails": 1,
    })
    req = urllib.request.Request(
        f"https://nominatim.openstreetmap.org/search?{params}",
        headers={"User-Agent": "AegisRescuePlanner/1.0", "Accept-Language": "en"},
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as response:
            results = json.loads(response.read().decode("utf-8"))
        hospitals = []
        for item in results:
            try:
                hospital_lat, hospital_lon = float(item["lat"]), float(item["lon"])
            except (KeyError, TypeError, ValueError):
                continue
            # Nominatim's viewbox is rectangular; enforce the requested radius.
            delta_lat = math.radians(hospital_lat - lat)
            delta_lon = math.radians(hospital_lon - lon)
            a = math.sin(delta_lat / 2) ** 2 + math.cos(math.radians(lat)) * math.cos(math.radians(hospital_lat)) * math.sin(delta_lon / 2) ** 2
            distance_km = 6371 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
            if distance_km > radius / 1000:
                continue
            address = item.get("address", {})
            hospitals.append({
                "name": item.get("name") or item.get("display_name", "Hospital").split(",")[0],
                "point": [hospital_lat, hospital_lon],
                "type": item.get("type", "Hospital"),
                "phone": "",
                "address": ", ".join(filter(None, (address.get("suburb"), address.get("city"), address.get("town")))),
            })
        return jsonify({"hospitals": hospitals, "source": "OpenStreetMap"})
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return jsonify({"error": "Hospital lookup services are unreachable. Check the computer's internet connection and retry."}), 503

@app.route("/")
def index():
    return render_template("dashboard_home.html", page="home")

@app.route("/classic")
def classic_view():
    """Keep the original combined traveller screen available for compatibility."""
    return render_template("traveller.html")

@app.route("/journey")
def journey_dashboard():
    return render_template("dashboard_journey.html", page="journey")

@app.route("/roads")
def roads_dashboard():
    return render_template("dashboard_roads.html", page="roads")

@app.route("/hospitals")
def hospitals_dashboard():
    return render_template("dashboard_hospitals.html", page="hospitals")

@app.route("/cabs")
def cabs_dashboard():
    return render_template("dashboard_cabs.html", page="cabs")

@app.route("/safety")
def safety_dashboard():
    return render_template("dashboard_safety.html", page="safety")

@app.route("/weather")
def weather_dashboard():
    return render_template("dashboard_weather.html", page="weather")

@app.route("/analytics")
def analytics_dashboard():
    return render_template("dashboard_analytics.html", page="analytics")


@app.route("/dispatch")
@login_required
def dispatch():
    return render_template("index.html")


# ---------------------------------------------------------------------------
# Traveller-facing route planner APIs.
# Live road routing/geocoding use public OpenStreetMap demo services.
# Road reports are user-submitted local prototype data; cabs are demo records.
# ---------------------------------------------------------------------------
DATA_DIR = Path(__file__).resolve().parent / "data"
REPORTS_FILE = DATA_DIR / "road_reports.json"


def _load_road_reports():
    try:
        return json.loads(REPORTS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []


def _save_road_reports(reports):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_FILE.write_text(json.dumps(reports, indent=2), encoding="utf-8")


def _haversine_m(a, b):
    radius = 6371000
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    value = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return radius * 2 * math.atan2(math.sqrt(value), math.sqrt(1 - value))


def _geocode_place(query):
    params = urllib.parse.urlencode({"format": "jsonv2", "limit": 1, "q": query})
    req = urllib.request.Request(
        f"https://nominatim.openstreetmap.org/search?{params}",
        headers={"User-Agent": "PathRescueFinder/1.0 (student project)", "Accept-Language": "en"},
    )
    with urllib.request.urlopen(req, timeout=12) as response:
        results = json.loads(response.read().decode("utf-8"))
    if not results:
        raise ValueError(f"Could not find “{query}”. Try adding a city or nearby landmark.")
    item = results[0]
    return {
        "name": item.get("display_name", query).split(",")[0],
        "display_name": item.get("display_name", query),
        "point": [float(item["lat"]), float(item["lon"])],
    }


def _point_near_segment(point, a, b, threshold_m):
    # Local equirectangular projection is sufficient for short road segments.
    lat0 = math.radians(point[0])
    scale_x = 111320 * math.cos(lat0)
    scale_y = 110540
    px, py = 0.0, 0.0
    ax, ay = (a[1] - point[1]) * scale_x, (a[0] - point[0]) * scale_y
    bx, by = (b[1] - point[1]) * scale_x, (b[0] - point[0]) * scale_y
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    t = 0 if denom == 0 else max(0, min(1, -(ax * dx + ay * dy) / denom))
    nearest_x, nearest_y = ax + t * dx, ay + t * dy
    return math.hypot(nearest_x - px, nearest_y - py) <= threshold_m


def _segment_reports(a, b, reports):
    matched = []
    for report in reports:
        point = report.get("point")
        if not point:
            continue
        kind = report.get("type", "Other")
        radius = 180 if kind == "Road blockage" else 220
        if _point_near_segment(point, a, b, radius):
            matched.append(report)
    return matched


def _astar_over_route_candidates(route_candidates, reports):
    """A* over the road-coordinate graph returned by OSRM alternatives.

    The heuristic is straight-line distance in metres. Edge cost is road
    segment length plus non-negative hazard penalties; blocked edges are
    omitted, keeping the heuristic admissible.
    """
    graph = {}
    coordinates = {}

    def key(point):
        return (round(float(point[0]), 5), round(float(point[1]), 5))

    for route in route_candidates:
        coords = [[lat, lon] for lon, lat in route["geometry"]["coordinates"]]
        for point in coords:
            coordinates[key(point)] = point
        for a, b in zip(coords, coords[1:]):
            ka, kb = key(a), key(b)
            if ka == kb:
                continue
            affected = _segment_reports(a, b, reports)
            if any(item.get("type") == "Road blockage" for item in affected):
                continue
            length = _haversine_m(a, b)
            penalty = 0
            for item in affected:
                kind = item.get("type")
                penalty += {"Flood / waterlogging": 1800, "Accident": 1200,
                            "Heavy traffic": 650, "Road construction": 450}.get(kind, 500)
            weight = length + penalty
            graph.setdefault(ka, []).append((kb, weight, length, affected))
            graph.setdefault(kb, []).append((ka, weight, length, affected))

    if not route_candidates:
        return None
    start = key([route_candidates[0]["geometry"]["coordinates"][0][1],
                 route_candidates[0]["geometry"]["coordinates"][0][0]])
    end = key([route_candidates[0]["geometry"]["coordinates"][-1][1],
               route_candidates[0]["geometry"]["coordinates"][-1][0]])
    if start not in graph or end not in graph:
        return None

    frontier = [(0, 0, start)]
    costs = {start: 0}
    previous = {start: None}
    while frontier:
        _, cost, node = heapq.heappop(frontier)
        if cost != costs.get(node):
            continue
        if node == end:
            break
        for nxt, weight, _length, _affected in graph.get(node, []):
            new_cost = cost + weight
            if new_cost < costs.get(nxt, float("inf")):
                costs[nxt] = new_cost
                previous[nxt] = node
                heuristic = _haversine_m(coordinates[nxt], coordinates[end])
                heapq.heappush(frontier, (new_cost + heuristic, new_cost, nxt))
    if end not in previous:
        return None

    path_keys, cursor = [], end
    while cursor is not None:
        path_keys.append(cursor)
        cursor = previous[cursor]
    path_keys.reverse()
    path = [coordinates[item] for item in path_keys]
    total_distance = sum(_haversine_m(a, b) for a, b in zip(path, path[1:]))
    route_hazards = []
    for a, b in zip(path, path[1:]):
        for report in _segment_reports(a, b, reports):
            if report not in route_hazards:
                route_hazards.append(report)
    return {"path": path, "distance_m": total_distance, "hazards": route_hazards,
            "weighted_cost": costs[end]}



@app.route("/api/travel/geocode", methods=["GET"])
def traveller_geocode():
    query = str(request.args.get("q", "")).strip()
    if not query:
        return jsonify({"error": "Enter a location to search."}), 400
    try:
        return jsonify(_geocode_place(query))
    except ValueError as error:
        return jsonify({"error": str(error)}), 404
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return jsonify({"error": "Place search is temporarily unavailable."}), 503


@app.route("/api/travel/reverse", methods=["GET"])
def traveller_reverse_geocode():
    try:
        lat, lon = float(request.args.get("lat")), float(request.args.get("lon"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid coordinates."}), 400
    params = urllib.parse.urlencode({"format": "jsonv2", "lat": lat, "lon": lon})
    req = urllib.request.Request(
        f"https://nominatim.openstreetmap.org/reverse?{params}",
        headers={"User-Agent": "PathRescueFinder/1.0 (student project)"}
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as response:
            item = json.loads(response.read().decode("utf-8"))
        return jsonify({"display_name": item.get("display_name", f"{lat:.5f}, {lon:.5f}")})
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return jsonify({"display_name": f"{lat:.5f}, {lon:.5f}"})


@app.route("/api/travel/route", methods=["POST"])
def traveller_route():
    data = request.get_json(silent=True) or {}
    origin_text = str(data.get("origin", "")).strip()
    destination_text = str(data.get("destination", "")).strip()
    if not origin_text or not destination_text:
        return jsonify({"error": "Enter both your starting point and destination."}), 400
    try:
        origin = _geocode_place(origin_text)
        destination = _geocode_place(destination_text)
        coords = f'{origin["point"][1]},{origin["point"][0]};{destination["point"][1]},{destination["point"][0]}'
        params = urllib.parse.urlencode({"overview": "full", "geometries": "geojson",
                                         "alternatives": "true", "steps": "false"})
        req = urllib.request.Request(
            f"https://router.project-osrm.org/route/v1/driving/{coords}?{params}",
            headers={"User-Agent": "PathRescueFinder/1.0"},
        )
        with urllib.request.urlopen(req, timeout=18) as response:
            road_data = json.loads(response.read().decode("utf-8"))
        if road_data.get("code") != "Ok" or not road_data.get("routes"):
            return jsonify({"error": "No driving route was found between these places."}), 422

        reports = _load_road_reports()
        candidates = road_data["routes"]
        best = _astar_over_route_candidates(candidates, reports)
        if best is None:
            return jsonify({"error": "All available demo route options appear blocked by submitted reports. Please check another travel time or verify the reports."}), 422

        # Other OSRM alternatives are shown as options; they are checked against
        # the same submitted incident reports before being offered.
        alternatives = []
        blocked_route_count = 0
        for candidate in candidates:
            coords_latlon = [[lat, lon] for lon, lat in candidate["geometry"]["coordinates"]]
            hazards = []
            blocked = False
            for a, b in zip(coords_latlon, coords_latlon[1:]):
                for report in _segment_reports(a, b, reports):
                    if report not in hazards:
                        hazards.append(report)
                    if report.get("type") == "Road blockage":
                        blocked = True
            if blocked:
                blocked_route_count += 1
            else:
                alternatives.append({
                    "distance_km": round(candidate["distance"] / 1000, 1),
                    "duration_min": max(1, round(candidate["duration"] / 60)),
                    "hazard_count": len(hazards),
                    "geometry": coords_latlon,
                })
        alternatives.sort(key=lambda item: (item["hazard_count"], item["duration_min"]))
        selected_distance = best["distance_m"] / 1000
        # OSRM supplies the route geometry; use a conservative estimate when
        # A* combines edges from more than one alternative.
        estimated_minutes = max(1, round(selected_distance / 35 * 60))
        hazard_count = len(best["hazards"])
        risk = min(95, 5 + hazard_count * 18)
        if hazard_count:
            alert_text = f"{hazard_count} reported road issue(s) are close to the recommended route. Review the map before travelling."
        else:
            alert_text = "No submitted road reports were found close to the recommended route. This is not a guarantee that every road is clear."
        return jsonify({
            "origin": origin, "destination": destination,
            "route": {"geometry": best["path"], "distance_km": round(selected_distance, 1),
                      "duration_min": estimated_minutes, "risk_score": risk,
                      "hazards": best["hazards"], "blocked_options": blocked_route_count,
                      "alert": alert_text},
            "alternatives": alternatives[:3],
            "reports_checked": len(reports),
            "source_note": "Road geometry and place search: OpenStreetMap / OSRM public demo services. Submitted reports are community/demo reports, not an official live road-closure feed.",
        })
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as error:
        return jsonify({"error": "Map services could not be reached. Check your internet connection and try again."}), 503


@app.route("/api/travel/incidents", methods=["GET", "POST"])
def traveller_incidents():
    reports = _load_road_reports()
    if request.method == "GET":
        return jsonify({"incidents": reports})
    data = request.get_json(silent=True) or {}
    try:
        lat, lon = float(data.get("lat")), float(data.get("lon"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Choose a valid location on the map before submitting."}), 400
    kind = str(data.get("type", "")).strip()
    allowed = {"Road blockage", "Flood / waterlogging", "Accident", "Heavy traffic", "Road construction"}
    if kind not in allowed:
        return jsonify({"error": "Choose a supported road issue type."}), 400
    description = str(data.get("description", "")).strip()[:240]
    report = {
        "id": f"RPT-{int(time.time())}",
        "type": kind, "description": description or "No additional details provided.",
        "point": [lat, lon], "created_at": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime()),
        "status": "Community reported",
    }
    reports.insert(0, report)
    _save_road_reports(reports[:300])
    return jsonify({"message": "Thanks. Your road report has been added to the local project report list.",
                    "incident": report}), 201


@app.route("/api/travel/cabs", methods=["GET"])
def traveller_cabs():
    try:
        lat, lon = float(request.args.get("lat")), float(request.args.get("lon"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Valid origin coordinates are required."}), 400
    # Clearly labelled prototype data. These are not connected to a cab operator.
    demo = [
        {"id": "CAB-DEMO-01", "name": "City Mini", "type": "Hatchback", "eta_min": 6, "fare": "₹120–₹180", "offset": (0.008, 0.006),
         "driver": "Ravi Kumar (demo)", "phone": "+91 90000 00101", "plate": "AP 00 XX 0101"},
        {"id": "CAB-DEMO-02", "name": "Comfort Sedan", "type": "Sedan", "eta_min": 9, "fare": "₹160–₹240", "offset": (-0.010, 0.004),
         "driver": "Suresh Reddy (demo)", "phone": "+91 90000 00102", "plate": "AP 00 XX 0102"},
        {"id": "CAB-DEMO-03", "name": "Family Ride", "type": "SUV", "eta_min": 12, "fare": "₹220–₹320", "offset": (0.004, -0.012),
         "driver": "Anil Naik (demo)", "phone": "+91 90000 00103", "plate": "AP 00 XX 0103"},
    ]
    cabs = []
    for item in demo:
        dy, dx = item.pop("offset")
        cabs.append({**item, "point": [lat + dy, lon + dx], "availability": "Demo available"})
    return jsonify({"cabs": cabs, "is_demo": True,
                    "message": "Illustrative cab listings only. No live driver tracking, booking, or cab-provider connection."})


@app.route("/api/travel/weather", methods=["GET"])
def traveller_weather():
    """Fetch current and hourly weather from Open-Meteo (no API key required)."""
    try:
        lat = float(request.args.get("lat", ""))
        lon = float(request.args.get("lon", ""))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Provide valid latitude and longitude coordinates."}), 400
    params = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon,
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
        "hourly": "temperature_2m,precipitation_probability,weather_code,wind_speed_10m",
        "forecast_days": 1, "timezone": "auto"
    })
    req = urllib.request.Request(
        f"https://api.open-meteo.com/v1/forecast?{params}",
        headers={"User-Agent": "PathRescueFinder/1.0 (student project)"}
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            payload = json.loads(response.read().decode("utf-8"))
        return jsonify({"weather": payload, "source": "Open-Meteo", "fetched_at": time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())})
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return jsonify({"error": "Weather service is temporarily unavailable. Please try again."}), 503



# ---------------------------------------------------------------------------
# Women's night / day travel safety prediction (rule-based, transparent).
# Combines: time of day, community road reports near the route, weather at the
# chosen travel hour, route length and whether the traveller is alone.
# It is an advisory estimate only, not a crime-data prediction or guarantee.
# ---------------------------------------------------------------------------
def _time_band_points(hour):
    if 6 <= hour < 18:
        return 0, "Daytime (6 AM – 6 PM): more people and traffic on roads"
    if 18 <= hour < 20:
        return 15, "Evening / dusk (6 – 8 PM): light fading, fewer people around"
    if 20 <= hour < 23:
        return 30, "Late evening (8 – 11 PM): reduced crowds on many roads"
    if hour >= 23 or hour < 5:
        return 45, "Late night (11 PM – 5 AM): lowest footfall and help availability"
    return 15, "Early morning (5 – 6 AM): still dark in many places"


def _weather_at(lat, lon, when):
    """Return (precip_probability, weather_code) at the hour of `when`, or None."""
    params = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "hourly": "precipitation_probability,weather_code",
        "forecast_days": 7, "timezone": "auto"})
    req = urllib.request.Request(f"https://api.open-meteo.com/v1/forecast?{params}",
                                 headers={"User-Agent": "PathRescueFinder/1.0 (student project)"})
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            hourly = json.loads(response.read().decode("utf-8")).get("hourly", {})
        stamp = when.strftime("%Y-%m-%dT%H:00")
        idx = hourly["time"].index(stamp)
        return hourly["precipitation_probability"][idx] or 0, hourly["weather_code"][idx]
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, KeyError, ValueError, IndexError):
        return None


@app.route("/api/travel/safety", methods=["POST"])
def traveller_safety():
    from datetime import datetime
    data = request.get_json(silent=True) or {}
    origin_text = str(data.get("origin", "")).strip()
    destination_text = str(data.get("destination", "")).strip()
    if not origin_text or not destination_text:
        return jsonify({"error": "Enter both your starting point and destination."}), 400
    try:
        when = datetime.strptime(str(data.get("travel_time", "")), "%Y-%m-%dT%H:%M")
    except ValueError:
        return jsonify({"error": "Choose a valid travel date and time."}), 400
    alone = bool(data.get("alone", True))
    cab_details = str(data.get("cab_details", "")).strip()[:160]

    try:
        origin = _geocode_place(origin_text)
        destination = _geocode_place(destination_text)
        coords = f'{origin["point"][1]},{origin["point"][0]};{destination["point"][1]},{destination["point"][0]}'
        params = urllib.parse.urlencode({"overview": "full", "geometries": "geojson",
                                         "alternatives": "true", "steps": "false"})
        req = urllib.request.Request(f"https://router.project-osrm.org/route/v1/driving/{coords}?{params}",
                                     headers={"User-Agent": "PathRescueFinder/1.0"})
        with urllib.request.urlopen(req, timeout=18) as response:
            road_data = json.loads(response.read().decode("utf-8"))
        if road_data.get("code") != "Ok" or not road_data.get("routes"):
            return jsonify({"error": "No driving route was found between these places."}), 422
    except ValueError as error:
        return jsonify({"error": str(error)}), 404
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return jsonify({"error": "Map services could not be reached. Check your internet connection and try again."}), 503

    reports = _load_road_reports()
    best = _astar_over_route_candidates(road_data["routes"], reports)
    if best is None:
        return jsonify({"error": "All available route options appear blocked by submitted reports."}), 422
    distance_km = best["distance_m"] / 1000
    hazards = best["hazards"]

    factors = []
    score = 0
    pts, text = _time_band_points(when.hour)
    score += pts
    factors.append({"label": "Time of travel", "points": pts, "detail": text})

    hz_pts = min(24, len(hazards) * 8)
    score += hz_pts
    factors.append({"label": "Reported road issues", "points": hz_pts,
                    "detail": f"{len(hazards)} community report(s) near the route" if hazards else "No community reports near the route"})

    weather = _weather_at(origin["point"][0], origin["point"][1], when)
    if weather is None:
        factors.append({"label": "Weather", "points": 0, "detail": "Forecast unavailable for this time (not counted)"})
    else:
        rain, code = weather
        w_pts, w_text = 0, "No major weather concern"
        if code in (95, 96, 99):
            w_pts, w_text = 12, "Thunderstorm forecast: poor visibility and stranded-vehicle risk"
        elif code in (45, 48):
            w_pts, w_text = 10, "Fog forecast: poor visibility"
        elif rain >= 60:
            w_pts, w_text = 8, f"Heavy rain likely ({rain}% chance): waterlogging and fewer people outdoors"
        score += w_pts
        factors.append({"label": "Weather", "points": w_pts, "detail": w_text})

    night = _time_band_points(when.hour)[0] >= 30
    len_pts = 8 if (night and distance_km > 40) else 0
    score += len_pts
    factors.append({"label": "Route length", "points": len_pts,
                    "detail": f"{distance_km:.0f} km: long late-night stretch, may pass isolated roads" if len_pts else f"{distance_km:.0f} km route"})

    alone_pts = 10 if alone else -10
    score += alone_pts
    factors.append({"label": "Travelling alone?", "points": alone_pts,
                    "detail": "Travelling alone adds risk" if alone else "Travelling with a companion lowers risk"})

    score = max(0, min(100, score))
    if score < 30:
        level, verdict = "safe", "Looks relatively safe"
    elif score < 60:
        level, verdict = "caution", "Travel with caution"
    else:
        level, verdict = "danger", "Not recommended alone: high-risk conditions"

    tips = ["Share live location with a trusted person before you start."]
    if level != "safe":
        tips += ["Prefer a pre-booked cab: note the driver's name, number and plate, and send them to a contact.",
                 "Stick to main, well-lit roads; avoid shortcuts through isolated areas.",
                 "Keep your phone charged and Emergency SOS / 112 ready."]
    if level == "danger":
        tips.append("If possible, shift travel to daytime or travel with a companion.")
    tips.append("India helplines: 112 (emergency), 181 (women helpline), 1091 (women in distress).")

    maps_link = f'https://maps.google.com/?q={origin["point"][0]},{origin["point"][1]}'
    message = (f"SAFETY ALERT: I am travelling from {origin['name']} to {destination['name']} on "
               f"{when.strftime('%d %b %Y, %I:%M %p')}. Path Rescue safety check: {verdict} ({score}/100). "
               + (f"Cab/driver: {cab_details}. " if cab_details else "")
               + f"My start location: {maps_link} . Please keep in touch and call me.")
    return jsonify({
        "origin": origin, "destination": destination,
        "route": {"geometry": best["path"], "distance_km": round(distance_km, 1), "hazards": hazards},
        "safety": {"score": score, "level": level, "verdict": verdict, "factors": factors, "tips": tips,
                   "alert_recommended": level != "safe", "alert_message": message},
        "disclaimer": "Advisory estimate from time of day, community reports, weather and route length. It is not crime data or a guarantee of safety.",
    })


@app.route("/api/grid", methods=["GET"])
@login_required
def get_grid():
    return jsonify({"grid": DEFAULT_GRID, "cell_types": CELL_TYPES})

@app.route("/api/solve", methods=["POST"])
@login_required
def solve_route():
    data = request.json or {}
    grid = data.get("grid", DEFAULT_GRID)
    try:
        if not isinstance(grid, list) or not grid or any(not isinstance(row, list) for row in grid):
            raise ValueError
        width = len(grid[0])
        if width == 0 or any(len(row) != width for row in grid):
            raise ValueError
        if any(type(value) is not int or value not in CELL_TYPES for row in grid for value in row):
            raise ValueError
    except (TypeError, ValueError):
        return jsonify({"error": "Map must be a rectangular grid containing known road types."}), 400
    try:
        vehicle = data.get("vehicle", "ambulance")
        if vehicle not in {"ambulance", "fire_engine", "rescue"}:
            raise ValueError
        severity = max(1, min(5, int(data.get("severity", 3))))
        traffic = max(0, min(5, int(data.get("traffic", 1))))
    except (TypeError, ValueError):
        return jsonify({"error": "Choose a supported rescue vehicle and valid severity and traffic levels."}), 400
    result = find_emergency_route(grid, vehicle=vehicle, severity=severity, traffic=traffic)
    return jsonify(result), (200 if "error" not in result else 422)

if __name__ == "__main__":
    app.run(debug=True, port=5000)
