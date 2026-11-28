let map;
let routeLayer = null;
let routeStartMarker = null;
let routeEndMarker = null;
let cabMarkers = [];
let hospitalMarkers = [];
let lastOriginPoint = null;
let reportMarkers = [];
let selectedReportPoint = null;
let pickingReport = false;
let lastRoute = null;
const defaultCenter = [20.5937, 78.9629];

document.addEventListener("DOMContentLoaded", () => {
  setupTravelMap();
  document.getElementById("trip-form").addEventListener("submit", event => {
    event.preventDefault();
    findSafeRoute();
  });
  document.getElementById("refresh-route").addEventListener("click", findSafeRoute);
  document.getElementById("use-location").addEventListener("click", useCurrentLocation);
  document.getElementById("pick-report-location").addEventListener("click", () => {
    if (!map) return;
    pickingReport = true;
    document.getElementById("pick-report-location").textContent = "Click a point on the map…";
    document.getElementById("report-point").textContent = "Waiting for map selection";
    document.getElementById("travel-map").scrollIntoView({behavior:"smooth", block:"center"});
    showToast("Click the map where you noticed the road issue.");
  });
  document.getElementById("report-form").addEventListener("submit", submitRoadReport);
  document.getElementById("refresh-hospitals").addEventListener("click", () => {
    if (lastOriginPoint) loadHospitals(lastOriginPoint);
    else useLocationForHospitals();
  });
  document.getElementById("hospital-radius").addEventListener("change", () => { if (lastOriginPoint) loadHospitals(lastOriginPoint); });
  loadReports();
});

