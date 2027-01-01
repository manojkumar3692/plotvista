import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as L from 'leaflet';
import { googleData } from './googleMaps.jsx';
import { contains } from './site.cjs';

const kinds = {
  airport:['✈️','Airport'], rail:['🚆','Railway'], hospital:['🏥','Hospitals'],
  school:['🏫','Schools'], metro:['🚇','Metro'], shops:['🛍️','Shopping'], work:['🏢','IT parks']
};
const icon = p => kinds[p.kind]?.[0] || '📍';
const km = m => m < 1000 ? m+' m' : (m/1000).toFixed(1)+' km';
const coords = p => p.lat+','+p.lng;
const google = (site,to) => 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin='+coords(site)+'&destination='+encodeURIComponent(to);
const inside = (area,p) => area.geometries.some(g =>
  (g.type==='Polygon' ? [g.coordinates] : g.coordinates).some(poly => contains([p.lng,p.lat],poly)));

async function load(endpoint, body, signal) {
  const res = await fetch(endpoint,{method:'POST', signal, headers:{'Content-Type':'application/json','X-Plan-Check':'1'},body:JSON.stringify(body)});
  if (!res.headers.get('content-type')?.includes('application/json')) throw Error('Map data unavailable. Please retry.');
  const data = await res.json();
  if (!res.ok) throw Error(data.error || 'Please retry.');
  return data;
}

export function useExplorer(endpoint,site,maps,services={}) {
  const shared = services.shared || !maps;
  const saved = useRef(new Map());
  const [tab,setTab] = useState('Project'), [category,setCategory] = useState('');
  const [places,setPlaces] = useState([]), [notice,setNotice] = useState('Finding nearby places…');
  const [round,retry] = useState(0), [provider,setProvider] = useState(undefined);
  const [selected,select] = useState(null), [route,setRoute] = useState(null);
  const [minutes,setMinutes] = useState(0), [area,setArea] = useState(null);
  const [query,setQuery] = useState(''), [choices,setChoices] = useState([]);
  const [message,say] = useState(''), pending = useRef(null);
  const discover = tab==='Nearby' || (tab==='Drive time' && !!area);
  const scope = shared ? '' : category;
  async function send(body,signal) {
    const personal = body.action==='search' || (body.action==='route' && body.index==null);
    if (maps && body.action!=='area' && (personal || !shared))
      return googleData(maps,site,body);
    if (personal) return load(endpoint,body,signal);
    const key = JSON.stringify(body);
    if (saved.current.has(key)) return saved.current.get(key);
    const data = await load(endpoint,body,signal);
    saved.current.set(key,data);
    return data;
  }
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!endpoint || !discover || maps===undefined) return;
    const request = new AbortController();
    setNotice('Finding nearby places…');
    setPlaces([]);
    send({action:'nearby',category:scope},request.signal).then(data => {
      if (request.signal.aborted) return;
      setProvider(data.provider);
      setPlaces(data.places.map((p,index)=>({...p,index})));
      setNotice(data.places.length ? '' : 'No named landmarks found here.');
    }).catch(err => { if (!request.signal.aborted) setNotice(err.message); });
    return () => request.abort();
  },[endpoint,round,maps,scope,discover]);
  function clear() {
    pending.current?.abort();
    select(null); setRoute(null); say('');
  }
  function changeTab(next) {
    clear(); setTab(next); setCategory(''); setMinutes(0); setArea(null);
    setChoices([]); setQuery('');
  }
  async function run(body,status,done) {
    pending.current?.abort();
    const request = pending.current = new AbortController();
    say(status);
    try {
      const data = await send(body,request.signal);
      if (!request.signal.aborted) { say(''); done(data); }
    } catch(err) { if (!request.signal.aborted) say(err.message); }
  }
  function visit(p) {
    clear(); select(p);
    run({action:'route',point:[p.lat,p.lng],index:p.index},'Calculating route…',setRoute);
  }
  function life(n) {
    clear(); setMinutes(n); setArea(null);
    run({action:'area',minutes:n},'Mapping reachable roads…',data => setArea(data.geometry));
  }
  function commute(e) {
    e.preventDefault(); clear(); setChoices([]);
    run({action:'search',query},'Finding addresses…',data => {
      setChoices(data.results);
      if (!data.results.length) say('No match. Include the locality and city.');
    });
  }
  const list = useMemo(() => {
    if (tab==='Drive time' && !area) return [];
    if (tab==='Commute') return choices;
    if (tab==='Project') return [];
    const result = places.filter(p => (!category || category===p.kind) && (!area || inside(area,p)));
    return category || area ? result : result.filter((p,i)=>result.findIndex(v=>v.kind===p.kind)===i);
  },[tab,choices,category,places,area]);
  const overlay = useMemo(()=>({list,area,route,selected}),[list,area,route,selected]);
  const external = !maps && !services.shared;
  const tabs = endpoint && <div className="placeTabs">{['Project','Nearby','Drive time','Commute'].map(name =>
    <button key={name} aria-pressed={tab===name} onClick={()=>changeTab(name)}>{name}</button>)}</div>;
  const panel = tab!=='Project' && <div className="explorer">
    {selected ? <div className="trip">
      <button className="tripBack" onClick={clear}>← Results</button>
      <strong>{icon(selected)} {selected.name}</strong>
      {route && <div className="tripStats">{km(route.metres)} · ~{route.minutes} min <small>by car, excluding live traffic</small></div>}
      <a href={google(site,coords(selected))} target="_blank" rel="noreferrer">Get directions ↗</a>
    </div> : <>
      {tab==='Commute' ? <>
        <form className="commuteSearch" onSubmit={external ? e => {
          e.preventDefault();
          window.open(google(site,query),'_blank','noopener,noreferrer');
        } : commute}>
          <input aria-label="Home or office address" placeholder="Office or home, city" required minLength={3} maxLength={180}
            value={query} onChange={e=>{clear();setChoices([]);setQuery(e.target.value);}}/>
          <button disabled={query.trim().length<3}>{external ? 'Maps ↗' : 'Search'}</button>
        </form>
        <small>{external ? 'Open Google Maps to see the drive from this project.' : maps ? 'Search sends the address to Google Maps.' : 'Search sends the address to Geoapify.'} PlotVista does not save it.</small>
        {!external && query.trim() && <a href={google(site,query)} target="_blank" rel="noreferrer">Check commute in Google Maps ↗</a>}
      </> : <>
        {tab==='Drive time' && <>
          <strong>Life within a drive</strong>
          <div className="timeChoices">{(services.local ? [5,15,30] : [5,15]).map(n=>
            <button key={n} aria-pressed={minutes===n} onClick={()=>life(n)}>{n} min</button>)}</div>
          <small>Estimated reach by car from the project. Traffic may vary.</small>
        </>}
        {(tab==='Nearby' || area) && <>
          <div className="placeChips">{[['','All'],...Object.entries(kinds).map(([k,[emoji,text]])=>[k,emoji+' '+text])].map(([k,label])=>
            <button key={k} aria-pressed={category===k} onClick={()=>setCategory(k)}>{label}</button>)}</div>
          {notice ? <small>{notice} {!notice.endsWith('…') && <button onClick={()=>retry(round+1)}>Retry</button>}</small> :
            <small>{list.length ? 'Straight-line distances · Select a place for driving directions' : 'No matching landmarks in the nearby results.'}</small>}
        </>}
      </>}
      <div className="placeList">{list.map((p,i)=>
        <button key={i} onClick={()=>visit(p)}><span>{icon(p)}</span><span>{p.name}</span><b>{p.metres!=null ? km(p.metres) : '→'}</b></button>)}</div>
    </>}
    {message && <small role="status">{message}</small>}
    {maps && !shared && <small>Google Maps{area && ' · Drive-time area based on OpenStreetMap'}</small>}
    {shared && <small>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
      {(provider==='valhalla' || minutes===30) && ' · Valhalla'}
      {services.shared && <> · <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Powered by Geoapify</a></>}</small>}
  </div>;
  return {tabs,panel,overlay,visit,tab,icon};
}

