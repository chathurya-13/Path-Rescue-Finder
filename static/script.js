const cityCenter = [12.9716, 77.5946];
let incidentPoint = [12.9585, 77.6002];
let map, incidentMarker, routeLayer;
let routeRequest = 0, resourceRequest = 0, loadedLocationKey = "";
let vehicleStats = [], hospitalStats = [];
const fleet = [
  {id:"amb04", type:"ambulance", label:"Ambulance · Unit 04", driver:"Ananya Rao", phone:"+91 00000 00041", point:[12.9716,77.5946], icon:"🚑"},
  {id:"fire02", type:"fire_engine", label:"Fire engine · Unit 02", driver:"Rohan Das", phone:"+91 00000 00042", point:[12.9842,77.6053], icon:"🚒"},
  {id:"rescue07", type:"rescue", label:"Rescue unit · Unit 07", driver:"Meera Nair", phone:"+91 00000 00047", point:[12.9504,77.5807], icon:"🚐"}
];
const unitMarkers = new Map();
const hospitalMarkers = [];
const hazardPoints = [
  {point:[12.9688,77.6061], label:"Waterlogging reported", kind:"flood", symbol:"≈", simulated:true},
  {point:[12.9661,77.5858], label:"Traffic congestion reported", kind:"traffic", symbol:"!", simulated:true},
  {point:[12.9634,77.5980], label:"Road blockage report", kind:"block", symbol:"×", simulated:true}
];
const severityNames = ["", "Routine", "Standard", "Urgent", "High", "Critical"];
let lastAlertKey = "";

document.addEventListener("DOMContentLoaded", () => {
  setupMap();
  document.getElementById("dispatch-btn").addEventListener("click", runSearch);
  document.getElementById("location-search").addEventListener("keydown", event => { if(event.key==="Enter") runSearch(); });
  document.getElementById("refresh-btn").addEventListener("click", runSearch);
  document.getElementById("locate-btn").addEventListener("click", () => map?.setView(cityCenter, 13));
  document.getElementById("map-mode").addEventListener("change", event => {
    document.getElementById("hazard-type").classList.toggle("hidden",event.target.value!=="hazard");
    document.getElementById("hazard-label").classList.toggle("hidden",event.target.value!=="hazard");
  });
  document.getElementById("emergency-type").addEventListener("change", event => {
    document.getElementById("incident-name").textContent = event.target.value;
  });
  document.getElementById("severity").addEventListener("input", event => {
    const value = Number(event.target.value);
    document.getElementById("severity-label").textContent = `${severityNames[value]} · ${value}/5`;
  });
  document.getElementById("traffic").addEventListener("change", markResultsStale);
  document.getElementById("emergency-type").addEventListener("change", markResultsStale);
  document.getElementById("severity").addEventListener("change", markResultsStale);
  document.getElementById("vehicle").addEventListener("change", markResultsStale);
  document.getElementById("nearby-vehicles").addEventListener("click", event => {
    const button = event.target.closest("[data-assign]");
    if (!button) return;
    document.getElementById("vehicle").value = button.dataset.assign;
    calculateRoute();
  });
});

function startClock() {
  const update = () => document.getElementById("clock").textContent = new Intl.DateTimeFormat("en-GB", {
    timeZone:"Asia/Kolkata", hour:"2-digit", minute:"2-digit", second:"2-digit", hour12:false
  }).format(new Date()) + " IST";
  update(); setInterval(update, 1000);
}

function markerIcon(kind, symbol) {
  const size = kind === "hazard" ? 28 : 35;
  return L.divIcon({className:"", html:`<div class="map-marker ${kind}">${symbol}</div>`, iconSize:[size,size], iconAnchor:[size/2,size/2]});
}

