import { Vector3 } from 'three';
import { distance } from './site.cjs';

function dimensions(record) {
  const ring = record.row.shape[0];
  const labels = ring.map((_,i)=>record.edgeMetres?.[i] > 0 ? record.edgeMetres[i]+' m' : '');
  if (!record.edgeMetres && !record.size && record.edgeLabels?.length) {
    // Older scaled vector plans saved the edge readings in metres without
    // their positions. Use the importer's 115 mm tolerance only for unique hits.
    const hits = new Map();
    for (const value of record.edgeLabels) {
      if (!Number.isFinite(value) || value<=0) continue;
      const indices = ring.map((a,i)=>Math.abs(distance(a,ring[(i+1)%ring.length])-value)<=.115 ? i : -1)
        .filter(i=>i>=0);
      if (indices.length!==1) continue;
      const i=indices[0];
      if (!hits.has(i)) hits.set(i,new Set());
      hits.get(i).add(value);
    }
    for (const [i,values] of hits) if (values.size===1) labels[i]=[...values][0]+' m';
  }
  if (record.estimated || ['ocr','row','area','ai'].includes(record.method)) return labels;
  const text = record.size.trim().toLowerCase().replace(/feet|foot|'|′/g,'ft').replace(/met(?:er|re)s?/g,'m');
  const pair = text.match(/^(\d+(?:\.\d+)?)\s*(ft|m)?\s*[×x*]\s*(\d+(?:\.\d+)?)\s*(ft|m)?$/);
  if (!pair || !(pair[2] || pair[4]) || record.row.shape.length!==1) return labels;
  const values = [Number(pair[1]),Number(pair[3])];
  const units = [pair[2] || pair[4],pair[4] || pair[2]];
  const metres = values.map((v,i)=>units[i]==='ft'?v*.3048:v);
  if (!metres.every(m=>Number.isFinite(m) && m>0)) return labels;
  // Ignore duplicate closing vertices. Never assign a rectangular pair to a
  // tapered, chamfered or subdivided boundary.
  const edges = ring.map((a,i)=>{
    const b=ring[(i+1)%ring.length];
    return {i,x:b[0]-a[0],z:b[1]-a[1],length:distance(a,b)};
  }).filter(e=>e.length>1e-6);
  if (edges.length!==4 || edges.some((e,i)=>{
    const n=edges[(i+1)%4];
    return Math.abs(e.x*n.x+e.z*n.z) > .024*e.length*n.length;
  })) return labels;
  const ratios = [0,1].map(axis=>(edges[axis].length+edges[axis+2].length)/2);
  const swap = (ratios[0]-ratios[1])*(metres[0]-metres[1])<0 ? 1 : 0;
  const scale = (ratios[0]+ratios[1])/(metres[0]+metres[1]);
  if (metres[0]!==metres[1] && Math.abs(ratios[0]-ratios[1])<.01*Math.max(...ratios)) return labels;
  const axis = j => (j+swap)%2;
  if (edges.some((e,j)=>Math.abs(e.length/scale-metres[axis(j)])>Math.max(.12,.025*metres[axis(j)]))) return labels;
  edges.forEach((e,j)=>{
    const k = axis(j);
    if (!labels[e.i]) labels[e.i] = values[k]+' '+units[k];
  });
  return labels;
}

export function plotOverlay(host) {
  const canvas = document.createElement('canvas');
  canvas.className='plotOverlay';
  canvas.setAttribute('aria-hidden','true');
  canvas.hidden=true;
  host.appendChild(canvas);
  const ctx=canvas.getContext('2d'), point=new Vector3();
  let record, labels, front, area;
  function set(next,sides,mainEdge,areaLabel) {
    record=next;
    labels=next ? dimensions(next) : [];
    front=sides.length===1 ? sides[0] : sides.find(s=>s.edges.includes(mainEdge)) ||
      sides.find(s=>s.direction===next?.facing);
    area=areaLabel;
  }
  function draw(row,view,width,height,lift,showArea,neighbours) {
    canvas.hidden=!row || !ctx || record?.row!==row;
    if (canvas.hidden) return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const w=Math.round(width*ratio),h=Math.round(height*ratio);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,width,height);
    const project = ([x,z])=>{
      point.set(x,lift,z).project(view);
      return {x:(point.x+1)*width/2,y:(1-point.y)*height/2,visible:Math.abs(point.z)<=1};
    };
    const ring=row.shape[0].map(project);
    const centre=project(row.anchor);
    const lines=ring.map((a,i)=>{
      const b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y;
      return {i,a,b,dx,dy,len:Math.hypot(dx,dy),x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    }).filter(e=>e.a.visible && e.b.visible && e.len>1);
    if (!lines.length) return;
    ctx.lineJoin='round';ctx.lineCap='round';
    if (Math.max(...lines.map(e=>e.len))<48) return;
    const boxes=[{x:centre.x,y:centre.y,w:18,h:10}];
    for(const n of neighbours) if(!n.selected) boxes.push({x:n.x,y:n.y,w:n.label.textContent.length*3.8,h:7});
    ctx.font='600 12px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    function badge(text,x,y,angle=0,light=false,limit=Infinity) {
      const size=ctx.measureText(text).width+12;
      if (size>limit) return false;
      const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
      const w=(size*c+20*s)/2,h=(size*s+20*c)/2;
      if(x<w || x>width-w || y<h || y>height-h ||
        boxes.some(b=>Math.abs(b.x-x)<b.w+w+2 && Math.abs(b.y-y)<b.h+h+2)) return false;
      boxes.push({x,y,w,h});
      ctx.save();ctx.translate(x,y);ctx.rotate(angle);
      ctx.fillStyle=light?'#fffcf0':'#103f35';
      ctx.beginPath();
      if(ctx.roundRect) ctx.roundRect(-size/2,-10,size,20,6);
      else ctx.rect(-size/2,-10,size,20);
      ctx.fill();ctx.fillStyle=light?'#113e33':'white';ctx.fillText(text,0,0);ctx.restore();
      return true;
    }
    for (const e of lines) {
      if (!labels[e.i]) continue;
      const angle=Math.atan2(e.dy,e.dx);
      badge(labels[e.i],e.x,e.y,angle+(e.dx<0?Math.PI:0),false,e.len-3);
    }
    const side=front && lines.filter(e=>front.edges.includes(e.i)).sort((a,b)=>b.len-a.len)[0];
    if (side && side.len>36 && centre.visible) {
      const {x,y,dx,dy,len}=side;
      const sign=dy*(x-centre.x)-dx*(y-centre.y)>0?1:-1;
      const nx=sign*dy/len,ny=-sign*dx/len;
      ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(ny,nx));
      ctx.beginPath();ctx.moveTo(13,0);ctx.lineTo(36,0);ctx.moveTo(29,-6);ctx.lineTo(36,0);ctx.lineTo(29,6);
      ctx.lineWidth=6;ctx.strokeStyle='white';ctx.stroke();
      ctx.lineWidth=3;ctx.strokeStyle='#104d40';ctx.stroke();ctx.restore();
      const text=front.direction+' facing';
      const offset=50+Math.abs(nx)*(ctx.measureText(text).width/2+5);
      badge(text,x+nx*offset,y+ny*offset,0,true);
    }
    if (showArea && area && centre.visible && lines.every(e=>
      Math.abs((centre.x-e.x)*e.dy-(centre.y-e.y)*e.dx)/e.len>37))
      badge(area,centre.x,centre.y+24,0,true);
  }
  return {set,draw};
}
