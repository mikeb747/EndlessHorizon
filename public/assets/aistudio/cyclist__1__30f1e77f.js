/*CYCLIST*/
function createCyclist(THREE){
  const V=(x,y,z)=>new THREE.Vector3(x,y,z), up=V(0,1,0), mats={};
  const mat=c=>mats[c]||(mats[c]=new THREE.MeshStandardMaterial({color:c,roughness:.85,flatShading:true}));
  const ORANGE=0xf4500f,NAVY=0x2b3350,SKIN=0xe8955f,WHITE=0xf2f2ee,BLACK=0x17181c,FRAME=0xf2f2ee;
  const root=new THREE.Group(), lean=new THREE.Group(), front=new THREE.Group();
  root.add(lean);
  const add=(g,c,p,parent=lean)=>{const m=new THREE.Mesh(g,mat(c));if(p)m.position.copy(p);parent.add(m);return m;};
  // tapered tube: radius r0 at a, r1 at b
  const dir=new THREE.Vector3();
  const place=(m,a,b)=>{dir.subVectors(b,a);const l=dir.length();m.position.addVectors(a,b).multiplyScalar(.5);
    m.quaternion.setFromUnitVectors(up,dir.divideScalar(l));m.scale.y=l;};
  const tube=(a,b,r0,r1,c,parent,seg=6)=>{const m=add(new THREE.CylinderGeometry(r1,r0,1,seg),c,null,parent);place(m,a,b);return m;};
  const ball=(p,r,c,sx=1,sy=1,sz=1,parent)=>{const m=add(new THREE.IcosahedronGeometry(r,1),c,p,parent);m.scale.set(sx,sy,sz);return m;};
  const box=(w,h,d,c,p,parent)=>add(new THREE.BoxGeometry(w,h,d),c,p,parent);

  const smooth=c=>mats['s'+c]||(mats['s'+c]=new THREE.MeshStandardMaterial({color:c,roughness:.85}));
  // shaped tube of unit length. rings: [t 0..1, width radius, depth radius, depth offset]
  const loft=(rings,n,c,shape=()=>1)=>{
    const pos=[],idx=[];
    rings.forEach(([t,rx,rz,oz=0])=>{for(let j=0;j<n;j++){const a=j/n*Math.PI*2,k=shape(a,t);
      pos.push(Math.sin(a)*rx*k,t-.5,Math.cos(a)*rz*k+oz);}});
    for(let i=0;i<rings.length-1;i++)for(let j=0;j<n;j++){
      const a=i*n+j,b=i*n+(j+1)%n;idx.push(a,b,a+n,b,b+n,a+n);}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setIndex(idx);g.computeVertexNormals();
    const m=new THREE.Mesh(g,smooth(c));lean.add(m);return m;};
  const bump=(x,w)=>Math.exp(-x*x/(w*w));

  // wheels
  const wheel=(parent,p)=>{const w=new THREE.Group();w.position.copy(p);parent.add(w);
    const ring=(r,t,c)=>{add(new THREE.TorusGeometry(r,t,5,24),c,null,w).rotation.y=Math.PI/2;};
    ring(.322,.018,BLACK);
    const rim=add(new THREE.LatheGeometry([[.246,0],[.27,-.014],[.312,-.017],[.312,.017],[.27,.014],[.246,0]].map(q=>new THREE.Vector2(...q)),36),BLACK,null,w);
    rim.material=mats.rim||(mats.rim=new THREE.MeshStandardMaterial({color:0x0b0c0f,roughness:.45,side:THREE.DoubleSide}));rim.rotation.z=Math.PI/2;
    for(let i=0;i<8;i++){const a=i*Math.PI/4;tube(V(0,0,0),V(0,Math.sin(a)*.25,Math.cos(a)*.25),.004,.004,0x555a63,w,3);}
    tube(V(-.05,0,0),V(.05,0,0),.022,.022,BLACK,w);return w;};
  const rearW=wheel(lean,V(0,.34,.5));
  // cassette: six toothed cogs on the drive side
  [.078,.069,.06,.051,.043,.035].forEach((r,i)=>{
    const g=new THREE.CylinderGeometry(r,r,.004,28), p=g.attributes.position;
    for(let j=0;j<p.count;j++){const x=p.getX(j),z=p.getZ(j);
      if(Math.hypot(x,z)>.001&&Math.round(Math.atan2(x,z)/(Math.PI/14))&1){p.setX(j,x*.9);p.setZ(j,z*.9);}}
    g.computeVertexNormals();
    add(g,i%2?0x777d86:0xb8bec6,V(.028+i*.0056,0,0),rearW).rotation.z=Math.PI/2;
  });
  // steering pivot sits on the head tube
  const pivot=V(0,.78,-.33);front.position.copy(pivot);lean.add(front);
  const F=(x,y,z)=>V(x,y,z).sub(pivot);
  const frontW=wheel(front,F(0,.34,-.5));
  for(const s of[-1,1]){
    tube(F(s*.045,.34,-.5),F(s*.03,.68,-.36),.014,.022,FRAME,front);
    tube(F(s*.02,.9,-.41),F(s*.2,.9,-.43),.017,.017,BLACK,front);
    tube(F(s*.2,.9,-.43),F(s*.2,.89,-.53),.018,.018,BLACK,front);
    tube(F(s*.2,.89,-.53),F(s*.2,.78,-.49),.018,.018,BLACK,front);
    box(.035,.07,.05,BLACK,F(s*.2,.925,-.52),front);
  }
  tube(F(0,.68,-.36),F(0,.9,-.41),.025,.025,FRAME,front);
  // frame
  const bb=V(0,.29,.08), seat=V(0,.78,.21), head=V(0,.8,-.34);
  tube(bb,seat,.028,.024,FRAME);tube(bb,V(0,.7,-.35),.038,.032,FRAME,lean,12);
  tube(seat,head,.022,.024,FRAME);tube(seat,V(0,.93,.25),.018,.018,BLACK);
  for(const s of[-1,1]){tube(bb,V(s*.06,.34,.5),.018,.012,FRAME);tube(V(0,.72,.2),V(s*.06,.34,.5),.012,.01,FRAME);}
  box(.012,.09,.012,ORANGE,V(0,.86,.253));
  ball(V(0,.93,.25),.07,BLACK,1.05,.3,1.9);
  const ringM=add(new THREE.TorusGeometry(.095,.012,4,20),BLACK,V(.055,.29,.08));ringM.rotation.y=Math.PI/2;
  tube(V(.055,.385,.08),V(.055,.39,.5),.005,.005,BLACK,lean,3);
  tube(V(.055,.195,.08),V(.055,.27,.5),.005,.005,BLACK,lean,3);

  // torso
  const hip=V(0,1.02,.2), chest=V(0,1.25,-.2);
  // back: spine groove and shoulder blades (+z of the loft faces backwards)
  const torso=loft([[0,.15,.1],[.14,.138,.094],[.28,.132,.09],[.42,.142,.095],[.56,.162,.104],[.68,.185,.112],
    [.8,.208,.115],[.92,.22,.11],[1.02,.2,.096],[1.1,.13,.072],[1.15,.06,.05]],24,ORANGE,
    (a,t)=>{const x=Math.atan2(Math.sin(a),Math.cos(a));
      return 1-.09*bump(x,.22)*(t<1?1:0)+.11*(bump(x-.75,.35)+bump(x+.75,.35))*bump(t-.8,.16);});
  place(torso,hip,chest);
  const pelvis=add(new THREE.IcosahedronGeometry(.148,3),NAVY,V(0,1.015,.212));pelvis.material=smooth(NAVY);pelvis.scale.set(.98,.66,.86);pelvis.rotation.x=-.5;
  // reflective tabs, laid on the back
  const spine=chest.clone().sub(hip), out=V(0,-spine.z,spine.y).normalize();
  for(const [t,r,flip] of [[.8,.119,1]]){
    const m=add(new THREE.ConeGeometry(.032,.048,3),0xd8dde2,hip.clone().addScaledVector(spine,t).addScaledVector(out,r));
    m.quaternion.setFromUnitVectors(V(0,0,1),out);m.scale.z=.1;if(flip)m.rotateZ(Math.PI);}
  // arrow on the top of the bib shorts
  {pelvis.updateMatrix();const n=V(0,.48,.88).normalize();
   const m=add(new THREE.ConeGeometry(.03,.044,3),0xd8dde2,V(0,0,.149).applyMatrix4(pelvis.matrix).addScaledVector(n,.003));
   m.quaternion.setFromUnitVectors(V(0,0,1),n);m.scale.z=.1;}

  // arms: elbows bent and slightly out
  for(const s of[-1,1]){
    const sh=V(s*.195,1.25,-.215), el=V(s*.265,1.04,-.3), ha=V(s*.2,.945,-.5), mid=sh.clone().lerp(el,.76);
    // one continuous sleeve, so there is no seam to open up
    {const c=[V(s*.11,1.262,-.205),...[.08,.22,.36,.5,.64,.76].map(t=>sh.clone().lerp(el,t))];
     const rad=[.04,.06,.07,.066,.06,.056,.053], n=22, pos=[], idx=[];
     let prev=up; const q=new THREE.Quaternion();
     // carry each ring's orientation forward so the sleeve doesn't twist
     c.forEach((p,i)=>{const t=c[Math.min(i+1,c.length-1)].clone().sub(c[Math.max(i-1,0)]).normalize();
       q.premultiply(new THREE.Quaternion().setFromUnitVectors(prev,t));prev=t;
       for(let k=0;k<n;k++){const a=k/n*Math.PI*2,v=V(Math.sin(a)*rad[i],0,Math.cos(a)*rad[i]).applyQuaternion(q).add(p);pos.push(v.x,v.y,v.z);}});
     for(let i=0;i<c.length-1;i++)for(let k=0;k<n;k++){const a=i*n+k,b=i*n+(k+1)%n;idx.push(a,b,a+n,b,b+n,a+n);}
     const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(idx);g.computeVertexNormals();
     add(g,ORANGE).material=smooth(ORANGE);}
    place(loft([[0,.047,.047],[.4,.049,.05],[.75,.044,.044],[1,.041,.041]],22,SKIN),sh.clone().lerp(el,.66),el);
    add(new THREE.IcosahedronGeometry(.042,2),SKIN,el).material=smooth(SKIN);
    place(loft([[0,.041,.041],[.22,.05,.047],[.45,.045,.041],[.72,.033,.03],[1,.027,.025]],22,SKIN),el,ha);
    ball(ha,.04,BLACK,1,.9,1.3);
  }
  // neck flaring into the upper back
  place(loft([[0,.1,.07],[.18,.076,.064],[.4,.057,.056],[.7,.05,.052],[1,.047,.05]],24,SKIN),V(0,1.255,-.195),V(0,1.385,-.31));
  ball(V(0,1.405,-.345),.09,SKIN);
  ball(V(0,1.405,-.315),.078,0x3a241a);
  // helmet: long shell with vent channels and a rear exhaust
  {const g=new THREE.SphereGeometry(1,32,14,0,Math.PI*2,0,Math.PI*.56).toNonIndexed(), p=g.attributes.position, col=[];
   for(let i=0;i<p.count;i+=3){
     let cy=0;for(let j=i;j<i+3;j++)cy+=p.getY(j)/3;
     const c=new THREE.Color(cy<-.05?BLACK:WHITE);for(let j=0;j<3;j++)col.push(c.r,c.g,c.b);}
   for(let i=0;i<p.count;i++){const z=p.getZ(i),y=p.getY(i);
     p.setXYZ(i,p.getX(i)*.112*(1-.12*Math.max(0,z)),y*.105*(1-.15*Math.max(0,z)),z*(z>0?.158:.135));}
   g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.computeVertexNormals();
   const h=new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.5,flatShading:true,side:THREE.DoubleSide}));
   h.position.set(0,1.45,-.345);h.rotation.x=.12;lean.add(h);
   // ribbon following the shell from z0 to z1 at constant x
   const strip=(x,w,z0,z1,c)=>{const pos=[],idx=[],n=14;
     for(let i=0;i<=n;i++){const z=z0+(z1-z0)*i/n;
       for(const dx of[-w/2,w/2]){const X=x+dx,y=Math.sqrt(Math.max(0,1-X*X-z*z)),t=Math.max(0,z);
         pos.push(X*.112*(1-.12*t)*1.025,y*.105*(1-.15*t)*1.025,z*(z>0?.158:.135)*1.025);}
       if(i<n){const a=i*2;idx.push(a,a+2,a+1,a+1,a+2,a+3);}}
     const sg=new THREE.BufferGeometry();sg.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));sg.setIndex(idx);sg.computeVertexNormals();
     const m=add(sg,c,null,h);m.material=mats['v'+c]||(mats['v'+c]=new THREE.MeshStandardMaterial({color:c,roughness:.7,side:THREE.DoubleSide}));};
   for(const x of[-.62,-.25,.25,.62])strip(x,.11,-.6,.72,BLACK);
   strip(0,.3,.82,.95,ORANGE);}
  for(const s of[-1,1])tube(V(s*.095,1.45,-.32),V(s*.055,1.34,-.37),.006,.006,BLACK,lean,4);

  // legs
  const unit=(r0,r1,c)=>add(new THREE.CylinderGeometry(r1,r0,1,12),c);
  const legs=[-1,1].map(s=>({s,
    short:loft([[0,.03,.03],[.07,.07,.07],[.18,.093,.097],[.35,.094,.096],[.6,.08,.082],[.85,.07,.07],[1,.066,.066]],16,NAVY),thigh:unit(.064,.05,SKIN),knee:ball(V(0,0,0),.052,SKIN),
    calf:loft([[0,.05,.05],[.1,.056,.058,-.006],[.22,.064,.07,-.014],[.34,.068,.074,-.018],[.46,.065,.069,-.016],
      [.58,.055,.056,-.009],[.72,.045,.046,-.003],[.86,.039,.04],[1,.038,.038]],20,SKIN,
      (a,t)=>1-.14*bump(Math.atan2(-Math.sin(a),-Math.cos(a)),.25)*bump(t-.36,.2)),sock:loft([[0,.047,.05],[.1,.047,.05],[.45,.04,.043],[.75,.034,.036],[1,.037,.042]],24,WHITE),
    band:loft([[0,.0495,.0525],[1,.047,.05]],24,ORANGE),
    shoe:loft([[0,.003,.003],[.02,.029,.032],[.1,.043,.048],[.3,.047,.05],[.55,.046,.036],[.8,.043,.026],[.95,.03,.018],[1,.003,.003]],24,WHITE),
    sole:box(.078,.014,.235,BLACK,V(0,0,0)),tab:box(.022,.045,.012,ORANGE,V(0,0,0)),pedal:box(.09,.02,.08,BLACK,V(0,0,0)),crank:unit(.014,.014,BLACK)}));
  // merge everything that never moves within its group into one mesh
  const baked=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.75,side:THREE.DoubleSide});
  const moving=new Set(legs.flatMap(L=>Object.values(L).filter(v=>v.isMesh)));
  function merge(group){
    group.updateMatrixWorld(true);
    const inv=group.matrixWorld.clone().invert(), pos=[], nor=[], col=[], done=[];
    (function walk(o){for(const c of o.children){
      if(c.isGroup||moving.has(c))continue;
      if(c.isMesh){
        const g=c.geometry.index?c.geometry.toNonIndexed():c.geometry.clone();
        if(c.material.flatShading)g.computeVertexNormals();
        g.applyMatrix4(inv.clone().multiply(c.matrixWorld));
        const P=g.attributes.position,N=g.attributes.normal,C=g.attributes.color,k=c.material.color;
        for(let i=0;i<P.count;i++){pos.push(P.getX(i),P.getY(i),P.getZ(i));nor.push(N.getX(i),N.getY(i),N.getZ(i));
          if(C)col.push(C.getX(i),C.getY(i),C.getZ(i));else col.push(k.r,k.g,k.b);}
        g.dispose();done.push(c);
      }
      walk(c);
    }})(group);
    for(const m of done){m.parent.remove(m);m.geometry.dispose();}
    const g=new THREE.BufferGeometry();
    for(const [n,a] of [['position',pos],['normal',nor],['color',col]])g.setAttribute(n,new THREE.Float32BufferAttribute(a,3));
    group.add(new THREE.Mesh(g,baked));
  }
  [rearW,frontW,front,lean].forEach(merge);

  // scratch vectors, reused every frame
  const pedal=V(0,0,0),ankle=V(0,0,0),h=V(0,0,0),u=V(0,0,0),n=V(0,0,0),knee=V(0,0,0),hem=V(0,0,0),top=V(0,0,0),p=V(0,0,0),q=V(0,0,0);
  let angle=0;
  function pose(){
    for(const L of legs){
      const a=angle+(L.s>0?0:Math.PI);
      pedal.set(L.s*.13,bb.y-Math.sin(a)*.165,bb.z-Math.cos(a)*.165);
      ankle.set(pedal.x,pedal.y+.11,pedal.z+.06);h.set(L.s*.095,1.0,.2);
      // two-bone IK, knee bends forward
      u.subVectors(ankle,h);const D=Math.min(u.length(),.899);u.normalize();
      const t=(.46*.46-.44*.44+D*D)/(2*D), k=Math.sqrt(Math.max(0,.46*.46-t*t));
      n.set(0,u.z,-u.y);if(n.z>0)n.negate();n.normalize();
      knee.copy(h).addScaledVector(u,t).addScaledVector(n,k);
      hem.copy(h).lerp(knee,.75);top.copy(knee).lerp(ankle,.52);
      p.subVectors(knee,h).normalize().multiplyScalar(-.045).add(h);
      place(L.short,p,hem);place(L.thigh,hem,knee);L.knee.position.copy(knee);
      place(L.calf,knee,top);
      p.subVectors(ankle,top).normalize().multiplyScalar(.055).add(ankle);place(L.sock,top,p);
      p.copy(top).lerp(ankle,.09);q.copy(top).lerp(ankle,.19);place(L.band,p,q);
      p.set(pedal.x,pedal.y+.066,pedal.z+.11);q.set(pedal.x,pedal.y+.04,pedal.z-.13);place(L.shoe,p,q);
      L.sole.position.set(pedal.x,pedal.y+.018,pedal.z-.012);L.tab.position.set(pedal.x,pedal.y+.078,pedal.z+.112);
      L.pedal.position.copy(pedal);
      p.set(L.s*.07,bb.y,bb.z);q.set(L.s*.07,pedal.y,pedal.z);place(L.crank,p,q);
    }
  }
  pose();
  return {
    object:root,
    // dt seconds, cadence rpm, turn -1 (left) to 1 (right), speed m/s
    update(dt,cadence,turn,speed){
      angle+=dt*cadence/60*Math.PI*2;
      root.rotation.y=-turn*Math.PI/9;       // 20 degrees
      lean.rotation.z=-turn*.2;
      front.rotation.y=-turn*.12;
      rearW.rotation.x-=speed/.34*dt;frontW.rotation.x-=speed/.34*dt;
      pose();
    }
  };
}
/*END*/
export { createCyclist };
