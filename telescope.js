// The Blender asset is metre-scale. Keep the tripod planted while moving the two stages.
function createTelescope(scene, renderer, camera, interactive, shadowMaterial) {
  // 1.053 m hub × 1.45 ≈ 1.53 m, twice the mean unmounted stone height.
  const size = 1.45;
  const anchor = new THREE.Group();
  anchor.scale.setScalar(size);
  anchor.position.set(-1.95, 0, -0.45);
  anchor.rotation.y = Math.PI + .12;
  scene.add(anchor);

  const ui = id => document.getElementById('scope-' + id);
  const panel = ui('panel'), post = ui('post'), legs = ui('legs'), canvas = renderer.domElement;
  const storageKey = 'observation-room:telescope:v1';
  const guide = '나사 확대 후 황동 나사를 위아래로 끌고 놓으면 고정됩니다.';
  const axis = new THREE.Vector3(0, 1, 0);
  const feet = [];
  let mixer, mast, screw, drag, transition, controls, collapse, gripTimer;
  let open = 0, target = 0, closeUp = false, lastHeight = 0;

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Number.isFinite(saved?.post)) post.value = saved.post;
    if (Number.isFinite(saved?.legs)) legs.value = saved.legs;
  } catch {}
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({legs:+legs.value, post:+post.value}));
    } catch { ui('note').textContent = '이 브라우저에서는 높이가 저장되지 않습니다.'; }
  }
  function grip(release) {
    clearTimeout(gripTimer);
    target = release ? 1 : 0;
    ui('note').textContent = release ? '나사 풀림 · 놓으면 고정됩니다.' : guide;
  }
  function update(dt) {
    if (!screw || open === target) return;
    open += THREE.MathUtils.clamp(target-open, -dt*4, dt*4);
    screw.position.y = .0015*open;
    screw.quaternion.setFromAxisAngle(axis, open*1.5*Math.PI);
  }
  function apply() {
    for (const input of [legs, post]) {
      const value = (input.value > 0 ? '+' : '') + input.value + (input===post ? ' mm' : ' cm');
      input.nextElementSibling.value = value;
      input.setAttribute('aria-valuetext', value);
    }
    if (!mixer) return;
    // TripodHeight reaches the low and high stops at t=1 and t=3 seconds.
    mixer.setTime(1+2*(+legs.value/size+24)/39);
    mast.position.y = post.value*.001/size;
    anchor.updateMatrixWorld(true);
    for (const {rail, shade} of feet) {
      const foot = anchor.worldToLocal(rail.localToWorld(new THREE.Vector3(-.006,-1.106,0)));
      shade.position.set(foot.x, .001/size, foot.z);
    }
    const height = legs.value*.01;
    if (closeUp && height !== lastHeight) {
      const dy = height - lastHeight;
      if (transition.active) {
        transition.goalPos.y += dy;
        transition.goalTarget.y += dy;
      } else {
        camera.position.y += dy;
        controls.target.y += dy;
      }
    }
    lastHeight = height;
  }

  function view(key, preset) {
    closeUp = key === 'screw';
    panel.hidden = !(closeUp || key === 'telescope');
    document.body.classList.toggle('adjusting-scope', !panel.hidden);
    if (key != null) camera.zoom = key === 'default' ? Math.min(.93,camera.aspect/1.59) : 1;
    if (panel.hidden) {
      camera.updateProjectionMatrix();
      return;
    }
    collapse?.();
    ui('detail').textContent = closeUp ? '전체 보기' : '나사 확대';
    // Frame the three feet above the controls, including at full extension.
    const bottom = panel.offsetHeight + 18;
    const top = innerWidth < 500 ? 110 : 70;
    const usable = Math.max(.45, 1-(bottom+top)/innerHeight);
    const ideal = size*(closeUp ? Math.max(.37,.26/camera.aspect/.72)
                                : Math.max(2.48/usable,1.26/camera.aspect/.72));
    const d = Math.min(4.6,ideal);
    // Wider field of view at the back wall, particularly on a phone.
    camera.zoom = d/ideal;
    camera.updateProjectionMatrix();
    const x = anchor.position.x, z = anchor.position.z;
    const y = closeUp ? 1.089*size + legs.value*.01 : .69*size - .364*ideal*(bottom-top)/innerHeight;
    preset.target.set(x, y, z);
    preset.pos.set(x+d*(closeUp ? .18 : .24), y+d*(closeUp ? .09 : .16), z+d);
    clampToRoom(preset.pos);
  }

  function bind(jump, glide, orbit, edit, minimize) {
    transition=glide; controls=orbit; collapse=minimize;
    ui('detail').onclick = () => jump(closeUp ? 'telescope' : 'screw');
    ui('close').onclick = () => view(null);
    ui('reset').onclick = () => {
      legs.value = post.value = 0;
      apply(); save();
    };
    legs.oninput = apply;
    post.oninput = () => {
      grip(true); apply(); gripTimer=setTimeout(()=>grip(false), 450);
    };
    legs.onchange = save;
    post.onchange = () => { grip(false); save(); };

    const ray = new THREE.Raycaster();
    function onScrew(e) {
      if (!screw || panel.hidden || edit.checked) return false;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(2*(e.clientX-rect.left)/rect.width-1, 1-2*(e.clientY-rect.top)/rect.height);
      ray.setFromCamera(ndc,camera);
      const hit = ray.intersectObjects(interactive,false)[0]?.object;
      if (hit?.userData.screw) return true;
      if (!closeUp || (hit && !hit.userData.telescope)) return false;
      const head = screw.localToWorld(new THREE.Vector3(0,.048,0)).project(camera);
      return head.z < 1 && head.z > -1 &&
        Math.hypot((ndc.x-head.x)*rect.width/2,(ndc.y-head.y)*rect.height/2) < (e.pointerType==='touch'?24:12);
    }
    function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }
    canvas.addEventListener('pointerdown', e => {
      if (drag) { stop(e); return; }
      if (e.button!==0 || !e.isPrimary || !onScrew(e)) return;
      stop(e);
      drag={id:e.pointerId, start:e.clientY, value:+post.value, moved:false};
      glide.active=false;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor='ns-resize';
      grip(true);
    }, true);
    canvas.addEventListener('pointermove', e => {
      if (drag?.id!==e.pointerId) return;
      stop(e);
      const dy=drag.start-e.clientY;
      if (!drag.moved && Math.abs(dy)<3) return;
      drag.moved=true;
      post.value=Math.round(drag.value+dy/Math.min(4,canvas.clientHeight/140));
      apply();
    }, true);
    function finish(e) {
      if (drag?.id!==e.pointerId) return;
      stop(e);
      const zoom = !drag.moved && !closeUp && e.type==='pointerup';
      drag=null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor='';
      grip(false); save();
      if (zoom) jump('screw');
    }
    for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,finish,true);
  }

  legs.disabled = post.disabled = true;
  new THREE.GLTFLoader().loadAsync('models/telescope.glb').then(({scene:model, animations})=>{
    const railClip = THREE.AnimationClip.findByName(animations,'TripodHeight');
    mast=model.getObjectByName('CentreLift');
    screw=model.getObjectByName('ClampScrew');
    const rails=[1,2,3].map(i=>model.getObjectByName('InnerRail'+i));
    if (!railClip || !mast || !screw || rails.some(o=>!o)) throw Error('Missing telescope controls');
    const env=telescopeStudio(renderer);
    const info={telescope:true,title:'황동 망원경',status:'받침대 · 삼각대 높이 조절',desc:'망원경을 선택해 확대하고 조절할 수 있습니다.'};
    model.traverse(o=>{
      if (!o.isMesh) return;
      o.geometry.computeBoundingSphere();
      o.castShadow=o.geometry.boundingSphere.radius>.028;
      o.receiveShadow=true;
      Object.assign(o.userData,info);
      o.material.envMap=env;
      o.material.envMapIntensity=.51;
      o.material.onBeforeCompile=shadeTelescope;
      interactive.push(o);
    });
    screw.traverse(o=>{if(o.isMesh)o.userData.screw=true;});
    anchor.add(model);
    for (const rail of rails) {
      const shade=addContactShadow(anchor,shadowMaterial,.19);
      feet.push({rail,shade});
    }
    mixer=new THREE.AnimationMixer(model);
    mixer.clipAction(railClip).play();
    apply();
    legs.disabled = post.disabled = false;
    ui('status').textContent='높이 조절 가능';
    ui('note').textContent=guide;
  }).catch(error=>{
    console.error(error);
    ui('status').textContent='로드 실패';
    ui('note').textContent='망원경을 불러올 수 없습니다. 새로고침해 주세요.';
  });
  return {view,bind,update,get dragging(){return !!drag;}};
}
