import * as T from 'three';

// The Blender export groups separate solids by material. Recover connected
// triangle sets without welding coincident faces of neighbouring elements.
function solids(mesh){
  const pos=mesh.geometry.attributes.position, ix=mesh.geometry.index.array;
  const parents=Array.from({length:pos.count},(_,i)=>i);
  const find=i=>parents[i]===i?i:parents[i]=find(parents[i]);
  for(let i=0;i<ix.length;i+=3){
    const a=find(ix[i]);
    parents[find(ix[i+1])]=a;
    parents[find(ix[i+2])]=a;
  }
  const groups=new Map();
  for(let i=0;i<pos.count;i++){
    const k=find(i);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(new T.Vector3().fromBufferAttribute(pos,i));
  }
  return [...groups.values()].map(points=>{
    const box=new T.Box3().setFromPoints(points);
    const base=points.filter(v=>v.y===box.min.y);
    return {base,lo:box.min.y,hi:box.max.y,center:box.getCenter(new T.Vector3())};
  });
}
export function inventory(root){
  const list=[];
  function add(part,block,name,kind){
    const {base,lo,hi}=part;
    const anchor=base.reduce((a,b)=>a.z>b.z?a:b);
    const lengths=base.map(v=>v.distanceTo(anchor)).sort((a,b)=>a-b);
    const section=base.length===4?lengths.slice(1,3).map(v=>v.toFixed(2)).join(' × ')+' m':'Contorno irregular';
    list.push({...part,anchor,block,name,kind,section,height:hi-lo});
  }
  solids(root.getObjectByName('zapatas')).forEach((part,i)=>{
    const b1=i===8;
    add(part,b1?1:2,b1?'Zapata continua':('Cimiento · '+(i<8?i+1:i)),'Cimentación');
  });
  const b2='C1 C1 C1 PL-01 C1 C2 C2 C1 C1 C5 PL-02 PL-03 C2 C4 C2 C2 C2 C2'.split(' ');
  const b1='C1 C1 C1 C1 C1 C2 C3 C3 C3 C3 C3 C3 C3 C3 C3 PL-01 PL-02 PL-03'.split(' ');
  let j=0;
  const parts=solids(root.getObjectByName('contornos'));
  for(const part of parts){
    if(part.hi===0)continue;
    const split=part.lo===0;
    if(split){
      const lower=parts.find(p=>p.hi===0&&Math.hypot(p.center.x-part.center.x,p.center.z-part.center.z)<.001);
      if(lower)part.lo=lower.lo;
    }
    const code=split?b2[j]:b1[j-b2.length];
    const kind=code?.startsWith('PL')?'Placa':code?'Columna':part.hi<0?'Viga':'Muro';
    const block=split?2:1;
    const n=list.filter(v=>v.block===block&&v.kind===kind).length+1;
    add(part,block,kind+' '+n+(code?' · '+code:''),kind);
    j++;
  }
  return list.sort((a,b)=>a.block-b.block||a.kind.localeCompare(b.kind,'es'));
}

// Query the solid under the column axis, independently of layer visibility.
export function columnLevels(root,items){
  const mesh=root.getObjectByName('zapatas');
  const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
  const slab=root.getObjectByName('capa').geometry;
  slab.computeBoundingBox();
  return items.filter(i=>i.kind==='Columna').map(item=>{
    ray.ray.origin.copy(item.center).setY(1);
    const hits=ray.intersectObject(mesh,false);
    const levels=hits.map(h=>h.point.y);
    const valid=levels.length>=2&&levels[0]-levels.at(-1)>.01;
    return {...item,roof:slab.boundingBox.max.y,
      crown:valid?levels[0]:null,bottom:valid?levels.at(-1):null};
  });
}

// Pair the outermost visible columns with the four corners of the viewport.
export function corners(columns,camera,w,h,active){
  const project=(item,y)=>{
    const v=item.center.clone().setY(y).project(camera);
    return [(v.x+1)*w/2,(1-v.y)*h/2];
  };
  const pool=columns.filter(c=>!active.startsWith('Bloque')||active==='Bloque '+c.block)
    .map(c=>({...c,top:project(c,c.hi),foot:project(c,c.lo),end:project(c,c.bottom??c.lo)}))
    .filter(({top:[x,y]})=>x>=0&&x<=w&&y>=0&&y<=h);
  const cards=[];
  for(const [right,lower] of [[false,false],[true,true],[true,false],[false,true]]){
    if(!pool.length)break;
    const distance=({top:[x,y]})=>Math.hypot(x-(right?w:0),y-(lower?h:0));
    pool.sort((a,b)=>distance(a)-distance(b));
    cards.push({...pool.shift(),right,lower});
  }
  return cards;
}