function setupMap() {
  if (!window.L) {
    document.getElementById("map").innerHTML = '<div class="map-fallback">The street map could not load. Check your internet connection and refresh.</div>';
    document.getElementById("route-message").textContent = "Map tiles require an internet connection.";
    return;
  }
  map = L.map("map", {zoomControl:true}).setView(cityCenter, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom:19, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }).addTo(map);
  fleet.forEach(unit => {
    const marker = L.marker(unit.point, {icon:markerIcon("vehicle", unit.icon)}).addTo(map);
    marker.bindPopup(`${unit.label}<br>${unit.driver} · ${unit.phone}<br>Available · sample data`);
    unitMarkers.set(unit.id, marker);
  });
  incidentMarker = L.marker(incidentPoint, {icon:markerIcon("incident", "✚"), draggable:true}).addTo(map).bindPopup("Accident location · Drag to reposition");
  incidentMarker.on("dragend", handleIncidentMoved);
  hazardPoints.forEach(hazard => addHazardMarker(hazard));
  map.on("click", event => {
    const point=[event.latlng.lat,event.latlng.lng];
    if(document.getElementById("map-mode").value==="hazard"){
      const type=document.getElementById("hazard-type").value;
      const details=hazardDetails(type);
      const hazard={point,label:details.label,kind:type,symbol:details.symbol,simulated:false};
      hazardPoints.push(hazard);addHazardMarker(hazard);markResultsStale(`Hazard report added: ${hazard.label}. Search again to check routes.`);
    } else {
      document.getElementById("location-search").value="";
      incidentPoint=point;incidentMarker.setLatLng(point);handleIncidentMoved();
    }
  });
  setTimeout(() => map.invalidateSize(), 100);
}

function handleIncidentMoved() {
  incidentPoint = incidentMarker.getLatLng();
  document.getElementById("location-search").value="";
  updateIncidentPlace();
  markResultsStale("Incident location changed. Search again to refresh distances, hospitals and routes.");
}

function hazardDetails(type){
  return ({flood:{label:"Flood / waterlogging report",symbol:"≈"},block:{label:"Road blockage report",symbol:"×"},construction:{label:"Construction hazard report",symbol:"🚧"},accident:{label:"Accident / obstruction report",symbol:"⚠"}})[type];
}
function addHazardMarker(hazard){
  const marker=L.marker(hazard.point,{icon:markerIcon(`hazard ${hazard.kind}`,hazard.symbol)}).addTo(map);
  marker.bindPopup(`${hazard.label}${hazard.simulated?" · simulated report":" · dispatcher report"}`);
}

function showToast(message, notify=true){
  const toast=document.getElementById("alert-toast");toast.textContent=message;toast.classList.remove("hidden");
  clearTimeout(window.alertToastTimer);window.alertToastTimer=setTimeout(()=>toast.classList.add("hidden"),9000);
  if(notify&&"Notification" in window&&Notification.permission==="granted")new Notification("Aegis route hazard alert",{body:message});
}

function markResultsStale(message="Settings changed. Search again to refresh route estimates."){
  vehicleStats=[];hospitalStats=[];loadedLocationKey="";
  document.getElementById("response-results").classList.add("hidden");
  document.getElementById("route-title").textContent="Route awaiting search";
  document.getElementById("route-status").innerHTML="<i></i> READY";
  document.getElementById("route-message").textContent=message;
  ["eta","distance","risk"].forEach(id=>document.getElementById(id).textContent="—");
  document.getElementById("route-alert").classList.add("hidden");
  document.getElementById("nearby-vehicles").innerHTML='<div class="resource-loading">Vehicle results appear after search.</div>';
  document.getElementById("nearby-hospitals").innerHTML='<div class="resource-loading">Hospital results appear after search.</div>';
  if(routeLayer&&map){map.removeLayer(routeLayer);routeLayer=null;}
}

