<script>
  import { onMount } from 'svelte';
  import * as T from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

  import { roof } from './roof.js';
  import { inventory, columnLevels, corners } from './inspection.js';
  let labels=[], columns=[], width=0, height=0;
  const metres=n=>n.toFixed(2).replace('.',',')+' m';
  let items=[], selected=null, focusPart=()=>{}, tag, measured='';
  const level=v=>(v>0?'+':'')+v.toFixed(2);
  function inspect(item){
    open=false;selected=item;measured='';
    focusPart(item);
  }
  let open=false, toggle;
  const layers = ['Cimientos','Acero','Estribos','Concreto','Falso piso','Cisterna','Cotas','Vigas','Nervios','Aligerantes','Compresión'];
  const views = ['General','Planta','Bloque 1','Bloque 2','Cisterna','Z1'];
  // Each group uses its own material so concrete can be hidden independently.
  const styles = {
    zapatas:[0,0x97b5c9], solado:[0,0x435c73], acero:[1,0xff8847],
    estribos:[2,0x40d5df], contornos:[3,0xbdd8e6,.19], losa11:[4,0xa8cfde,.12],
    vigas:[7,0xc8dbea], nervios:[8,0xd0dce2], bloques:[9,0xcf804f], capa:[10,0xdcebf5,.8],
    cisterna:[5,0x58b7bf,.32], cisternaAcero:[5,0xff9859],
    cotas:[6,0xffdf91], revision:[-1,0xff2929]
  };
  let host, status='Cargando estructura…', active='General', visible=layers.map((_,i)=>i!==6&&i!==10);
  let setView=()=>{}, refresh=()=>{};
  onMount(()=>{
    let renderer;
    try {renderer=new T.WebGLRenderer({antialias:true,alpha:true});}
    catch {status='Se necesita WebGL 2 para mostrar el modelo.'; return;}
    const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.01,350);
    renderer.setPixelRatio(Math.min(2,devicePixelRatio));
    host.appendChild(renderer.domElement);
    const controls=new OrbitControls(camera,renderer.domElement);
    controls.minZoom=.005; controls.maxZoom=150; controls.screenSpacePanning=true;
    const sun=new T.DirectionalLight(0xfff1dd,2.1); sun.position.set(7,15,6);
    scene.add(sun,new T.HemisphereLight(0xffffff,0x9ab2cf,1.85));
    let model, dead=false, frame=0;
    let guide;
    function positionTag(){
      if(!selected||!tag)return;
      const a=selected.anchor.clone();
      a.y=(selected.hi+selected.lo)/2;
      a.project(camera);
      tag.style.left=(a.x+1)*50+'%';
      tag.style.top=(1-a.y)*50+'%';
    }
    const draw=()=>{if(!frame&&!dead) frame=requestAnimationFrame(()=>{frame=0;renderer.render(scene,camera);positionTag();
      labels=visible[6]&&!selected&&!['Cisterna','Z1'].includes(active)
        ?corners(columns,camera,width,height,active):[];
    });};
    controls.addEventListener('change',draw);
    refresh=()=>{
      model?.children.forEach(o=>{const i=styles[o.name]?.[0];
        const detail=active==='Z1'||active==='Cisterna';
        o.visible=i<0||(visible[i]&&(!detail||i<4||i===5||i===6));});
      draw();
    };
    const resize=()=>{
      const w=host.clientWidth,h=host.clientHeight;
      if(!w||!h)return;
      width=w;height=h;renderer.setSize(w,h,false);
      camera.left=-w/h;camera.right=w/h;camera.updateProjectionMatrix();draw();
    };
    setView=(name)=>{
      if(guide){scene.remove(guide);dispose(guide);guide=null;}
      selected=null;active=name;refresh();
      const wide=host.clientWidth>host.clientHeight;
      const top=name==='Planta'||name==='Z1';
      const dir=top?(wide&&name==='Planta'?[.00001,1,0]:[0,1,.00001]):wide?[1,.83,.46]:[.38,.78,.67];
      const bounds={
        'General':[-2.5,0,-13,wide?38:25,wide?21:38], 'Planta':[-2.5,0,-13,wide?40:17,wide?18:40],
        'Bloque 1':[-1,0,-5,23,15],'Bloque 2':[-4,0,-21,23,15],
        'Cisterna':[-1.8,-1,.95,5.7,5.5], 'Z1':[3.2,0,2.5,4.3,4.3]
      };
      const [x,y,z,width,height]=bounds[name];
      controls.target.set(x,y,z);
      camera.up.set(0,1,0);
      camera.position.copy(controls.target).addScaledVector(new T.Vector3(...dir).normalize(),70);
      camera.zoom=1.8/Math.max(width/camera.right,height);
      camera.updateProjectionMatrix();controls.update();draw();
    };
    focusPart=item=>{
      if(guide){scene.remove(guide);dispose(guide);guide=null;}
      if(!item){setView(active);return;}
      model.children.forEach(o=>o.visible=['zapatas','solado','contornos','acero','estribos'].includes(o.name));
      const {anchor,lo,hi,base}=item;
      const pts=[];
      for(const v of base){
        const low=v.clone().setY(lo),high=v.clone().setY(hi);
        pts.push(low,high);
        if(v===anchor)for(const point of [low,high])
          pts.push(point.clone().setX(point.x-.18),point.clone().setX(point.x+.18));
      }
      guide=new T.LineSegments(new T.BufferGeometry().setFromPoints(pts),
        new T.LineBasicMaterial({color:0xffd15b,transparent:true,depthTest:false,depthWrite:false}));
      if(base.length===4){
        const ring=base.slice().sort((a,b)=>Math.atan2(a.z-item.center.z,a.x-item.center.x)-Math.atan2(b.z-item.center.z,b.x-item.center.x));
        const faces=[];
        ring.forEach((a,i)=>{
          const b=ring[(i+1)%4];
          for(const [v,y] of [[a,lo],[b,lo],[b,hi],[a,lo],[b,hi],[a,hi]])faces.push(v.x,y,v.z);
        });
        const geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.Float32BufferAttribute(faces,3));
        const glow=new T.Mesh(geometry,new T.MeshBasicMaterial({side:T.DoubleSide,color:0xffbe30,transparent:true,opacity:.22,depthTest:false,depthWrite:false}));
        glow.renderOrder=19;guide.add(glow);
      }
      guide.renderOrder=20;scene.add(guide);
      const narrow=host.clientWidth<850;
      const size=Math.max(5.7,7/camera.right);
      camera.zoom=1.65/size;
      controls.target.copy(anchor).setY((hi+lo)/2);
      const dir=new T.Vector3(.55,.36,1).normalize();
      const right=new T.Vector3().crossVectors(camera.up,dir).normalize();
      const up=new T.Vector3().crossVectors(dir,right);
      controls.target.addScaledVector(narrow?up:right,-(narrow?1.38:2.1));
      camera.position.copy(controls.target).addScaledVector(dir,70);
      camera.updateProjectionMatrix();controls.update();draw();
    };
    const observer=new ResizeObserver(()=>{resize();if(selected)focusPart(selected);else setView(active);});
    observer.observe(host);resize();setView(active);
    function dispose(root){root?.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}
    new GLTFLoader().load('/models/estructura.glb',({scene:root})=>{
      if(dead){dispose(root);return;}
      model=root;items=inventory(root);
      root.add(...roof());
      for(const o of model.children){
        // Retire the earlier ground-level slab infill and reuse its footprint.
        if(!styles[o.name]){o.visible=false;continue;}
        if(o.name==='losa11'){o.scale.y=2;o.position.y=.1;}
        const [,color,opacity=1]=styles[o.name];
        const mark=['revision','cotas'].includes(o.name);
        const Material=mark?T.MeshBasicMaterial:T.MeshStandardMaterial;
        o.material=new Material({color,side:T.DoubleSide,transparent:mark||opacity<1,opacity,
          depthTest:!mark,depthWrite:!mark&&opacity===1});
        if(['contornos','zapatas','vigas','cisterna'].includes(o.name)){
          const edges=new T.LineSegments(new T.EdgesGeometry(o.geometry,28),
            new T.LineBasicMaterial({color:opacity<1?0xbce2f6:0x22394d,transparent:true,opacity:.52,depthWrite:false}));
          o.add(edges);
        }
        if(mark)o.renderOrder=o.name==='revision'?11:10;
      }
      columns=columnLevels(root,items);scene.add(model);status='';refresh();
    },undefined,()=>{status='No se pudo cargar estructura.glb. Recarga la página.';});
    return ()=>{dead=true;observer.disconnect();cancelAnimationFrame(frame);controls.dispose();dispose(guide);dispose(model);renderer.dispose();renderer.domElement.remove();};
  });
