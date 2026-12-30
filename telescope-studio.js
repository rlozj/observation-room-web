// Shared directions for the softbox reflections in brass and hematite.
// Each surface keeps its original environment, panel size and response.
const reflectionPanels = [
  {direction:[-1.23,2.8,1.57], width:2.5, height:1, brass:[1.7,.34,12]},
  {direction:[2.25,.7,1.85], width:.42, height:2.6, brass:[.23,2.1,10]},
  {direction:[.35,2.65,-1.6], width:3, height:1, brass:[2.1,.48,8]}
];

// Match the standalone viewer without changing the output encoding of the room.
// Studio layout adapted from Three.js r170 RoomEnvironment (MIT, Three-LICENSE.txt).
function telescopeStudio(renderer) {
  const studio = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const panel = new THREE.PlaneGeometry();
  const white = new THREE.MeshStandardMaterial();
  const light = new THREE.PointLight(0xffffff,900,28,2);
  light.position.set(.418,16.199,.300);
  studio.add(light);
  function block(position, size, material, angle=0) {
    const object = new THREE.Mesh(box, material);
    object.position.set(...position);
    object.scale.set(...size);
    object.rotation.y = angle;
    studio.add(object);
  }
  block([-.757,13.219,.717], [31.713,28.305,28.591],
    new THREE.MeshStandardMaterial({side:THREE.BackSide}));
  const reflectors = [
    [[-10.906,2.009,1.846],[2.328,7.905,4.651],-.195],
    [[-5.607,-.754,-.758],[1.97,1.534,3.955],.994],
    [[6.167,.857,7.803],[3.927,6.285,3.687],.561],
    [[-2.017,.018,6.124],[2.002,4.566,2.064],.333],
    [[2.291,-.756,-2.621],[1.546,1.552,1.496],-.286],
    [[-2.193,-.369,-5.547],[3.875,3.487,2.986],.516]
  ];
  for (const [pos,size,angle] of reflectors) block(pos,size,white,angle);
  function emitter(power) {
    const material = new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
    material.color.setScalar(power);
    return material;
  }
  block([-16.116,14.37,8.208],[.1,2.428,2.739],emitter(50));
  block([-16.109,18.021,-8.207],[.1,2.425,2.751],emitter(50));
  block([14.904,12.198,-1.832],[.15,4.265,6.331],emitter(17));
  block([-.462,8.89,14.52],[4.38,5.441,.088],emitter(43));
  block([3.235,11.486,-12.541],[2.5,2,.1],emitter(20));
  block([0,20,0],[1,.1,1],emitter(100));
  for (const {direction:[x,y,z], brass:[w,h,power]} of reflectionPanels) {
    const card = new THREE.Mesh(panel,emitter(power));
    card.position.set(x,y,z);
    card.scale.set(w,h,1);
    card.lookAt(0,0,0);
    studio.add(card);
  }

  const generator = new THREE.PMREMGenerator(renderer);
  const previous = renderer.physicallyCorrectLights;
  try {
    renderer.physicallyCorrectLights = true;
    return generator.fromScene(studio,.012).texture;
  } finally {
    renderer.physicallyCorrectLights = previous;
    generator.dispose();
    box.dispose();
    panel.dispose();
    new Set(studio.children.map(o=>o.material)).forEach(m=>m?.dispose());
  }
}

// Use the actual room lights, including their falloff and shadow maps.
// Pass their intensity to the neutral viewer lighting in r128's legacy units.
// The viewer environment already provides the majority of the diffuse fill.
function shadeTelescope(shader) {
  const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(
    /RE_Direct\( directLight,/g,
    `directLight.color = vec3(linearToRelativeLuminance(directLight.color) * 0.27);
     RE_Direct( directLight,`
  );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_fragment_begin>', `
      // Preserve the existing varnish response of the Sapele rails.
      #ifdef USE_MAP
        material.specularColor *= 0.10;
      #endif
      ${lighting}
      #if defined( RE_IndirectDiffuse )
        irradiance = vec3(linearToRelativeLuminance(irradiance) * 0.045);
      #endif
    `)
    .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb * (1.08 / toneMappingExposure));')
    .replace('#include <encodings_fragment>', 'gl_FragColor = LinearTosRGB(gl_FragColor);');
}