async function resolveAddress(query){
  const response=await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`,{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error("Location lookup unavailable. Try clicking the map instead.");
  const places=await response.json();
  if(!places.length)throw new Error("No matching place found. Try a nearby landmark or click the map.");
  const place=places[0];incidentPoint=[Number(place.lat),Number(place.lon)];incidentMarker.setLatLng(incidentPoint);map.setView(incidentPoint,15);updateIncidentPlace();
}

async function runSearch(){
  if(!map||!incidentMarker)return;
  const button=document.getElementById("dispatch-btn"),query=document.getElementById("location-search").value.trim();
  button.disabled=true;button.firstChild.textContent="Finding nearby help… ";
  try{
    if(query)await resolveAddress(query);
    document.getElementById("location-search").value="";
    await refreshNearbyResources();await calculateRoute();
    if(!document.getElementById("response-results").classList.contains("hidden"))document.getElementById("response-results").scrollIntoView({behavior:"smooth",block:"start"});
  }
  catch(error){showToast("Search could not complete. Check your internet connection and retry.",false);}
  finally{button.disabled=false;button.firstChild.textContent="Find help & route ";}
}

function updateIncidentPlace() {
  const lat = incidentPoint.lat ?? incidentPoint[0], lon = incidentPoint.lng ?? incidentPoint[1];
  document.getElementById("incident-place").textContent = `${lat.toFixed(4)}, ${lon.toFixed(4)} · selected on map`;
}

function haversine(a, b) {
  const rad = n => n * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const x = Math.sin(dLat/2)**2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon/2)**2;
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}

async function roadRoute(start, end) {
  try {
    const coords = `${start[1]},${start[0]};${end[1]},${end[0]}`;
    const traffic=Number(document.getElementById("traffic").value),severity=Number(document.getElementById("severity").value);
    const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&alternatives=true&steps=false`;
    const response = await fetch(url,{signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error("Route request failed");
    const result = await response.json();
    if (result.code !== "Ok" || !result.routes?.length) throw new Error("No road route");
    const choices=result.routes.map(route=>{
      const latlngs=route.geometry.coordinates.map(([lon,lat])=>[lat,lon]);
      const hazards=hazardsOnPath(latlngs);
      const blocked=hazards.some(h=>h.kind==="block");
      const penalty=hazards.reduce((sum,h)=>sum+(h.kind==="block"?100000:h.kind==="flood"?900:h.kind==="construction"?300:250),0);
      return {route,latlngs,hazards,blocked,score:route.duration*(1+traffic*.13)+penalty*(.8+severity*.08)};
    }).sort((a,b)=>a.score-b.score);
    const clear=choices.filter(choice=>!choice.blocked);
    const primary=choices[0],selected=(clear.length?clear:choices)[0];
    return {distance:selected.route.distance/1000,duration:selected.route.duration/60,latlngs:selected.latlngs,estimated:false,hazards:selected.hazards,avoidedHazards:selected!==primary?primary.hazards:[],alternatives:choices.length,blocked:selected.blocked,rerouted:selected!==primary};
  } catch (error) {
    const distance = haversine(start,end);
    const latlngs=[start,end],hazards=hazardsOnPath(latlngs);
    return {distance:distance*1.35,duration:distance*1.35/28*60,latlngs,estimated:true,hazards,avoidedHazards:[],alternatives:0,blocked:hazards.some(h=>h.kind==="block"),rerouted:false};
  }
}

function hazardsOnPath(latlngs){
  return hazardPoints.filter(hazard=>latlngs.some(point=>haversine(point,hazard.point)<(hazard.kind==="block"?.18:.22)));
}

async function searchHospitals(point) {
  const [lat,lon] = [point.lat ?? point[0], point.lng ?? point[1]];
  const response=await fetch(`/api/hospitals?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&radius=10000`);
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"Hospital directory unavailable");
  return (data.hospitals||[]).sort((a,b)=>haversine(point,a.point)-haversine(point,b.point));
}

async function refreshNearbyResources() {
  if (!map || !incidentMarker) return;
  const requestId = ++resourceRequest;
  incidentPoint = incidentMarker.getLatLng();
  const locationKey = `${incidentPoint.lat.toFixed(4)},${incidentPoint.lng.toFixed(4)}`;
  loadedLocationKey = locationKey;
  const target = [incidentPoint.lat, incidentPoint.lng];
  document.getElementById("nearby-vehicles").innerHTML = '<div class="resource-loading">Calculating road distance and ETA…</div>';
  document.getElementById("nearby-hospitals").innerHTML = '<div class="resource-loading">Searching OpenStreetMap for nearby hospitals…</div>';
  const vehiclesPromise = Promise.all(fleet.map(async unit => ({...unit, route:await roadRoute(unit.point,target)})));
  searchHospitals(target).then(async hospitals => {
    if (requestId !== resourceRequest) return;
    const found = await Promise.all(hospitals.slice(0,4).map(async hospital => ({...hospital, route:await roadRoute(hospital.point,target)})));
    if (requestId !== resourceRequest) return;
    hospitalStats = found;
    const trafficFactor = 1 + Number(document.getElementById("traffic").value)*.13;
    hospitalStats.forEach(hospital => hospital.eta = Math.max(1,Math.round(hospital.route.duration*trafficFactor)));
    hospitalStats.sort((a,b)=>a.eta-b.eta);
    renderHospitalResults();
    document.getElementById("hazard-count").textContent = String(hospitalStats.length).padStart(2,"0");
  }).catch((error) => {
    if (requestId !== resourceRequest) return;
    hospitalStats = [];
    renderHospitalResults(error.message||"Hospital search failed. Check that Flask is running and the computer is online, then search again.");
    document.getElementById("hazard-count").textContent = "00";
  });
  vehicleStats = await vehiclesPromise;
  if (requestId !== resourceRequest) return;
  const trafficFactor = 1 + Number(document.getElementById("traffic").value)*.13;
  vehicleStats.forEach(unit => unit.eta = Math.max(1,Math.round(unit.route.duration*trafficFactor)));
  vehicleStats.sort((a,b)=>a.eta-b.eta);
  renderVehicleResults();
  document.getElementById("available-count").textContent = String(fleet.length).padStart(2,"0");
}