// Keep map layers independent from form input and the underlying 3D camera.
export function useMapLayers(map,site,explorer) {
  const click = useRef(null);
  click.current = explorer?.visit;
  const overlay = explorer?.overlay;
  useEffect(()=>{
    if (!overlay) return;
    const view = map.current, layer = L.featureGroup().addTo(view);
    const {area,route,selected,list} = overlay;
    if (area && !selected) L.geoJSON(area,{interactive:false,style:{color:'#096d56',weight:2,fillOpacity:.18}}).addTo(layer);
    if (route) {
      L.geoJSON(route.geometry,{interactive:false,style:{color:'#fff',weight:9}}).addTo(layer);
      L.geoJSON(route.geometry,{interactive:false,style:{color:'#115f51',weight:5,className:'tripLine'}}).addTo(layer);
    }
    for (const p of selected ? [selected] : list) {
      const marker = L.marker(p,{title:p.name,icon:L.divIcon({className:'placeDot',iconSize:[32,32],html:icon(p)})}).addTo(layer);
      const name = document.createElement('span');
      name.textContent = p.name;
      marker.bindTooltip(name,{direction:'top',offset:[0,-16]});
      if (!selected) marker.on('click',()=>click.current(p));
    }
    const bounds = layer.getBounds();
    if (bounds.isValid()) {
      view.invalidateSize({pan:false});
      const desktop = view.getSize().x>690;
      view.fitBounds(bounds.extend(site),{paddingTopLeft:[desktop?Math.min(420,view.getSize().x*.46):32,115],
        paddingBottomRight:[54,42],maxZoom:16});
    } else if (explorer.tab==='Project') view.setView(site,16);
    return ()=>{layer.remove();};
  },[overlay,explorer?.tab,site.lat,site.lng]);
}
