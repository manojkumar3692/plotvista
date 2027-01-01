import { distance } from './site.cjs';
import { roadSides } from './frontage.js';

const offset = (p,d,n) => [p[0]+d[0]*n,p[1]+d[1]*n];

// Build lazily, in the same coordinates as the drawn roads. Distance from
// non-road pixels reserves room for the car even as it rotates at a bend.
export function roadGrid(plan) {
  let x=Infinity,z=Infinity,right=-Infinity,bottom=-Infinity;
  for (const [ring] of plan.roads) for (const [a,b] of ring) {
    x=Math.min(x,a); z=Math.min(z,b);
    right=Math.max(right,a); bottom=Math.max(bottom,b);
  }
  const step=Math.max(.35,(right-x)/1000,(bottom-z)/1000);
  x-=step*2; z-=step*2;
  const canvas=document.createElement('canvas');
  const w=canvas.width=Math.ceil((right-x)/step)+2;
  const h=canvas.height=Math.ceil((bottom-z)/step)+2;
  const ctx=canvas.getContext('2d');
  ctx.setTransform(1/step,0,0,1/step,-x/step,-z/step);
  function fill(shape) {
    ctx.beginPath();
    for (const ring of shape) {
      ring.forEach(([a,b],i)=>i ? ctx.lineTo(a,b) : ctx.moveTo(a,b));
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  plan.roads.forEach(fill);
  ctx.globalCompositeOperation='destination-out';
  plan.plots.forEach(row=>fill(row.shape));
  plan.parks.forEach(fill);
  const pixels=ctx.getImageData(0,0,w,h).data;
  const n=w*h, room=new Float32Array(n);
  for(let i=0;i<n;i++) if(pixels[4*i+3]>220) room[i]=Infinity;
  for(const sign of [1,-1]) {
    const a=sign*w;
    for(let i=sign===1?w:n-w-1;i>=w && i<n-w;i+=sign) {
      if(room[i]) room[i]=Math.min(room[i],1+Math.min(room[i-sign],room[i-a]),
        Math.SQRT2+Math.min(room[i-a-sign],room[i-a+sign]));
    }
  }
  function index([a,b]) {
    const u=Math.floor((a-x)/step),v=Math.floor((b-z)/step);
    return u>=0 && u<w && v>=0 && v<h ? v*w+u : -1;
  }
  const point=i=>[x+(i%w+.5)*step,z+(Math.floor(i/w)+.5)*step];
  function clear(p,q,min) {
    const count=Math.ceil(distance(p,q)*3/step)||1;
    for(let j=0;j<=count;j++) {
      const t=j/count;
      if(!(room[index([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t])]>=min)) return false;
    }
    return true;
  }
  return {w,n,step,room,index,point,clear};
}

export function routeTo(grid,plan,row,entrance,mainEdge,drives) {
  const {w,n,step,room,index,point,clear}=grid;
  const ring=row.shape[0];
  const sides=roadSides(row.shape,plan.roads,0);
  const edges=sides.flatMap(s=>s.edges);
  if(!edges.length) return null;
  const previous=new Int32Array(n),queue=new Int32Array(n);
  for(const scale of [1,.72,.5]) {
    const min=2.1*scale/step+1;
    let start=-1,best=Infinity;
    const gate=entrance || drives[0]?.[0];
    for(let i=0;i<n;i++) {
      if(room[i]<min) continue;
      const p=point(i);
      const d=gate ? distance(p,gate) : p[1];
      if(d>=best || (entrance && (d>5 || !clear(entrance,p,1)))) continue;
      best=d; start=i;
    }
    if(start<0) continue;
    previous.fill(-1);
    previous[start]=start;
    queue[0]=start;
    let tail=1;
    const moves=[1,-1,w,-w];
    for(let head=0;head<tail;head++) {
      const i=queue[head];
      for(const move of moves) {
        const j=i+move;
        if(previous[j]===-1 && room[j]>=min) {
          previous[j]=i;
          queue[tail++]=j;
        }
      }
    }
    // Finish parallel to a frontage with both passenger doors on the plot side.
    let result=null;
    best=Infinity;
    for(const edge of edges) {
      const a=ring[edge],b=ring[(edge+1)%ring.length],length=distance(a,b);
      if(length<3*scale) continue;
      const along=[(b[0]-a[0])/length,(b[1]-a[1])/length];
      const middle=offset(a,along,length/2);
      for(const sign of [1,-1]) {
        const normal=[along[1]*sign,-along[0]*sign];
        for(const depth of [3.6,3.1,2.7,4.2]) {
          const stop=offset(middle,normal,depth*scale);
          if(!clear(stop,offset(middle,normal,.45*scale),1)) continue;
          for(const dir of [1,-1]) {
            const approach=offset(stop,along,dir*3.6*scale);
            let i=index(approach);
            if(!(previous[i]>=0) || !clear(point(i),approach,min) || !clear(approach,stop,min)) continue;
            const path=[];
            while(i!==start) { path.push(point(i)); i=previous[i]; }
            path.push(point(start));
            const score=path.length*step+Math.abs(depth-3.6)+(mainEdge!=null && mainEdge!==edge ? 1e5 : 0);
            if(score>=best) continue;
            best=score;
            result={path:path.reverse(),approach,stop,scale,side:sign*dir,depth};
          }
        }
      }
    }
    if(!result) continue;
    const {path,approach,stop}=result;
    path.push(approach);
    const points=[path[0]];
    // Remove grid stair-steps only when the entire shortcut stays on the road.
    for(let i=0;i<path.length-1;) {
      let j=i+1;
      while(j+1<path.length && clear(path[i],path[j+1],min)) j++;
      if(distance(path[i],path[j])>.01) points.push(path[j]);
      i=j;
    }
    points.push(stop);
    return {...result,points};
  }
  return null;
}