</script>
<svelte:head><title>Estructura · Casa virtual</title></svelte:head>
<svelte:window onkeydown={e=>{if(open&&e.key==='Escape'){open=false;toggle.focus();}}}
  />
<main>
  <div class="stage" bind:this={host} onpointerdowncapture={()=>open=false}></div>
  <header><p>CASA VIRTUAL &nbsp; / &nbsp; N1</p><h1>Estructura</h1>
    <span>{selected?'B'+selected.block+' · '+selected.name:labels.length?'Modelo · Cara superior de losa +2,65 m':active+' · Techo referencial'}</span>
  </header>
  {#if labels.length}
    <svg class="leaders" aria-hidden="true" width="100%" height="100%">
      {#each labels as c}
        <line x1={c.right?width-90:90} y1={c.lower?height-104:135} x2={c.top[0]} y2={c.top[1]} stroke="#ffdc81" stroke-dasharray="4 3"/>
        <line x1={c.top[0]} y1={c.top[1]} x2={c.foot[0]} y2={c.foot[1]} stroke="#ffdc81" stroke-width="2"/>
        <line x1={c.foot[0]} y1={c.foot[1]} x2={c.end[0]} y2={c.end[1]} stroke="#79e8dd" stroke-width="2"/>
        {#each [c.end,c.foot,c.top] as point}
          <circle cx={point[0]} cy={point[1]} r="3" stroke="#152536" fill="#ffdc81"/>
        {/each}
      {/each}
    </svg>
    {#each labels as c}
      <button class="corner" class:right={c.right} class:lower={c.lower} onclick={()=>inspect(items.find(v=>v.block===c.block&&v.name===c.name))}>
        <b>B{c.block} · {c.name}</b>
        <div>Altura <em>{metres(c.height)}</em></div>
        {#if c.crown!==null}
          <div>Losa → corona <em>{metres(c.roof-c.crown)}</em></div>
          <div>Losa → fondo <em>{metres(c.roof-c.bottom)}</em></div>
        {:else}Zapata por verificar{/if}
      </button>
    {/each}
  {/if}
  {#if status}<div role="status">{status}</div>{/if}
  <div class="menu">
    <button class="toggle" bind:this={toggle} aria-label="Configuración" aria-expanded={open} aria-controls="settings" onclick={()=>{if(selected)inspect(null);open=!open;}}>
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d={open?'M5 5L19 19M5 19L19 5':'M3 5H21M3 12H21M3 19H21'} stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    </button>
    <section id="settings" hidden={!open}>
      <button class="audit" disabled={!items.length} onclick={()=>inspect(items[active==='Bloque 2'?items.findIndex(v=>v.block===2):0])}>↕ Control de obra</button>
      <p>VISTAS</p>
      <nav>{#each views as view}
        <button aria-pressed={active===view} onclick={()=>{setView(view);open=false;toggle.focus();}}>{view}</button>
      {/each}</nav>
      <p>CAPAS</p>
      {#if active==='Z1'||active==='Cisterna'}<small>Piso y techo ocultos en esta vista.</small>{/if}
      <div class="layers">{#each layers as name,i}
        <button disabled={(active==='Z1'||active==='Cisterna')&&(i===4||i>=7)} aria-pressed={visible[i]} onclick={()=>{visible[i]=!visible[i];refresh();}}>{name}</button>
      {/each}</div>
      <button class="reset" onclick={()=>{visible=layers.map((_,i)=>i!==6&&i!==10);setView('General');open=false;toggle.focus();}}>↺ Restablecer vista y capas</button>
    </section>
  </div>
  {#if selected}
    <div class="tag" bind:this={tag}>↕ {selected.height.toFixed(2)} m</div>
    <aside>
      <div class="row"><p>CONTROL · MODELO 3D</p><button aria-label="Cerrar control" onclick={()=>inspect(null)}>✕</button></div>
      <select aria-label="Elemento" value={items.indexOf(selected)} onchange={e=>inspect(items[+e.currentTarget.value])}>
        {#each items as item,i}<option value={i}>B{item.block} · {item.name}</option>{/each}
      </select>
      <div class="row"><b>Altura {selected.height.toFixed(2)} m</b><small>{level(selected.lo)} → {level(selected.hi)} m</small></div>
      <div class="row">Planta aprox. <span>{selected.section}</span></div>
      {#if selected.kind==='Cimentación'}
        <small>Fondo respecto a ±0,00. Solado de referencia de 0,10 m. Verificar el nivel del terreno antes de calcular la excavación.</small>
        {#if selected.block===1}<div class="alert">Z1 en revisión · Corte DWG 0,60 × 0,60 m. El modelo continuo muestra 0,50 m de alto. Confirmar tramo y encuentro.</div>{/if}
      {:else if selected.hi>0}
        {#if selected.kind==='Columna'}
          {@const c=columns.find(v=>v.name===selected.name&&v.block===selected.block)}
          {#if c && c.crown!==null}
            <div>Desde la cara superior de losa ({level(c.roof)} m) hasta la coronación de zapata ({level(c.crown)} m) · {metres(c.roof-c.crown)}. Hasta el fondo ({level(c.bottom)} m) · {metres(c.roof-c.bottom)}.</div>
          {:else}<div class="alert">Verificar zapata bajo el eje de columna.</div>{/if}
        {/if}
        <small>Desde ±0,00 hasta el extremo superior del modelo hay 2,45 m. Confirmar arranque, vigas y nivel de piso terminado en el corte.</small>
      {/if}
      <label>Altura medida (m) <input type="number" min="0" step="0.001" placeholder="0.000" bind:value={measured}/></label>
      {#if measured>0}<div>Diferencia con el modelo · {((measured-selected.height)*1000).toFixed(0)} mm</div>{/if}
      <details><summary>Revisión antes del vaciado</summary>
        <small>Comprobar ejes, nivel, sección, aplome y encofrado. Contrastar diámetros, cantidad, separación de estribos, anclajes y empalmes con el detalle vigente.</small>
        <div>Recubrimientos del cuadro aportado</div>
        <small>Contra suelo sin encofrado 7,5 cm · Columnas y vigas peraltadas 4 cm · Losas y muros 2 cm · Confinamiento 2,5 cm · Cisterna 5 cm. Verificar condición de exposición y detalle específico.</small>
        <div>Falso piso 10 cm · NPT típico +0,15 m. Techo de 20 o 25 cm según paño, por confirmar.</div>
      </details>
      <small>Referencia visual. Validar con planos aprobados y supervisor. La lectura se borra al cambiar de pieza.</small>
    </aside>
  {:else}
  <footer><strong>Z1 · EN REVISIÓN</strong><button class="audit" disabled={!items.length} onclick={()=>inspect(items.find(v=>v.block===(active==='Bloque 2'?2:1)))}>↕ Control de obra</button></footer>
  {/if}
</main>
<style>
 main{position:relative;height:100dvh;min-height:0;padding:0;overflow:hidden;color:#edf6ff;background:radial-gradient(ellipse,#253d51,#0b1521);--gap:clamp(15px,3vw,36px)}
 header,footer{position:absolute;left:var(--gap);pointer-events:none;text-shadow:0 2px 6px #08131e}
 header,.menu{top:var(--gap)}
 .toggle svg{pointer-events:none}
 footer{padding:0;background:none;bottom:var(--gap);right:var(--gap);display:flex;justify-content:space-between;align-items:center}
 strong{font-size:11px;color:#ff9999;letter-spacing:.08em;background:#381e28;padding:8px 12px;border-radius:6px}
 p{color:#fcd36b;font-size:11px;font-weight:700;letter-spacing:.16em;margin:0 0 6px}
 span,small{font-size:12px;color:#b7cddd}
 .menu{position:absolute;right:var(--gap);z-index:2}
 button{font-weight:600;font-size:13px;border:1px solid #405364;border-radius:9px;padding:10px 6px;color:#bfd1e1;background:#192939}
 button:hover,button:focus-visible{border-color:#ffe492}
 .toggle,nav button[aria-pressed=true]{background:#fcd36b;color:#122030}
 .toggle{display:grid;place-items:center;width:46px;height:46px;border:none;border-radius:14px}
 section{position:absolute;right:0;top:56px;width:min(310px,90vw);padding:16px;border:1px solid #455769;border-radius:16px;background:#101e2afa;box-shadow:0 15px 45px #040a1255;max-height:calc(100dvh - 60px - 2 * var(--gap));overflow:auto}
 nav,.layers{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin:8px 0 16px}
 nav{grid-template-columns:repeat(3,1fr)}
 .layers button[aria-pressed=true]{color:#c1f8ef;background:#174143;border-color:#307476}
 .layers button:before{content:'○ ';opacity:.6}
 .layers button[aria-pressed=true]:before{content:'✓ '}
 button:disabled{opacity:.4}
 .reset{width:100%}
 [role=status]{position:absolute;top:45%;width:100%;text-align:center}

 .audit{pointer-events:auto;color:#ffdc81;padding:12px 16px;border-color:#95783d}
 section .audit{width:100%;margin-bottom:14px}
 .tag{position:absolute;transform:translate(9px,-50%);background:#ffda73;color:#102231;font-weight:750;font-size:13px;border-radius:6px;padding:6px;pointer-events:none;white-space:nowrap}
 aside{position:absolute;bottom:var(--gap);left:var(--gap);width:min(324px,92vw);max-height:calc(100dvh - 155px);overflow:auto;background:#101e2af7;border:1px solid #455769;border-radius:15px;padding:15px;font-size:13px;line-height:1.45;display:grid;gap:10px}
 .row,label{display:flex;align-items:center;justify-content:space-between;gap:6px}
 aside button{padding:5px 9px}
 aside p{margin:0}
 select,input{background:#213648;color:white;border:1px solid #53697c;border-radius:7px;padding:8px;font:inherit;width:100%}
 input{width:95px}
 summary{cursor:pointer;color:#9ae5df}
 .alert{color:#ffb5aa}
 @media(max-width:849px){aside{max-height:38dvh;width:calc(100% - 2 * var(--gap))}footer{flex-direction:row}}
 .leaders{position:absolute;inset:0;pointer-events:none}
 .corner{position:absolute;left:var(--gap);top:calc(var(--gap) + 86px);width:min(184px,45vw);text-align:left;font-size:clamp(10px,1.6vw,12px);padding:8px;background:#0e1d2bf2;line-height:1.55;font-weight:500;box-shadow:0 3px 14px #06101c44}
 .corner.right{left:auto;right:var(--gap)}
 .corner.lower{top:auto;bottom:calc(var(--gap) + 53px)}
 .corner b{color:#ffdc81}
 .corner div{display:flex;justify-content:space-between}
 .corner em{color:#9ae5df;font-style:normal;font-weight:700}
 @media(max-height:480px){.corner{line-height:1.2;font-size:10px;padding:4px;top:78px}.corner.lower{bottom:68px}}
</style>
