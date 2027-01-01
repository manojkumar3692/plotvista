import React, { useEffect, useRef, useState } from 'react';
import * as L from 'leaflet';
import {GoogleSiteMap, useGoogleMaps} from './googleMaps.jsx';
import {useExplorer, useMapLayers} from './explore.jsx';

const position = p => p.lat + ', ' + p.lng;
const layers = [
  ['https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'],
  ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    'Imagery © <a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9" target="_blank" rel="noopener">Esri & partners</a>, Maxar, Earthstar Geographics']
];

function SiteMap({ point, title, onMove, origin, explorer }) {
  const host = useRef(null), map = useRef(null), marker = useRef(null);
  const [sat, setSat] = useState(false);
  const [failed, setFailed] = useState(false);
  const move = useRef(onMove);
  move.current = onMove;
  const editing = !!onMove;
  useEffect(() => {
    const view = map.current = L.map(host.current, { zoomControl:false, maxZoom:19, minZoom:2,
      scrollWheelZoom: !editing }).setView(point, 16);
    view.attributionControl.setPrefix(false);
    L.control.zoom({position:'bottomright'}).addTo(view);
    const pin = marker.current = L.marker(point, {
      draggable:editing, title, alt:title,
      icon:L.divIcon({className:'sitePin', iconSize:[38,38], iconAnchor:[19,40],
        html:'<i><b></b></i>'})
    }).addTo(view);
    const name = document.createElement('span');
    name.textContent = title;
    pin.bindTooltip(name, { permanent:true, direction:'top', offset:[0,-43], className:'siteName' });
    if (editing) pin.on('dragend', () => {
      const {lat,lng} = pin.getLatLng().wrap();
      move.current({lat:+lat.toFixed(7),lng:+lng.toFixed(7)});
    });
    const resize = new ResizeObserver(() => view.invalidateSize());
    resize.observe(host.current);
    return () => { resize.disconnect(); view.remove(); };
  }, [editing,title]);
  useEffect(() => {
    const [url, attribution] = layers[Number(sat)];
    setFailed(false);
    const tiles = L.tileLayer(url, { attribution, maxNativeZoom:sat ? 18 : 19,
      maxZoom:19, referrerPolicy:'strict-origin' });
    tiles.on('tileerror', () => setFailed(true)).on('tileload', () => setFailed(false));
    tiles.addTo(map.current);
    return () => { tiles.remove(); tiles.off(); };
  }, [sat,editing,title]);
  useEffect(() => {
    const view = map.current;
    marker.current.setLatLng(point);
    if (!origin) { view.panTo(point); return; }
    const me = L.circleMarker(origin, {radius:7, color:'white', fillColor:'#226ad2',fillOpacity:1}).addTo(view);
    const line = L.polyline([origin,point], {dashArray:'6 9',color:'#115f51'}).addTo(view);
    view.fitBounds(line.getBounds(), {paddingTopLeft:[48,130],paddingBottomRight:[48,65],maxZoom:16});
    return () => { me.remove(); line.remove(); };
  }, [point.lat,point.lng,origin,editing,title]);
  useMapLayers(map,point,explorer);
  return <div className={'siteMap' + (editing ? ' miniSite' : '')}>
    <div ref={host} className="siteTiles" aria-label="Interactive property map"/>
    <div className="siteLayers">{['Map','Satellite'].map((label,i) =>
      <button type="button" key={label} aria-pressed={sat === !!i} onClick={() => setSat(!!i)}>{label}</button>)}</div>
    <button type="button" className="siteCenter" title="Centre on project" aria-label="Centre on project"
      onClick={() => map.current.setView(point,16)}>◎</button>
    {failed && <small className="tileWarning" role="status">Some tiles unavailable. Try another map or zoom out.</small>}
  </div>;
}

export function LocationFields({ draft, change, request, disabled }) {
  const {link='',address='',pin,note,error,loading} = draft;
  async function preview() {
    change({...draft, loading:true, error:''});
    try {
      const {lat,lng,address:suggested,note} = await request('/resolve-location', {link});
      change({ link, pin:{lat,lng}, address:address || suggested, note });
    } catch (err) { change({...draft, error:err.message}); }
  }
  return <div className="siteFields">
    <label>Google Maps link or coordinates (optional)
      <input disabled={disabled || loading} maxLength={4096} value={link} placeholder="Paste a Maps link or latitude, longitude"
        onChange={e => change({link:e.target.value, address})}/>
    </label>
    <label>Property address
      <input disabled={disabled || loading} maxLength={300} value={address} placeholder="Locality, city, state"
        onChange={e => change({...draft,address:e.target.value})}/>
    </label>
    {error && <small role="alert">{error}</small>}
    {link.trim() && !pin && <button type="button" className="check" disabled={disabled || loading}
      onClick={preview}>{loading ? 'Finding pin…' : 'Preview pin'}</button>}
    {pin && <>
      <small>{note || 'Drag the pin to the property entrance.'}</small>
      <SiteMap point={pin} title="Project pin" onMove={point => {
        if (!disabled) change({...draft,pin:point,link:position(point),note:''});
      }}/>
      <small>{position(pin)}</small>
    </>}
    {(pin || address || link) && <button type="button" className="link" disabled={disabled || loading}
      onClick={() => change({})}>Clear location</button>}
  </div>;
}