function renderVehicleResults() {
  const container = document.getElementById("nearby-vehicles");
  const selected = document.getElementById("vehicle").value;
  const assignedId = selected === "auto" ? vehicleStats[0]?.id : selected;
  container.innerHTML = vehicleStats.map((unit,index) => `
    <div class="resource-item">
      <div class="resource-item-head"><span class="resource-symbol">${unit.icon}</span><div class="resource-title"><b>${escapeHtml(unit.label)}</b><small>${escapeHtml(unit.driver)} · AVAILABLE</small></div><span class="resource-status">${index===0?"CLOSEST":"READY"}</span></div>
      <div class="resource-details"><div><small>ROAD DISTANCE</small><b>${unit.route.distance.toFixed(1)} km${unit.route.estimated?"*":""}</b></div><div><small>EST. ARRIVAL</small><b>${unit.eta} min${unit.route.estimated?"*":""}</b></div><div class="resource-phone"><small>DRIVER CONTACT · SAMPLE</small><b>${escapeHtml(unit.phone)}</b></div></div>
      <button class="resource-action ${unit.id===assignedId?"selected":""}" data-assign="${unit.id}">${unit.id===assignedId?"Assigned for response":"Assign this unit"}</button>
    </div>`).join("") + '<div class="resource-note">Driver names and contact numbers are sample placeholders. Distance/ETA marked * is an estimate because road routing is unavailable.</div>';
}

function renderHospitalResults(errorMessage="") {
  const container = document.getElementById("nearby-hospitals");
  hospitalMarkers.splice(0).forEach(marker=>map.removeLayer(marker));
  if (!hospitalStats.length) {
    container.innerHTML = `<div class="resource-error">${escapeHtml(errorMessage||"No hospitals were found within 10 km. Try a nearby location or refresh the search.")}</div>`;
    return;
  }
  container.innerHTML = hospitalStats.map((hospital,index) => `
    <div class="resource-item"><div class="resource-item-head"><span class="resource-symbol">🏥</span><div class="resource-title"><b>${escapeHtml(hospital.name)}</b><small>${escapeHtml(hospital.address||"Nearby hospital · OpenStreetMap")}</small></div><span class="resource-status">${index===0?"NEAREST":"OPEN"}</span></div>
    <div class="resource-details"><div><small>ROAD DISTANCE</small><b>${hospital.route.distance.toFixed(1)} km${hospital.route.estimated?"*":""}</b></div><div><small>EST. DRIVE</small><b>${hospital.eta} min${hospital.route.estimated?"*":""}</b></div></div>
    <button class="resource-action" data-hospital="${index}">Show on map</button></div>`).join("") + '<div class="resource-note">Hospital locations are retrieved from OpenStreetMap. Call ahead to confirm services and availability. * marks a straight-line estimate.</div>';
  hospitalStats.forEach(hospital=>hospitalMarkers.push(L.marker(hospital.point,{icon:markerIcon("hospital","H")}).addTo(map).bindPopup(`${escapeHtml(hospital.name)}<br>${hospital.route.distance.toFixed(1)} km · about ${hospital.eta} min`)));
  container.querySelectorAll("[data-hospital]").forEach(button=>button.addEventListener("click",()=>{
    const hospital=hospitalStats[Number(button.dataset.hospital)];
    map.fitBounds(L.latLngBounds([hospital.point,incidentPoint]).pad(.25));
  }));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[char]);
}

