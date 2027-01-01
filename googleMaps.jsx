import React, { useEffect, useRef, useState } from 'react';
import { latLng } from 'leaflet';

let sdk;
let authFailed = false;
function loadSdk(key) {
  if (!sdk) sdk = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(reject,15000);
    window.gm_authFailure = () => {
      authFailed = true;
      window.dispatchEvent(new Event('plotvista-map-error'));
    };
    window.plotVistaMapsReady = async () => {
      try {
        const maps = window.google.maps;
        await Promise.all(['maps','marker'].map(name=>maps.importLibrary(name)));
        clearTimeout(timer);
        resolve(maps);
      } catch { reject(); }
    };
    script.async = true;
    script.nonce = document.getElementById('runtime')?.nonce || '';
    script.src = 'https://maps.googleapis.com/maps/api/js?'+new URLSearchParams({
      key,loading:'async',v:'weekly',callback:'plotVistaMapsReady',auth_referrer_policy:'origin'
    });
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return sdk;
}

export function useGoogleMaps(key) {
  const [maps,setMaps] = useState(key ? undefined : null);
  useEffect(()=>{
    if (!key) return;
    let active = true;
    const fallback = () => { if (active) setMaps(null); };
    window.addEventListener('plotvista-map-error',fallback);
    loadSdk(key).then(result => { if(active) setMaps(authFailed ? null : result); }).catch(fallback);
    return () => { active=false; window.removeEventListener('plotvista-map-error',fallback); };
  },[key]);
  return maps;
}

const types = {
  airport:['airport'],rail:['train_station'],metro:['subway_station','light_rail_station'],
  hospital:['hospital'],school:['school'],shops:['shopping_mall','supermarket']
};
const point = ({lat,lng}) => ({lat,lng});
const fields = ['location','displayName','formattedAddress','types'];

export async function googleData(maps,site,body) {
  try {
    if (body.action==='route') {
      const { Route } = await maps.importLibrary('routes');
      const [lat,lng] = body.point;
      const {routes} = await Route.computeRoutes({
        origin:point(site),destination:{lat,lng},travelMode:'DRIVING',
        fields:['path','durationMillis','distanceMeters']
      });
      const route = routes[0];
      if (!route?.path?.length || !Number.isFinite(route.durationMillis) || !Number.isFinite(route.distanceMeters)) throw Error();
      return {minutes:Math.max(1,Math.round(route.durationMillis/60000)),metres:route.distanceMeters,
        geometry:{type:'LineString',coordinates:route.path.map(p=>[p.lng(),p.lat()])}};
    }
    const {Place,SearchNearbyRankPreference} = await maps.importLibrary('places');
    const {category,action} = body;
    const commute = action==='search';
    const center = point(site);
    const {places} = commute || category==='work'
      ? await Place.searchByText({fields,textQuery:commute?body.query:'IT parks',maxResultCount:10,
          locationBias:{center,radius:30000}})
      : await Place.searchNearby({fields,locationRestriction:{center,radius:category==='airport'?50000:20000},
          includedTypes:types[category] || Object.values(types).flat(),maxResultCount:20,
          rankPreference:category ? SearchNearbyRankPreference.DISTANCE : SearchNearbyRankPreference.POPULARITY});
    const rows = places.filter(p=>p.location).map(place=>{
      const pos = place.location.toJSON();
      const kind = commute ? 'commute' : category ||
        Object.keys(types).find(k=>types[k].some(t=>place.types?.includes(t)));
      const address = place.formattedAddress || '';
      const name = commute && address && !address.startsWith(place.displayName)
        ? [place.displayName,address].filter(Boolean).join(', ') : (commute && address || place.displayName || address);
      return {...pos,name,kind,metres:Math.round(latLng(site).distanceTo(pos))};
    }).filter(p=>p.kind && (p.kind!=='work'||p.metres<=30000));
    return commute ? {results:rows} : {provider:'google',places:rows.sort((a,b)=>a.metres-b.metres)};
  } catch {
    throw Error('Google Maps could not complete this request. Retry or open Google Maps.');
  }
}

