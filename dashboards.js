const $ = (id) => document.getElementById(id);
let activeMap = null;
let routeLine = null;
let dashboardChart = null;

function toast(message) {
  const el = $('toast'); if (!el) return;
  el.textContent = message; el.classList.remove('hidden');
  clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}
function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
async function jsonFetch(url, options={}) {
  const response = await fetch(url, options); const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
  return data;
}
async function geocode(query) {
  return jsonFetch(`/api/travel/geocode?q=${encodeURIComponent(query)}`);
}
function distanceKm(a,b) {
  const rad = n => n*Math.PI/180, dLat=rad(b[0]-a[0]), dLon=rad(b[1]-a[1]);
  const x=Math.sin(dLat/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dLon/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));
}
function makeMap(elementId, center=[20.5937,78.9629], zoom=5) {
  if (!window.L || !$(elementId)) return null;
  const map=L.map(elementId).setView(center,zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
  return map;
}
function currentLocation() {
  return new Promise((resolve,reject)=>{
    if (!navigator.geolocation) return reject(new Error('Location access is not supported by this browser.'));
    navigator.geolocation.getCurrentPosition(pos=>resolve([pos.coords.latitude,pos.coords.longitude]),()=>reject(new Error('Could not access your location. Allow location permission or enter a place manually.')),{enableHighAccuracy:true,timeout:12000});
  });
}
function iconForWeather(code,isDay=1) {
  if (code===0) return isDay ? '☀️' : '🌙';
  if ([1,2].includes(code)) return '🌤️'; if (code===3) return '☁️';
  if ([45,48].includes(code)) return '🌫️'; if ([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)) return '🌧️';
  if ([71,73,75,77,85,86].includes(code)) return '❄️'; if ([95,96,99].includes(code)) return '⛈️'; return '🌡️';
}
function describeWeather(code) {
  if(code===0)return 'Clear sky'; if([1,2].includes(code))return 'Partly cloudy'; if(code===3)return 'Overcast';
  if([45,48].includes(code))return 'Fog'; if([51,53,55,56,57].includes(code))return 'Drizzle';
  if([61,63,65,66,67,80,81,82].includes(code))return 'Rain'; if([71,73,75,77,85,86].includes(code))return 'Snow';
  if([95,96,99].includes(code))return 'Thunderstorm'; return 'Variable conditions';
}
function setupJourney() {
  activeMap=makeMap('travel-map');
  $('trip-form').addEventListener('submit', async e=>{
    e.preventDefault(); const button=$('find-route');
    button.disabled=true; button.textContent='Checking road conditions…';
    try {
      const data=await jsonFetch('/api/travel/route',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin:$('origin').value.trim(),destination:$('destination').value.trim()})});
      showJourneyResult(data);
    } catch(err){toast(err.message);} finally {button.disabled=false;button.innerHTML='Check my route <span>→</span>';}
  });
  $('refresh-route').addEventListener('click',()=>$('trip-form').requestSubmit());
  $('use-location').addEventListener('click',async()=>{try{const p=await currentLocation();const rev=await jsonFetch(`/api/travel/reverse?lat=${p[0]}&lon=${p[1]}`);$('origin').value=rev.display_name;toast('Your current location was added as the starting point.');}catch(e){toast(e.message);}});
}
function showJourneyResult(data) {
  const r=data.route;
  $('route-results').classList.remove('hidden');
  $('route-distance').textContent=`${r.distance_km} km`;
  $('route-time').textContent=`Approx. ${r.duration_min} minutes · estimated`;
  $('route-risk').textContent=`${r.risk_score}/100`;
  $('risk-bar').style.width=`${r.risk_score}%`;
  $('risk-bar').style.background=r.risk_score>=55?'#d9535f':r.risk_score>=25?'#d48a28':'#159b85';
  $('blocked-count').textContent=String(r.blocked_options||0);
  $('map-title').textContent=`${data.origin.name} → ${data.destination.name}`;
  $('map-subtitle').textContent='A* recommended route from available road options';
  const warning=(r.blocked_options||0)>0 || (r.hazards||[]).length>0;
  $('alert-banner').className=`alert-box ${warning?'warning':'safe'}`;
  $('alert-banner').querySelector('.alert-mark').textContent=warning?'!':'✓';
  $('alert-title').textContent=(r.blocked_options||0)>0?`Reported blockage avoided on ${r.blocked_options} route option(s)`:warning?'Caution: reported road issues near this route':'No community reports matched this route';
  $('alert-copy').textContent=r.alert || 'Review road conditions before travelling. Community reports may be unverified.';
  const alts=data.alternatives||[];
  $('alternatives').innerHTML=alts.length?alts.map((a,i)=>`<div class="alternative-card"><span><b>Alternative ${i+1}</b><small>${a.hazard_count?`${a.hazard_count} reported issue(s)`:'No submitted issue matched'} · approx. ${a.duration_min} min</small></span><strong>${a.distance_km} km</strong></div>`).join(''):'<p class="muted">No separate alternative route was returned by the routing service.</p>';
  $('source-note').textContent=data.source_note||'';
  if(activeMap){if(routeLine)activeMap.removeLayer(routeLine);routeLine=L.polyline(r.geometry,{color:'#148e80',weight:6,opacity:.9}).addTo(activeMap);L.marker(data.origin.point).addTo(activeMap).bindPopup('Starting point');L.marker(data.destination.point).addTo(activeMap).bindPopup('Destination');activeMap.fitBounds(routeLine.getBounds().pad(.15));setTimeout(()=>activeMap.invalidateSize(),200);}
  $('route-results').scrollIntoView({behavior:'smooth',block:'start'});
}
async function setupHospitals() {
  activeMap=makeMap('hospital-map');
  async function search(place) {
    $('hospital-summary').textContent='Finding nearby hospitals…';$('hospital-list').innerHTML='<div class="empty-state">Searching OpenStreetMap…</div>';
    try {
      const point=place.point?place:await geocode(place);
      const radius=Number($('hospital-radius').value);
      const data=await jsonFetch(`/api/hospitals?lat=${point.point[0]}&lon=${point.point[1]}&radius=${radius}`);
      const hospitals=(data.hospitals||[]).map(h=>({...h,distance:distanceKm(point.point,h.point)})).sort((a,b)=>a.distance-b.distance);
      $('hospital-count').textContent=`${hospitals.length} found`;
      $('hospital-summary').textContent=`Showing hospitals within ${radius/1000} km of ${point.name||place}. Source: ${data.source||'OpenStreetMap'}.`;
      $('hospital-list').innerHTML=hospitals.length?hospitals.map(h=>`<div class="directory-item"><span class="directory-icon">✚</span><span><b>${escapeText(h.name)}</b><small>${escapeText(h.address||h.type||'Hospital location')} ${h.phone?'· '+escapeText(h.phone):''}</small></span><span class="distance">${h.distance.toFixed(1)} km</span><a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${h.point[0]}&mlon=${h.point[1]}#map=17/${h.point[0]}/${h.point[1]}">Open map ↗</a></div>`).join(''):'<div class="empty-state">No hospitals found in this radius. Try a larger search radius or nearby town.</div>';
      if(activeMap){activeMap.setView(point.point,12);L.marker(point.point).addTo(activeMap).bindPopup('Search location');hospitals.forEach(h=>L.marker(h.point).addTo(activeMap).bindPopup(escapeText(h.name)));setTimeout(()=>activeMap.invalidateSize(),150);}
    } catch(e){$('hospital-list').innerHTML=`<div class="empty-state">${escapeText(e.message)}</div>`;$('hospital-summary').textContent='Search could not be completed.';}
  }
  $('hospital-search-form').addEventListener('submit',e=>{e.preventDefault();search($('hospital-location').value.trim());});
  $('hospital-radius').addEventListener('change',()=>{if($('hospital-location').value.trim())search($('hospital-location').value.trim());});
  $('hospital-use-location').addEventListener('click',async()=>{try{const point=await currentLocation();$('hospital-location').value=`${point[0]}, ${point[1]}`;search({point,name:'Your current location'});}catch(e){toast(e.message);}});
}
async function setupCabs() {
  activeMap=makeMap('cab-map');
  async function search(place) {
    $('cab-list').innerHTML='<div class="empty-state">Looking up nearby sample cab options…</div>';
    try {
      const loc=place.point?place:await geocode(place);
      const data=await jsonFetch(`/api/travel/cabs?lat=${loc.point[0]}&lon=${loc.point[1]}`);
      $('cab-count').textContent=`${data.cabs.length} sample options`;
      $('cab-list').innerHTML=data.cabs.map(c=>`<div class="cab-card"><span class="cab-emoji">🚕</span><span class="cab-detail"><b>${escapeText(c.name)}</b><small>${escapeText(c.type)} · ${escapeText(c.availability)} · ${c.eta_min} min*</small><small>Driver: ${escapeText(c.driver||'N/A')} · ${escapeText(c.plate||'')}</small><small>📞 <a href="tel:${escapeText((c.phone||'').replace(/\s/g,''))}">${escapeText(c.phone||'N/A')}</a> <em>(demo number)</em></small></span><span class="cab-price"><b>${escapeText(c.fare)}</b><small>illustrative fare</small></span></div>`).join('');
      if(activeMap){activeMap.setView(loc.point,13);L.marker(loc.point).addTo(activeMap).bindPopup('Pickup area');data.cabs.forEach(c=>L.circleMarker(c.point,{radius:7,color:'#fff',weight:2,fillColor:'#2878c7',fillOpacity:1}).addTo(activeMap).bindPopup(escapeText(c.name)+' · demo cab'));setTimeout(()=>activeMap.invalidateSize(),150);}
    }catch(e){$('cab-list').innerHTML=`<div class="empty-state">${escapeText(e.message)}</div>`;}
  }
  $('cab-search-form').addEventListener('submit',e=>{e.preventDefault();search($('cab-location').value.trim());});
  $('cab-use-location').addEventListener('click',async()=>{try{const point=await currentLocation();$('cab-location').value=`${point[0]}, ${point[1]}`;search({point,name:'Your current location'});}catch(e){toast(e.message);}});
}
async function setupRoads() {
  async function loadReports(){try{const data=await jsonFetch('/api/travel/incidents');const reports=data.incidents||[];$('report-list').innerHTML=reports.length?reports.map(r=>`<div class="directory-item"><span class="directory-icon">⚑</span><span><b>${escapeText(r.type)}</b><small>${escapeText(r.description)}<br>${escapeText(r.created_at||'')} · ${escapeText(r.status||'Community reported')}</small></span><span class="report-type">REPORT</span></div>`).join(''):'<div class="empty-state">No community reports have been submitted yet.</div>';}catch(e){$('report-list').innerHTML=`<div class="empty-state">${escapeText(e.message)}</div>`;}}
  $('report-form').addEventListener('submit',async e=>{e.preventDefault();$('report-feedback').textContent='Submitting report…';try{const place=await geocode($('report-location').value.trim());const result=await jsonFetch('/api/travel/incidents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lat:place.point[0],lon:place.point[1],type:$('report-type').value,description:$('report-description').value.trim()})});$('report-feedback').textContent=result.message;$('report-form').reset();loadReports();}catch(err){$('report-feedback').textContent=err.message;}});
  $('refresh-reports').addEventListener('click',loadReports);loadReports();
}
async function setupWeather() {
  $('weather-form').addEventListener('submit',async e=>{e.preventDefault();const placeName=$('weather-location').value.trim();try{const place=await geocode(placeName);const data=await jsonFetch(`/api/travel/weather?lat=${place.point[0]}&lon=${place.point[1]}`);const w=data.weather,current=w.current,h=w.hourly;
    $('weather-result').classList.remove('hidden');$('weather-place').textContent=place.display_name||place.name;$('weather-updated').textContent=`Updated ${current.time||data.fetched_at} · Source: Open-Meteo`;
    $('weather-icon').textContent=iconForWeather(current.weather_code,current.is_day);$('weather-temp').textContent=`${Math.round(current.temperature_2m)}°C`;$('weather-description').textContent=describeWeather(current.weather_code);
    $('weather-feels').textContent=`${Math.round(current.apparent_temperature)}°C`;$('weather-wind').textContent=`${Math.round(current.wind_speed_10m)} km/h`;$('weather-humidity').textContent=`${current.relative_humidity_2m}%`;$('weather-rain').textContent=`${current.precipitation} mm`;
    const now=new Date();let indexes=[];for(let i=0;i<h.time.length&&indexes.length<12;i++){if(new Date(h.time[i])>=new Date(now.getTime()-3600000))indexes.push(i);}
    $('hourly-weather').innerHTML=indexes.slice(0,12).map(i=>`<div class="hour-item"><b>${new Date(h.time[i]).toLocaleTimeString([], {hour:'numeric'})}</b><span>${iconForWeather(h.weather_code[i])}</span><small>${Math.round(h.temperature_2m[i])}°C · ${h.precipitation_probability[i]??0}% rain</small></div>`).join('');
    $('weather-result').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(err){toast(err.message);}});
}
async function setupAnalytics() {
  try{const data=await jsonFetch('/api/travel/incidents');const reports=data.incidents||[];const counts={};reports.forEach(r=>counts[r.type]=(counts[r.type]||0)+1);
    const blockages=counts['Road blockage']||0,floods=counts['Flood / waterlogging']||0,other=reports.length-blockages-floods;
    $('analytics-total').textContent=reports.length;$('analytics-blockages').textContent=blockages;$('analytics-floods').textContent=floods;$('analytics-other').textContent=other;
    $('analytics-recent').innerHTML=reports.length?reports.slice(0,8).map(r=>`<div class="directory-item"><span class="directory-icon">⚑</span><span><b>${escapeText(r.type)}</b><small>${escapeText(r.created_at||'')} · ${escapeText(r.status||'Community reported')}</small></span><span class="report-type">RPT</span></div>`).join(''):'<div class="empty-state">No incident reports yet. Reports submitted in Road Alerts will appear here.</div>';
    if(window.Chart){const labels=Object.keys(counts);dashboardChart=new Chart($('incident-chart'),{type:'doughnut',data:{labels:labels.length?labels:['No reports yet'],datasets:[{data:labels.length?Object.values(counts):[1],backgroundColor:['#168f85','#e4a23a','#d95b67','#4385c5','#8b72c4'],borderWidth:3,borderColor:'#fff'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{usePointStyle:true,padding:18,font:{family:'DM Sans',size:12}}}}}});}
  }catch(e){$('analytics-recent').innerHTML=`<div class="empty-state">${escapeText(e.message)}</div>`;}
}

function setupSafety() {
  const map = makeMap('safety-map');
  let layers = [];
  let lastAlert = '';
  const pad = n => String(n).padStart(2, '0');
  const now = new Date();
  $('safety-time').value = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  try { $('safety-contact').value = localStorage.getItem('prf_contact') || ''; } catch (e) {}

  document.querySelectorAll('.time-chip').forEach(chip => chip.addEventListener('click', () => {
    const d = new Date(); d.setHours(Number(chip.dataset.hour), 0, 0, 0);
    if (d < new Date()) d.setDate(d.getDate() + 1);
    $('safety-time').value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  }));
  $('safety-use-location').addEventListener('click', async () => {
    try { const p = await currentLocation(); const rev = await jsonFetch(`/api/travel/reverse?lat=${p[0]}&lon=${p[1]}`); $('safety-origin').value = rev.display_name; toast('Current location added as starting point.'); }
    catch (e) { toast(e.message); }
  });

  function buildLinks() {
    const phone = ($('safety-contact').value || '').replace(/[^\d+]/g, '');
    const cab = $('safety-cab').value.trim();
    const text = lastAlert + (cab ? '' : '');
    const body = cab ? text.replace('Please keep in touch', `Cab/driver: ${cab}. Please keep in touch`) : text;
    $('send-sms').href = `sms:${phone}?body=${encodeURIComponent(body)}`;
    $('send-wa').href = `https://wa.me/${phone.replace('+', '')}?text=${encodeURIComponent(body)}`;
    $('alert-preview').textContent = body;
    try { localStorage.setItem('prf_contact', $('safety-contact').value); } catch (e) {}
  }
  ['safety-contact', 'safety-cab'].forEach(id => $(id).addEventListener('input', buildLinks));

  $('safety-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('safety-submit'); btn.disabled = true; btn.textContent = 'Analysing trip safety…';
    try {
      const data = await jsonFetch('/api/travel/safety', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: $('safety-origin').value.trim(), destination: $('safety-destination').value.trim(),
          travel_time: $('safety-time').value, alone: $('safety-alone').value === 'yes', cab_details: $('safety-cab').value.trim() }) });
      showSafety(data);
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; btn.innerHTML = 'Predict safety <span>→</span>'; }
  });

  function showSafety(data) {
    const s = data.safety; lastAlert = s.alert_message;
    $('safety-results').classList.remove('hidden');
    const box = $('safety-banner');
    box.className = `alert-box ${s.level === 'safe' ? 'safe' : 'warning'} level-${s.level}`;
    box.querySelector('.alert-mark').textContent = s.level === 'safe' ? '✓' : '!';
    $('safety-verdict').textContent = s.verdict;
    $('safety-copy').textContent = s.level === 'safe'
      ? 'Conditions look relatively safe, but stay alert and share your trip with someone you trust.'
      : 'ALERT: This trip has elevated risk. Please read the tips below and send an alert message to a trusted contact.';
    $('safety-score').textContent = `${s.score}/100`;
    $('safety-bar').style.width = `${s.score}%`;
    $('safety-bar').style.background = s.level === 'danger' ? '#d9535f' : s.level === 'caution' ? '#d48a28' : '#159b85';
    $('safety-distance').textContent = `${data.route.distance_km} km`;
    $('safety-factors').innerHTML = s.factors.map(f => `<div class="factor-row"><span><b>${escapeText(f.label)}</b><small>${escapeText(f.detail)}</small></span><strong class="${f.points > 0 ? 'plus' : f.points < 0 ? 'minus' : ''}">${f.points > 0 ? '+' : ''}${f.points}</strong></div>`).join('');
    $('safety-tips').innerHTML = s.tips.map(t => `<li>${escapeText(t)}</li>`).join('');
    $('safety-disclaimer').textContent = data.disclaimer;
    $('alert-panel').classList.toggle('alert-emphasis', s.alert_recommended);
    $('alert-heading').textContent = s.alert_recommended ? '🚨 Send an alert message now' : 'Share your trip with a trusted contact';
    buildLinks();
    if (map) {
      layers.forEach(l => map.removeLayer(l)); layers = [];
      const line = L.polyline(data.route.geometry, { color: s.level === 'danger' ? '#d9535f' : s.level === 'caution' ? '#d48a28' : '#148e80', weight: 6 }).addTo(map);
      layers.push(line, L.marker(data.origin.point).addTo(map).bindPopup('Start'), L.marker(data.destination.point).addTo(map).bindPopup('Destination'));
      data.route.hazards.forEach(h => layers.push(L.circleMarker(h.point, { radius: 8, color: '#d9535f', fillOpacity: .8 }).addTo(map).bindPopup(escapeText(h.type))));
      map.fitBounds(line.getBounds().pad(.15)); setTimeout(() => map.invalidateSize(), 200);
    }
    if (s.alert_recommended) toast('⚠ Elevated risk: please send an alert to your trusted contact.');
    $('safety-results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
document.addEventListener('DOMContentLoaded',()=>{
  const page=document.body.dataset.page;
  if(page==='journey')setupJourney();
  if(page==='hospitals')setupHospitals();
  if(page==='cabs')setupCabs();
  if(page==='roads')setupRoads();
  if(page==='weather')setupWeather();
  if(page==='analytics')setupAnalytics();
  if(page==='safety')setupSafety();
});
