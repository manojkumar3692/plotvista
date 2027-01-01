import * as T from 'three';

const ease=t=>T.MathUtils.smoothstep(t,0,1);

export function createVisit(scene,route,row) {
  const {points,scale,side,depth}=route;
  const path=points.map(([x,z])=>new T.Vector3(x,.065,z));
  const lengths=[0];
  for(let i=1;i<path.length;i++) lengths.push(lengths[i-1]+path[i].distanceTo(path[i-1]));
  const total=lengths.at(-1);
  function at(d) {
    d=T.MathUtils.clamp(d,0,total);
    let i=1;
    while(lengths[i]<d) i++;
    return path[i-1].clone().lerp(path[i],(d-lengths[i-1])/(lengths[i]-lengths[i-1]));
  }
  const car=new T.Group();
  car.scale.setScalar(scale);
  const cube=new T.BoxGeometry(), round=new T.SphereGeometry(.5,10,8);
  const tyre=new T.CylinderGeometry(.31,.31,.2,14);
  const materials=new Map();
  function part(parent,color,x,y,z,w,h,l,geo=cube) {
    if(!materials.has(color)) materials.set(color,new T.MeshStandardMaterial({color}));
    const mesh=new T.Mesh(geo,materials.get(color));
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,l);
    // The viewer caches sunlight shadows, so moving actors use contact shadows.
    parent.add(mesh);
    return mesh;
  }
  function joint(parent,x,y,z) {
    const g=new T.Group();
    g.position.set(x,y,z);
    parent.add(g);
    return g;
  }
  const paint=0xfff2cf, glass=0x214058, dark=0x202d34;
  const shadow=new T.MeshBasicMaterial({color:0x18251f,transparent:true,opacity:.32,depthWrite:false});
  function contact(parent,w,l) {
    const mesh=new T.Mesh(round,shadow);
    mesh.position.y=.012;
    mesh.scale.set(w,.016,l);
    parent.add(mesh);
  }
  contact(car,2.35,4.4);
  part(car,dark,0,.39,0,1.72,.27,3.72);
  part(car,paint,0,.73,0,1.68,.54,3.65);
  part(car,glass,0,1.25,-.19,1.48,.55,2.38);
  part(car,paint,0,1.56,-.19,1.54,.1,2.45);
  part(car,dark,0,.65,1.84,1,.26,.04);
  for(const s of [-1,1]) {
    part(car,0xfff8cc,s*.64,.82,1.84,.36,.17,.05);
    part(car,0xcc2718,s*.64,.8,-1.84,.36,.22,.05);
    part(car,paint,s*.75,1.25,-.18,.06,.55,.09);
    for(const z of [-1.19,1.19]) {
      part(car,dark,s*.79,.32,z,1,1,1,tyre).rotation.z=Math.PI/2;
      part(car,0xacb7b9,s*.9,.32,z,.56,.1,.56,tyre).rotation.z=Math.PI/2;
    }
  }
  const people=[.94,-.25].map((z,i)=>{
    const door=joint(car,side*.85,.5,z);
    part(door,paint,0,.23,-.53,.065,.52,1.06);
    part(door,glass,0,.74,-.53,.045,.49,1.06);
    part(door,dark,side*.04,.38,-.88,.04,.04,.18);
    const person=joint(car,0,0,z-.68);
    contact(person,.72,.56);
    const shirt=i?0xef993a:0x096c6c,skin=0xc88359;
    part(person,shirt,0,1.1,0,.44,.61,.27);
    part(person,skin,0,1.57,0,.34,.4,.34,round);
    part(person,dark,0,1.71,-.03,.36,.22,.36,round);
    const limbs=[-1,1].map(s=>{
      const leg=joint(person,s*.115,.83,0);
      part(leg,dark,0,-.38,0,.18,.76,.2);
      part(leg,0x392825,0,-.76,.04,.19,.13,.3);
      const arm=joint(person,s*.295,1.35,0);
      part(arm,shirt,0,-.17,0,.14,.36,.19);
      part(arm,skin,0,-.47,0,.12,.34,.14);
      return {leg,arm,s};
    });
    return {door,person,limbs};
  });
  scene.add(car);
  const target=new T.Vector3(row.anchor[0],.4,row.anchor[1]);
  const drive=T.MathUtils.clamp(total/17,4.5,7);
  const cameraHeading=new T.Vector3();
  let elapsed=0;
  function update(dt,eye,look) {
    elapsed+=dt;
    const t=elapsed-drive;
    const d=total*ease(elapsed/drive);
    car.position.copy(at(d));
    const forward=at(d+1.3*scale).sub(at(d-1.3*scale)).normalize();
    car.rotation.y=Math.atan2(forward.x,forward.z);
    people.forEach(({person,limbs,door},i)=>{
      const time=t-i*.22;
      door.rotation.y=-side*1.15*(ease(time/.58)-ease((time-1.62)/.56));
      const walk=ease((time-.52)/2.25);
      person.visible=time>.52;
      person.position.x=side*(.74+(depth-.84)*walk);
      person.position.z=(i?-1:.23)+(i?-.14:.5)*walk;
      person.scale.y=.64+.36*ease((time-.52)/.55);
      person.rotation.y=side*Math.PI/2;
      const gait=Math.sin(walk*5*Math.PI)*.46;
      for(const {leg,arm,s} of limbs) {
        leg.rotation.x=s*gait;
        arm.rotation.x=-s*gait-(i===0 && s===side ? 1.67*ease((time-2.4)/.6) : 0);
      }
    });
    const reveal=ease((t+.28)/3.55);
    const back=eye.aspect<.85?10:7;
    const heading=at(d+4*scale).sub(at(d-3*scale)).normalize();
    if(!cameraHeading.lengthSq()) cameraHeading.copy(forward);
    cameraHeading.lerp(heading,1-Math.exp(-7*dt)).normalize();
    const follow=car.position.clone().addScaledVector(cameraHeading,-back*scale);
    follow.y=6*scale;
    // Finish looking across the vehicle toward the frontage, keeping both visitors in frame.
    const across=new T.Vector3(-forward.z*side,0,forward.x*side);
    const end=car.position.clone().addScaledVector(across,back*scale).addScaledVector(forward,-4*scale);
    end.y=4.8*scale;
    eye.position.lerpVectors(follow,end,reveal);
    const focus=car.position.clone().lerp(target,Math.min(.54,4.2*scale/car.position.distanceTo(target)));
    look.copy(car.position).addScaledVector(cameraHeading,2.8*scale).lerp(focus,reveal);
    look.y=.8*scale;
    eye.lookAt(look);
    return t>=4.1;
  }
  return {update,dispose(){
    scene.remove(car);
    for(const g of [cube,round,tyre,shadow,...materials.values()]) g.dispose();
  }};
}