export function GoogleSiteMap({maps,site,title,origin,explorer,icon}) {
  const host = useRef(null), ref = useRef(null), visit = useRef(null);
  const [satellite,setSatellite] = useState(false);
  visit.current = explorer.visit;
  const {overlay,tab} = explorer;
  useEffect(()=>{
    const map = ref.current = new maps.Map(host.current,{
      mapId:'DEMO_MAP_ID',center:point(site),zoom:16,disableDefaultUI:true,zoomControl:true,
      gestureHandling:'greedy',clickableIcons:false,tilt:0
    });
    const node = document.createElement('div');
    node.className = 'googleSitePin';
    const label = document.createElement('strong');
    label.textContent = title;
    node.append(label,document.createElement('i'));
    const pin = new maps.marker.AdvancedMarkerElement({map,position:point(site),title,content:node,zIndex:20});
    return ()=>{pin.map=null;maps.event.clearInstanceListeners(map);};
  },[maps,site.lat,site.lng,title]);
  useEffect(()=>{
    ref.current.setMapTypeId(satellite ? 'satellite':'roadmap');
  },[satellite,maps,title]);
  useEffect(()=>{
    const map = ref.current;
    const {area,selected,list,route} = overlay;
    const bounds = new maps.LatLngBounds();
    bounds.extend(point(site));
    const items = [];
    const feature = (geometry,style)=>{
      const data = new maps.Data({map});
      data.setStyle({...style,clickable:false});
      const features = data.addGeoJson({type:'Feature',properties:{},geometry});
      features.forEach(f=>f.getGeometry().forEachLatLng(ll=>bounds.extend(ll)));
      items.push(data);
    };
    if (area && !selected) feature(area,{strokeColor:'#096d56',strokeWeight:2,fillColor:'#096d56',fillOpacity:.18});
    if (route) feature(route.geometry,{strokeColor:'#115f51',strokeWeight:6});
    if (origin) {
      const path = [point(site),origin];
      items.push(new maps.Polyline({map,path,strokeOpacity:0,icons:[{icon:{path:'M 0,-1 0,1',strokeColor:'#115f51',strokeOpacity:1,scale:3},repeat:'15px'}]}));
      items.push(new maps.Circle({map,center:origin,radius:30,fillColor:'#226ad2',fillOpacity:1,strokeColor:'white'}));
      bounds.extend(origin);
    }
    for (const p of selected ? [selected] : list) {
      const node = document.createElement('div');
      node.textContent = icon(p);
      node.className = 'googlePlaceDot';
      const marker = new maps.marker.AdvancedMarkerElement({map,position:point(p),title:p.name,content:node});
      if (!selected) marker.addListener('click',()=>visit.current(p));
      bounds.extend(point(p));
      items.push(marker);
    }
    const frame = requestAnimationFrame(()=>{
      if (!items.length) { map.setCenter(point(site)); map.setZoom(16); return; }
      map.fitBounds(bounds,{top:115,bottom:54,left:window.innerWidth>690?410:32,right:54});
    });
    return ()=>{
      cancelAnimationFrame(frame);
      for(const item of items) {
        maps.event.clearInstanceListeners(item);
        if (item.setMap) item.setMap(null); else item.map=null;
      }
    };
  },[overlay,tab,origin,maps,site.lat,site.lng,title]);
  return <div className="siteMap">
    <div ref={host} className="siteTiles" aria-label="Google property map"/>
    <div className="siteLayers">{['Map','Satellite'].map((label,i)=>
      <button key={label} aria-pressed={satellite===!!i} onClick={()=>setSatellite(!!i)}>{label}</button>)}</div>
    <button className="siteCenter" aria-label="Centre on project" onClick={()=>{
      ref.current.panTo(point(site));ref.current.setZoom(16);
    }}>◎</button>
  </div>;
}
