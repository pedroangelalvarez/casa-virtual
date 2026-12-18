<script>
  import { onMount } from 'svelte';
  import * as T from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

  const layers = ['Cimientos','Acero','Estribos','Contornos','Losa','Cisterna','Cotas'];
  const views = ['General','Planta','Bloque 1','Bloque 2','Cisterna','Z1'];
  // Each group uses its own material so concrete can be hidden independently.
  const styles = {
    zapatas:[0,0x97b5c9], solado:[0,0x435c73], acero:[1,0xff8847],
    estribos:[2,0x40d5df], contornos:[3,0xbdd8e6,.19], losa11:[4,0xa8cfde,.12],
    losa12:[4,0x91a5be,.45], losa13:[4,0xca8462,.36], losa14:[4,0xff9057],
    cisterna:[5,0x58b7bf,.32], cisternaAcero:[5,0xff9859],
    cotas:[6,0xffdf91], revision:[-1,0xff2929]
  };
  let host, status='Cargando estructura…', active='General', visible=[true,true,true,true,true,true,false];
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
    const draw=()=>{if(!frame&&!dead) frame=requestAnimationFrame(()=>{frame=0;renderer.render(scene,camera);});};
    controls.addEventListener('change',draw);
    refresh=()=>{
      model?.children.forEach(o=>{const i=styles[o.name][0];o.visible=i<0||visible[i];});
      draw();
    };
    const resize=()=>{
      const w=host.clientWidth,h=host.clientHeight;
      if(!w||!h)return;
      renderer.setSize(w,h,false);
      camera.left=-w/h;camera.right=w/h;camera.updateProjectionMatrix();draw();
    };
    setView=(name)=>{
      active=name;
      const wide=host.clientWidth>host.clientHeight;
      const top=name==='Planta'||name==='Z1';
      const dir=top?[0,1,.00001]:wide?[1,.83,.46]:[.18,1,.56];
      const bounds={
        'General':[-2.5,0,-13,wide?38:25,wide?21:38], 'Planta':[-2.5,0,-13,wide?40:17,wide?18:40],
        'Bloque 1':[-1,0,-5,23,15],'Bloque 2':[-4,0,-21,23,15],
        'Cisterna':[-1.8,-1,.95,5.7,5.5], 'Z1':[3.2,0,2.5,4.3,4.3]
      };
      const [x,y,z,width,height]=bounds[name];
      controls.target.set(x,y,z);
      camera.up.set(...(top?(wide&&name==='Planta'?[1,0,0]:[0,0,-1]):[0,1,0]));
      camera.position.copy(controls.target).addScaledVector(new T.Vector3(...dir).normalize(),70);
      camera.zoom=1.8/Math.max(width/camera.right,height);
      camera.updateProjectionMatrix();controls.update();draw();
    };
    const observer=new ResizeObserver(()=>{resize();setView(active);});
    observer.observe(host);resize();setView(active);
    function dispose(root){root?.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}
    new GLTFLoader().load('/models/estructura.glb',({scene:root})=>{
      if(dead){dispose(root);return;}
      model=root;
      for(const o of model.children){
        const [,color,opacity=1]=styles[o.name];
        const mark=['revision','cotas'].includes(o.name);
        const Material=mark?T.MeshBasicMaterial:T.MeshStandardMaterial;
        o.material=new Material({color,side:T.DoubleSide,transparent:mark||opacity<1,opacity,
          depthTest:!mark,depthWrite:!mark&&opacity===1});
        if(o.name==='contornos')o.material.wireframe=true;
        if(mark)o.renderOrder=o.name==='revision'?11:10;
      }
      scene.add(model);status='';refresh();
    },undefined,()=>{status='No se pudo cargar estructura.glb. Recarga la página.';});
    return ()=>{dead=true;observer.disconnect();cancelAnimationFrame(frame);controls.dispose();dispose(model);renderer.dispose();renderer.domElement.remove();};
  });
</script>
<svelte:head><title>Estructura · Casa virtual</title></svelte:head>
<main>
  <header><div><p class="eyebrow">CASA VIRTUAL / 01</p><h1>Estructura</h1></div>
    <button class="warning" onclick={()=>setView('Z1')}>Z1 · EN REVISION</button>
  </header>
  <nav aria-label="Vistas">{#each views as view}
    <button aria-pressed={active===view} onclick={()=>setView(view)}>{view}</button>
  {/each}</nav>
  <section aria-label="Estructura 3D">
    <div class="stage" bind:this={host}></div>
    {#if status}<p role="status">{status}</p>{/if}
    <button class="reset" onclick={()=>setView('General')}>↺ Restablecer</button>
  </section>
  <div class="layers">{#each layers as name,i}
    <button aria-pressed={visible[i]} onclick={()=>{visible[i]=!visible[i];refresh();}}>{name}</button>
  {/each}</div>
  <small>Arrastra para girar · Botón derecho para desplazar · Rueda o dos dedos para acercar</small>
</main>
<style>
 main{height:100dvh;min-height:360px;display:flex;flex-direction:column;gap:12px;max-width:2000px;margin:auto}
 header,nav,.layers{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
 header{justify-content:space-between}
 section{position:relative;flex:1;border:1px solid #364757;border-radius:18px;overflow:hidden;background:radial-gradient(ellipse,#253848,#121e2a)}
 button{font-weight:600;font-size:13px;border:1px solid #465867;border-radius:9px;padding:9px 13px;color:#afc2d4;background:#17232e}
 button:hover{border-color:#ffe492}
 nav button[aria-pressed=true]{background:#fcd34d;color:#16202a}
 .layers button[aria-pressed=true]{color:#c1f8ef;background:#174143;border-color:#307476}
 .warning{color:#ff8888;background:#3c1d26;border-color:#a44950;letter-spacing:.04em}
 .reset{position:absolute;right:10px;bottom:10px;background:#101925de}
 small{color:#afc2d4;font-size:12px}
 [role=status]{position:absolute;top:40%;width:100%;text-align:center}
 @media(max-width:650px){button{font-size:11px;padding:7px 8px}main{gap:8px}small{font-size:10px}}
</style>