export function locationValue(draft) {
  if (draft.loading || (!draft.pin && (draft.link?.trim() || draft.address?.trim())))
    throw Error('Preview the map pin first, or clear the location.');
  return draft.pin ? {...draft.pin,address:(draft.address || '').trim()} : null;
}

export function LocationForm({ project, site, onSave, request }) {
  const [draft,change] = useState(() => site ? {link:position(site),pin:{lat:site.lat,lng:site.lng},address:site.address} : {});
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function save(e) {
    e.preventDefault();
    try {
      const value = locationValue(draft);
      setBusy(true);
      const next = await request('/'+project.id+'/location',{version:project.version,value});
      onSave(next,value);
      setMessage(value ? 'Location saved.' : 'Location removed.');
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  }
  return <form className="edit siteEdit" onSubmit={save}>
    <h3>Project location</h3>
    <LocationFields draft={draft} change={v => {change(v);setMessage('');}} request={request} disabled={busy}/>
    <button className="check" disabled={busy || draft.loading}>Save location</button>
    {message && <small role="status">{message}</small>}
  </form>;
}

export function LocationView({browserKey,...props}) {
  const sdk = useGoogleMaps(browserKey);
  const [basic,setBasic] = useState(false);
  const maps = basic ? null : sdk;
  return <MapDialog {...props} key={maps ? 'google' : maps===undefined ? 'loading' : 'standard'}
    maps={maps} fallback={()=>setBasic(true)} />;
}

function MapDialog({site,title,back,share,onClose,endpoint,maps,fallback,services}) {
  const explorer = useExplorer(endpoint,site,maps,services);
  const dialog = useRef(null);
  const [origin,setOrigin] = useState(null), [status,setStatus] = useState('');
  const [compact,setCompact] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  function locate() {
    if (!navigator.geolocation || !window.isSecureContext)
      return setStatus('Open the secure link or use Directions to check your journey.');
    setStatus('Locating…');
    navigator.geolocation.getCurrentPosition(({coords}) => {
      setOrigin({lat:coords.latitude,lng:coords.longitude});
      setStatus('');
    }, () => setStatus('Location unavailable. Allow location access or use Directions.'),
    {timeout:12000,maximumAge:60000});
  }
  const coords = encodeURIComponent(position(site));
  const directions = 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+coords;
  const mapLink = 'https://www.google.com/maps/search/?api=1&query='+coords;
  const message = [title,site.address,mapLink,share && 'Explore the 3D layout: '+share].filter(Boolean).join('\n');
  return <dialog className={'siteDialog'+(compact?' compactSite':'')} aria-label="Project location"
    ref={dialog} onCancel={e => {e.preventDefault();onClose();}}>
    {maps === undefined ? <div className="mapWait">Loading Google Maps…
      <button className="check" onClick={fallback}>Use standard map</button></div> : maps ?
      <GoogleSiteMap maps={maps} site={site} title={title} origin={explorer.tab==='Project' ? origin : null}
        explorer={explorer} icon={explorer.icon}/> :
      <SiteMap point={site} title={title} origin={explorer.tab === "Project" ? origin : null} explorer={explorer}/>}
    <button className="siteBack" onClick={onClose}>← Back to {back}</button>
    {maps !== undefined && <section className="siteCard">
      <button className="siteSummary" aria-expanded={!compact} onClick={() => setCompact(!compact)}>
        <strong>{title}</strong><span>{compact ? '＋' : '−'}</span>
      </button>
      {!compact && explorer.tabs}
      {!compact && (explorer.panel || <>
        <a className="siteAddress" href={mapLink} target="_blank" rel="noopener noreferrer">{site.address || 'Open in Google Maps'} ↗</a>
        <div aria-live="polite" className="distanceLine">
          {origin ? <>{(L.latLng(origin).distanceTo(site)/1000).toFixed(2)} km straight-line distance
            <button onClick={() => setOrigin(null)}>Clear</button></> :
            <><button disabled={status === 'Locating…'} onClick={locate}>◎ Check distance from me</button>
            {status && <small>{status}</small>}</>}
        </div>
        <div className="siteActions">
          <a href={directions} target="_blank" rel="noopener noreferrer">Get directions ↗</a>
          <a href={'https://wa.me/?text='+encodeURIComponent(message)} target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>
        </div>
      </>)}
      {maps && !compact && <button className="mapFallback" onClick={fallback}>Use standard map</button>}
    </section>}
  </dialog>;
}
