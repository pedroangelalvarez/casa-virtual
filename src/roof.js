import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Planta N1 de los DWG 05.04, en metros. Traslaciones por centros de C1.
// Paños y encuentros aproximados, sin extrapolar a plantas superiores.
const blocks = [
  {
    offset: [-127.9208,-5.8237],
    // Ejes de vigas, ancho y peralte en centímetros.
    beams: [
      [124.6,1.69,128.83,1.69,35,35],[128.83,1.69,132.14,1.69,35,50],
      [124.21,3.55,131.68,4.79,20,40],[123.63,6.90,127.72,7.60,20,40],
      [123.12,9.86,127.21,10.56,20,40],[122.61,12.82,126.70,13.52,20,40],
      [122.03,16.11,129.92,17.47,20,40],[121.65,18.34,129.61,19.71,25,50],
      [124.6,1.69,124.21,3.55,20,30],[123.63,6.90,123.12,9.86,20,30],
      [122.61,12.82,122.03,16.11,20,30],[132.14,1.69,131.68,4.79,20,30],
      [128.66,1.69,128.25,4.25,30,40],[127.72,7.6,127.21,10.56,25,30],
      [126.7,13.52,126.09,16.81,30,30],[126.09,16.81,125.70,19.03,25,30],
      [128.87,1.86,128.87,2.84,15,20],[128.87,2.84,130.64,2.84,15,20],
      [130.64,2.84,130.4,4.61,15,20]
    ],
    panels:[
      [[124.68,1.86],[128.5,1.86],[128.1,4.1],[124.4,3.48]],
      [[128.8,2.91],[130.55,2.91],[130.33,4.47],[128.44,4.15]],
      [[124.28,3.67],[128.16,4.31],[127.65,7.49],[123.76,6.82]],
      [[123.67,7.01],[127.57,7.68],[127.12,10.44],[123.23,9.78]],
      [[123.2,9.98],[127.08,10.64],[126.63,13.4],[122.75,12.74]],
      [[122.66,12.93],[126.51,13.6],[125.99,16.69],[122.15,16.04]],
      [[124.75,16.69],[129.79,17.55],[129.5,19.61],[124.41,18.73]]
    ]
  },
  {
    offset:[92.287,-2.405],
    beams:[
      [-98.58,15.24,-90.71,16.6,20,40],[-99.11,18.03,-91.09,19.4,25,40],
      [-99.59,21.16,-91.54,22.55,20,40],[-100.09,24.21,-91.97,25.56,20,40],
      [-100.7,27.61,-92.49,29,20,40],[-101.55,32.17,-100.44,32.17,25,40],
      [-100.44,32.17,-92.67,30.65,25,40],
      [-98.58,15.24,-99.59,21.16,15,20],[-99.59,21.16,-100.09,24.21,25,35],
      [-100.09,24.21,-101.55,32.17,15,20],[-94.56,15.94,-97.25,31.49,25,35],
      [-90.71,16.6,-92.67,30.65,25,35],[-94.86,18.31,-91.12,18.94,20,20],
      [-95.13,19.98,-91.37,20.63,20,20],[-93.77,18.59,-94.03,20.07,20,20]
    ],
    panels:[
      [[-98.59,15.34],[-90.8,16.68],[-91.11,18.85],[-99.03,17.9]],
      [[-99.08,18.15],[-95.19,18.86],[-96.41,25.63],[-100.15,24.99]],
      [[-95.15,20.08],[-91.39,20.73],[-91.59,22.44],[-95.42,21.78]],
      [[-95.48,22.03],[-91.65,22.63],[-92.05,25.41],[-95.96,24.82]],
      [[-96,25.02],[-92.09,25.67],[-92.54,28.82],[-96.53,28.13]],
      [[-96.59,28.48],[-92.59,29.17],[-92.79,30.53],[-97.09,31.38]]
    ]
  }
];

function clip(poly,y,sign){
  const result=[];
  poly.forEach((p,i)=>{
    const q=poly[(i+1)%poly.length],a=(p.y-y)*sign>=0,b=(q.y-y)*sign>=0;
    if(a)result.push(p);
    if(a!==b)result.push(p.clone().lerp(q,(y-p.y)/(q.y-p.y)));
  });
  return result;
}

export function roof(){
  const parts={vigas:[],nervios:[],bloques:[],capa:[]};
  const top=2.65; // Altura libre de referencia 2.45 m del modelo + losa de 20 cm.
  for(const {offset:[dx,dy],beams,panels} of blocks){
    for(const [x,y,X,Y,w,h] of beams){
      parts.vigas.push(new T.BoxGeometry(Math.hypot(X-x,Y-y),h/100,w/100)
        .toNonIndexed().rotateY(Math.atan2(Y-y,X-x)).translate(dx+(X+x)/2,top-h/200,-dy-(Y+y)/2));
    }
    for(const [i,ring] of panels.entries()){
      const angle=(dx>0&&[1,5].includes(i)?Math.PI/2:0)+.1704;
      const origin=new T.Vector2();
      const p=ring.map(([x,y])=>new T.Vector2(x+dx,y+dy).rotateAround(origin,-angle));
      function slab(key,points,z,depth){
        if(points.length<3||Math.abs(T.ShapeUtils.area(points))<.0001)return;
        parts[key].push(new T.ExtrudeGeometry(new T.Shape(points),{depth,bevelEnabled:false})
          .rotateZ(angle).rotateX(-Math.PI/2).translate(0,z,0));
      }
      slab('capa',p,top-.05,.05);
      const ys=p.map(v=>v.y);
      for(let y=Math.min(...ys);y<Math.max(...ys);y+=.4){
        slab('nervios',clip(clip(p,y,1),y+.1,-1),top-.2,.15);
        slab('bloques',clip(clip(p,y+.102,1),y+.398,-1),top-.195,.14);
      }
    }
  }
  return Object.entries(parts).map(([name,geos])=>{
    const mesh=new T.Mesh(mergeGeometries(geos));
    mesh.name=name;
    geos.forEach(g=>g.dispose());
    return mesh;
  });
}