async function calculateRoute() {
  if (!map || !incidentMarker) return;
  const requestId = ++routeRequest;
  const button = document.getElementById("dispatch-btn");
  button.disabled = true;
  button.firstChild.textContent = "Finding nearest response unit… ";
  try {
    incidentPoint = incidentMarker.getLatLng();
    const locationKey = `${incidentPoint.lat.toFixed(4)},${incidentPoint.lng.toFixed(4)}`;
    if (locationKey !== loadedLocationKey || !vehicleStats.length) await refreshNearbyResources();
    if (requestId !== routeRequest) return;
    const selectValue = document.getElementById("vehicle").value;
    const selected = selectValue === "auto" ? vehicleStats[0] : vehicleStats.find(unit=>unit.id===selectValue);
    const unit = selected || vehicleStats[0];
    if (!unit) throw new Error("No response vehicles available");
    const traffic = Number(document.getElementById("traffic").value);
    const severity = Number(document.getElementById("severity").value);
    const type = document.getElementById("emergency-type").value;
    const route = unit.route;
    const nearbyHazards=route.hazards||hazardsOnPath(route.latlngs);
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer=L.polyline(route.latlngs,{color:"#ff4f61",weight:6,opacity:.95,className:"route-line",dashArray:route.estimated?"9 8":null}).addTo(map);
    if (route.latlngs.length>1) map.fitBounds(routeLayer.getBounds().pad(.18),{maxZoom:15});
    const eta=Math.max(1,Math.round(route.duration*(1+traffic*.13)));
    const risk=Math.min(99,Math.round(8+nearbyHazards.reduce((sum,h)=>sum+(h.kind==="flood"?32:18),0)+traffic*7+(6-severity)*2));
    showRoute({unit,eta,distance:route.distance.toFixed(1),risk,hazards:nearbyHazards,avoidedHazards:route.avoidedHazards||[],blocked:route.blocked,rerouted:route.rerouted,type,approximate:route.estimated});
    renderVehicleResults();
  } catch (error) {
    if(requestId===routeRequest){document.getElementById("route-message").textContent="Could not calculate a route. Check the location and search again.";showToast(error.message||"Route search failed.",false);}
  } finally {
    if(requestId===routeRequest){button.disabled=false;button.firstChild.textContent="Search vehicles, hospitals & routes ";}
  }
}

function showRoute(data) {
  document.getElementById("response-results").classList.remove("hidden");
  document.getElementById("route-title").textContent=`${data.unit.label} → ${data.type}`;
  document.getElementById("route-status").innerHTML='<i></i> ROUTE READY';
  document.getElementById("route-message").textContent=data.approximate
    ? "Road routing unavailable; showing approximate straight-line distance and ETA."
    : `${data.unit.driver} assigned · ${data.rerouted?"safer alternative selected to avoid reported hazards":"route calculated"}${data.hazards.length?" with hazard exposure":" · no reported hazard on chosen route"}.`;
  document.getElementById("eta").textContent=data.eta;
  document.getElementById("distance").textContent=data.distance;
  document.getElementById("risk").textContent=data.risk;
  const alert=document.getElementById("route-alert");
  const alertHazards=[...new Map([...(data.hazards||[]),...(data.avoidedHazards||[])].map(h=>[h.label,h])).values()];
  if(alertHazards.length||data.blocked){
    alert.classList.remove("hidden");
    const message=data.blocked?`WARNING: All available road options cross a reported blockage (${alertHazards.map(h=>h.label).join(", ")}). Do not dispatch without checking with local authorities.`:data.rerouted?`ROUTE CHANGE: ${alertHazards.map(h=>h.label).join(", ")} reported on the fastest path. A safer alternative is selected; ${data.unit.driver} should avoid that route.`:`WARNING: ${alertHazards.map(h=>h.label).join(", ")} may affect the selected route. Please consider an alternative.`;
    document.getElementById("alert-text").textContent=message;
    const key=`${data.unit.id}:${incidentPoint.lat?.toFixed?.(4)||incidentPoint[0]}:${incidentPoint.lng?.toFixed?.(4)||incidentPoint[1]}:${alertHazards.map(h=>h.label).sort().join("|")}:${data.rerouted}:${data.blocked}`;
    if(key!==lastAlertKey){lastAlertKey=key;showToast(`Driver route alert · ${data.unit.driver}: ${message}`);}
  }else{alert.classList.add("hidden");lastAlertKey="";}
}