function setupTravelMap() {
  if (!window.L) {
    document.getElementById("travel-map").innerHTML = "The map needs an internet connection to load.";
    return;
  }
  map = L.map("travel-map").setView(defaultCenter, 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom:19, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  map.on("click", event => {
    if (!pickingReport) return;
    selectedReportPoint = [event.latlng.lat, event.latlng.lng];
    pickingReport = false;
    document.getElementById("pick-report-location").textContent = "Change map location";
    document.getElementById("report-point").textContent =
      `${selectedReportPoint[0].toFixed(5)}, ${selectedReportPoint[1].toFixed(5)} selected`;
    L.circleMarker(selectedReportPoint, {radius:7,color:"#fff",weight:2,fillColor:"#d28b2c",fillOpacity:1})
      .addTo(map).bindPopup("Selected road report location").openPopup();
  });
}

async function findSafeRoute() {
  const origin = document.getElementById("origin").value.trim();
  const destination = document.getElementById("destination").value.trim();
  if (!origin || !destination) {
    showToast("Please enter both your starting point and destination.");
    return;
  }
  const button = document.getElementById("find-route");
  button.disabled = true;
  button.innerHTML = "Checking road conditions…";
  try {
    const response = await fetch("/api/travel/route", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({origin, destination})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Route search failed.");
    lastRoute = data;
    lastOriginPoint = data.origin.point;
    renderRoute(data);
    await loadCabs(data.origin.point);
    await loadHospitals(data.origin.point);
    await loadReports();
    document.getElementById("route-results").classList.remove("hidden");
    document.getElementById("route-results").scrollIntoView({behavior:"smooth", block:"start"});
    setTimeout(() => map.invalidateSize(), 250);
  } catch (error) {
    showToast(error.message || "Could not check this route. Please retry.");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Check my route <span>→</span>';
  }
}

function renderRoute(data) {
  const route = data.route;
  if (routeLayer) map.removeLayer(routeLayer);
  if (routeStartMarker) map.removeLayer(routeStartMarker);
  if (routeEndMarker) map.removeLayer(routeEndMarker);
  cabMarkers.forEach(marker => map.removeLayer(marker));
  cabMarkers = [];
  hospitalMarkers.forEach(marker => map.removeLayer(marker));
  hospitalMarkers = [];
  reportMarkers.forEach(marker => map.removeLayer(marker));
  reportMarkers = [];

  routeLayer = L.polyline(route.geometry, {color:"#16856e", weight:6, opacity:.9}).addTo(map);
  routeStartMarker = L.marker(data.origin.point).addTo(map).bindPopup(`<b>Start</b><br>${escapeHtml(data.origin.name)}`);
  routeEndMarker = L.marker(data.destination.point).addTo(map).bindPopup(`<b>Destination</b><br>${escapeHtml(data.destination.name)}`);
  map.fitBounds(routeLayer.getBounds().pad(.13), {maxZoom:14});

  document.getElementById("map-title").textContent = `${data.origin.name} → ${data.destination.name}`;
  document.getElementById("map-subtitle").textContent = "A* route across available road options";
  document.getElementById("route-distance").textContent = `${route.distance_km} km`;
  document.getElementById("route-time").textContent = `Approx. ${route.duration_min} min · estimated from road distance`;
  document.getElementById("route-risk").textContent = `${route.risk_score}/100`;
  document.getElementById("risk-bar").style.width = `${route.risk_score}%`;
  document.getElementById("risk-bar").style.background = route.risk_score >= 55 ? "#c64b53" : route.risk_score >= 25 ? "#c28a2c" : "#159b7b";
  document.getElementById("route-risk").style.color = route.risk_score >= 55 ? "#c64b53" : route.risk_score >= 25 ? "#a16d20" : "#12856b";
  document.getElementById("route-reason").textContent =
    "A* compared road segments from the available route options and avoided road-blockage reports where another path was available.";

  const banner = document.getElementById("alert-banner");
  const hasBlockage = Number(route.blocked_options || 0) > 0;
  const hasIssues = route.hazards.length > 0;
  banner.className = `alert-banner ${hasBlockage ? "warning" : hasIssues ? "warning" : "safe"}`;
  document.getElementById("alert-title").textContent = hasBlockage
    ? `Road blockage reported on ${route.blocked_options} route option(s) — alternative selected`
    : hasIssues ? "Caution: road issue reports near this route" : "No community road reports found on this route";
  document.getElementById("alert-copy").textContent = hasBlockage
    ? `A* avoided the reported blockage and selected another available path. ${route.hazards.length} other issue report(s) are near the selected path. Reports may be unverified.`
    : hasIssues
      ? `${route.hazards.length} community report(s) are near the recommended path. Review the map before travelling.`
      : "No submitted reports matched the selected route. This does not guarantee that roads are clear; check official local updates too.";
  const alternatives = document.getElementById("alternatives");
  const options = data.alternatives || [];
  alternatives.innerHTML = options.length
    ? options.map((item,index) => `<div class="alternative"><span><b>Road option ${index+1}</b><small>${item.hazard_count ? `${item.hazard_count} reported issue(s)` : "No submitted issue matched"} · ${item.duration_min} min approx.</small></span><strong>${item.distance_km} km</strong></div>`).join("")
    : '<p class="muted">No separate alternative was returned by the map routing service.</p>';
  document.getElementById("source-note").textContent = data.source_note;
  document.getElementById("route-results").classList.remove("hidden");
  loadReportMarkers();
}

async function loadCabs(originPoint) {
  const list = document.getElementById("cab-list");
  list.innerHTML = '<div class="empty-state">Finding nearby demo options…</div>';
  try {
    const response = await fetch(`/api/travel/cabs?lat=${encodeURIComponent(originPoint[0])}&lon=${encodeURIComponent(originPoint[1])}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Cab list unavailable.");
    list.innerHTML = data.cabs.map(cab => `
      <div class="cab-item">
        <span class="cab-symbol">🚕</span>
        <span class="cab-info"><b>${escapeHtml(cab.name)}</b><small>${escapeHtml(cab.type)} · ${escapeHtml(cab.id)}</small></span>
        <span class="cab-meta"><b>${cab.eta_min} min*</b><small>${escapeHtml(cab.fare)}</small></span>
      </div>`).join("");
    cabMarkers.forEach(marker => map.removeLayer(marker));
    cabMarkers = data.cabs.map(cab => L.circleMarker(cab.point, {
      radius:7,color:"#fff",weight:2,fillColor:"#4385bf",fillOpacity:1
    }).addTo(map).bindPopup(`${escapeHtml(cab.name)}<br>Demo listing · not a live cab`));
    document.querySelector(".demo-disclaimer span").textContent = data.message + " *ETAs and fare ranges are illustrative.";
  } catch (error) {
    list.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

async function loadHospitals(originPoint) {
  const list = document.getElementById("hospital-list");
  const summary = document.getElementById("hospital-summary");
  const radius = Number(document.getElementById("hospital-radius").value || 10000);
  list.innerHTML = '<div class="empty-state">Searching nearby hospitals…</div>';
  summary.textContent = `Searching within ${radius / 1000} km of your starting point…`;
  try {
    const response = await fetch(`/api/hospitals?lat=${encodeURIComponent(originPoint[0])}&lon=${encodeURIComponent(originPoint[1])}&radius=${radius}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Hospital search is temporarily unavailable.");
    const hospitals = (data.hospitals || []).map(hospital => ({
      ...hospital,
      distance: distanceKm(originPoint, hospital.point)
    })).sort((a, b) => a.distance - b.distance);
    if (!hospitals.length) {
      list.innerHTML = '<div class="empty-state">No hospitals were found in this search radius. Try increasing the radius.</div>';
    } else {
      list.innerHTML = hospitals.map((hospital, index) => `
        <div class="hospital-item">
          <span class="hospital-symbol">✚</span>
          <span class="hospital-info"><b>${escapeHtml(hospital.name)}</b><small>${escapeHtml(hospital.type || "Hospital")}${hospital.address ? ` · ${escapeHtml(hospital.address)}` : ""}</small>${hospital.phone ? `<small>☎ ${escapeHtml(hospital.phone)}</small>` : ""}</span>
          <span class="hospital-distance">${hospital.distance.toFixed(1)} km</span>
          <a class="map-link" href="https://www.openstreetmap.org/?mlat=${hospital.point[0]}&mlon=${hospital.point[1]}#map=17/${hospital.point[0]}/${hospital.point[1]}" target="_blank" rel="noopener">Map ↗</a>
        </div>`).join("");
    }
    summary.textContent = `${hospitals.length} hospital location(s) found within ${radius / 1000} km · Source: ${data.source || "OpenStreetMap"}`;
    hospitalMarkers.forEach(marker => { if (map) map.removeLayer(marker); });
    hospitalMarkers = map ? hospitals.map(hospital => L.marker(hospital.point, {
      icon: L.divIcon({className:"hospital-map-icon", html:"✚", iconSize:[28,28], iconAnchor:[14,14]})
    }).addTo(map).bindPopup(`<b>${escapeHtml(hospital.name)}</b><br>${hospital.distance.toFixed(1)} km away<br><small>OpenStreetMap listing · call to confirm services</small>`)) : [];
  } catch (error) {
    list.innerHTML = `<div class="empty-state">${escapeHtml(error.message)} You can retry when the internet is available.</div>`;
    summary.textContent = "Hospital search could not be completed.";
  }
}

function distanceKm(a, b) {
  const rad = value => value * Math.PI / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function useLocationForHospitals() {
  if (!navigator.geolocation) {
    showToast("Location is unavailable. Search a journey first or enter your starting point.");
    return;
  }
  showToast("Getting your location to find nearby hospitals…");
  navigator.geolocation.getCurrentPosition(position => {
    lastOriginPoint = [position.coords.latitude, position.coords.longitude];
    loadHospitals(lastOriginPoint);
    if (map) map.setView(lastOriginPoint, 13);
    document.getElementById("services-dashboard").scrollIntoView({behavior:"smooth", block:"start"});
  }, () => showToast("Please allow location access, or search a journey first."), {enableHighAccuracy:true, timeout:10000});
}

async function submitRoadReport(event) {
  event.preventDefault();
  const feedback = document.getElementById("report-feedback");
  if (!selectedReportPoint) {
    feedback.textContent = "Please choose the road issue location on the map first.";
    feedback.style.color = "#b97818";
    return;
  }
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    const response = await fetch("/api/travel/incidents", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        lat:selectedReportPoint[0], lon:selectedReportPoint[1],
        type:document.getElementById("report-type").value,
        description:document.getElementById("report-description").value.trim()
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Report could not be submitted.");
    feedback.textContent = data.message;
    feedback.style.color = "#12856b";
    document.getElementById("report-description").value = "";
    selectedReportPoint = null;
    document.getElementById("report-point").textContent = "No location selected yet";
    await loadReports();
    if (lastRoute) {
      showToast("Road report saved. Check your route again to see whether it affects your journey.");
    }
  } catch (error) {
    feedback.textContent = error.message;
    feedback.style.color = "#b64b50";
  } finally {
    if (button) button.disabled = false;
  }
}

async function loadReports() {
  try {
    const response = await fetch("/api/travel/incidents");
    const data = await response.json();
    const reports = data.incidents || [];
    const list = document.getElementById("report-list");
    list.innerHTML = reports.length ? reports.slice(0,5).map(report => `
      <div class="report-row"><span class="report-tag">COMMUNITY</span><b>${escapeHtml(report.type)}</b>
      <small>${escapeHtml(report.description)} · ${escapeHtml(report.created_at)}</small></div>`).join("")
      : '<p class="muted">No community road reports yet. Be the first to share a useful update.</p>';
    loadReportMarkers();
  } catch {
    document.getElementById("report-list").innerHTML = '<p class="muted">Community reports are temporarily unavailable.</p>';
  }
}

function loadReportMarkers() {
  if (!map) return;
  reportMarkers.forEach(marker => map.removeLayer(marker));
  reportMarkers = [];
  fetch("/api/travel/incidents").then(response => response.json()).then(data => {
    (data.incidents || []).forEach(report => {
      const marker = L.circleMarker(report.point, {
        radius:7,color:"#fff",weight:2,fillColor:"#d84f58",fillOpacity:.95
      }).addTo(map).bindPopup(`<b>${escapeHtml(report.type)}</b><br>${escapeHtml(report.description)}<br><small>Community report · not verified</small>`);
      reportMarkers.push(marker);
    });
  }).catch(() => {});
}

async function useCurrentLocation() {
  if (!navigator.geolocation) {
    showToast("Your browser does not support location access.");
    return;
  }
  const button = document.getElementById("use-location");
  button.textContent = "…";
  navigator.geolocation.getCurrentPosition(async position => {
    try {
      const {latitude, longitude} = position.coords;
      const response = await fetch(`/api/travel/reverse?lat=${latitude}&lon=${longitude}`);
      const data = await response.json();
      document.getElementById("origin").value = data.display_name || `${latitude}, ${longitude}`;
      lastOriginPoint = [latitude, longitude];
      await loadHospitals(lastOriginPoint);
    } catch {
      document.getElementById("origin").value = `${position.coords.latitude}, ${position.coords.longitude}`;
      lastOriginPoint = [position.coords.latitude, position.coords.longitude];
      await loadHospitals(lastOriginPoint);
    } finally {
      button.textContent = "◎";
    }
  }, error => {
    button.textContent = "◎";
    showToast(error.code === 1 ? "Please allow location access in your browser." : "Could not read your location. You can type your starting place instead.");
  }, {enableHighAccuracy:true, timeout:10000});
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => toast.classList.add("hidden"), 5500);
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[char]);
}
