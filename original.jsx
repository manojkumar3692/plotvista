import React, { useEffect, useRef, useState } from 'react';
import * as L from 'leaflet';

function Sheet({url}) {
  const host = useRef(null);
  const [error,setError] = useState(false);
  const controls = useRef(null);
  useEffect(()=>{
    const el = host.current;
    const view = L.map(el,{crs:L.CRS.Simple,attributionControl:false,zoomControl:false,
      zoomSnap:0,zoomDelta:0.5,minZoom:-10,maxZoom:3,keyboard:true});
    const img = new Image();
    let bounds, fitted = true;
    function fit() {
      if (!bounds || !el.clientWidth || !el.clientHeight) return;
      view.invalidateSize({pan:false});
      view.fitBounds(bounds,{padding:[12,12],animate:false});
      fitted=true;
    }
    controls.current = {view,fit};
    view.on('dragstart zoomstart',()=>{fitted=false;});
    const observer = new ResizeObserver(()=>{
      if (!el.clientWidth || !el.clientHeight) return;
      if (fitted) fit();
      else view.invalidateSize();
    });
    observer.observe(el);
    img.onload = () => {
      bounds = L.latLngBounds([0,0],[img.naturalHeight,img.naturalWidth]);
      L.imageOverlay(img,bounds,{alt:'Original layout sheet'}).addTo(view);
      view.setMaxBounds(bounds.pad(.4));
      fit();
    };
    img.onerror=()=>setError(true);
    img.src=url;
    return ()=>{img.onload=img.onerror=null;observer.disconnect();view.remove();};
  },[url]);
  return <div className="sheet">
    <div ref={host} className="sheetCanvas" aria-label="Original layout. Drag to pan or pinch to zoom."/>
    {error && <p role="alert">Unable to display this sheet.</p>}
    <div className="sheetZoom">
      <button title="Zoom out" aria-label="Zoom out" onClick={()=>controls.current.view.zoomOut()}>−</button>
      <button onClick={()=>controls.current.fit()}>Fit</button>
      <button title="Zoom in" aria-label="Zoom in" onClick={()=>controls.current.view.zoomIn()}>+</button>
    </div>
  </div>;
}

export function Original({project,reference,layout,change,selected,demo,editing}) {
  const [url,setUrl] = useState('');
  const [missing,setMissing] = useState(!project);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const [page,setPage] = useState(1), [pages,setPages] = useState(1);
  const [file,setFile] = useState(null);
  const input = useRef(null), request = useRef(null);
  const id = project?.id;
  async function load(number, upload) {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setLoading(true); setError('');
    try {
      const options = upload ? {method:'POST',headers:{'X-Plan-Check':'1','Content-Type':upload.type},body:upload} : {};
      const res = await fetch('/api/projects/'+id+'/original?page='+number,{...options,signal:controller.signal});
      if (controller.signal.aborted) return;
      if (res.status===404 && !upload) {setMissing(true);return;}
      if (!res.ok) throw Error((await res.json()).error || 'Could not load the original.');
      const blob = await res.blob();
      if (controller.signal.aborted) return;
      setUrl(URL.createObjectURL(blob));
      setPage(number);setPages(Number(res.headers.get('X-Page-Count')) || 1);
      setMissing(false);setFile(null);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(()=>{
    if (id) load(1);
    return ()=>request.current?.abort();
  },[id]);
  useEffect(()=>()=>{if(url) URL.revokeObjectURL(url);},[url]);
  const image = url || (missing && reference?.url);
  return <aside className="originalPane" aria-label="Original layout" hidden={layout==='scene'}>
    <div className="sheetBar">
      <strong>{missing && image ? 'Saved crop' : 'Original layout'}</strong>
      {selected && <span>{selected.label ? 'Plot '+selected.label : selected.ref}</span>}
      <button className="splitButton" disabled={editing} onClick={()=>change(layout==='split'?'original':'split')}>
        {layout==='split'?'Original only':'Split view'}
      </button>
      <button disabled={editing && layout==='split'} onClick={()=>change('scene')}>{editing?'Back to edit':'Back to layout'}</button>
    </div>
    {pages>1 && <div className="sheetPages">
      <button disabled={loading || page===1} onClick={()=>load(page-1)}>← Previous</button>
      {page} / {pages}
      <button disabled={loading || page===pages} onClick={()=>load(page+1)}>Next →</button>
    </div>}
    {image && <Sheet key={image} url={image}/>}
    {loading && <p role="status">Preparing sheet…</p>}
    {error && <p role="alert">{error} {!missing && <button onClick={()=>load(page)}>Retry</button>}</p>}
    {missing && id && <div className="attachSheet">
      <small>{image?'Only the cropped preview was saved.':'No original was saved.'} Attach the matching PDF, PNG or JPEG (8 MB max). The 3D layout stays unchanged.</small>
      {demo && <small>This demo is shared. Only attach a public sample.</small>}
      <input type="file" hidden ref={input} accept="application/pdf,image/png,image/jpeg" onChange={e=>{
        const f=e.target.files[0];e.target.value='';
        if (!f) return;
        if (!f.size || f.size>8388608) {setError('Choose a file up to 8 MB.');setFile(null);return;}
        setFile(f);setError('');
      }}/>
      <button disabled={loading} onClick={()=>input.current.click()}>{file?file.name:'Choose original'}</button>
      {file && <button disabled={loading} onClick={()=>load(1,file)}>Attach original</button>}
    </div>}
  </aside>;
}
