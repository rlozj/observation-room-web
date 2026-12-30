// Three.js r128 shares one UV transform between the material's primary maps.
function roomTexture(file, anisotropy, repeatX = 1, repeatY = 1) {
  const texture = new THREE.TextureLoader().load('assets/room/' + file);
  texture.anisotropy = anisotropy;
  if (repeatX !== 1 || repeatY !== 1) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
  }
  return texture;
}

function makeWallpaper(room, anisotropy) {
  const paper = new THREE.MeshStandardMaterial({
    color: 0x909e90, roughness: 0.97, metalness: 0,
    normalMap: roomTexture('paper-normal.png', anisotropy, 26, 21),
    normalScale: new THREE.Vector2(0.39, 0.39)
  });
  paper.onBeforeCompile = shader => {
    shader.uniforms.roomHalfSize = {value: new THREE.Vector2(room.width / 2, room.depth / 2)};
    shader.vertexShader = 'varying vec3 wallPoint;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nwallPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;'
    );
    shader.fragmentShader = 'uniform vec2 roomHalfSize; varying vec3 wallPoint;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      vec2 distanceToSides = max(roomHalfSize - abs(wallPoint.xz), 0.0);
      float corner = 1.0 - smoothstep(0.0, 0.27, max(distanceToSides.x, distanceToSides.y));
      float skirting = 1.0 - smoothstep(0.07, 0.24, wallPoint.y);
      // Room-scale dye variation never repeats with the small embossed fibres.
      float dye = sin(dot(wallPoint, vec3(1.36, 0.76, 0.82))) *
                  sin(dot(wallPoint, vec3(-0.48, 1.12, 0.63)));
      float windowFalloff = exp(-0.25 * dot(wallPoint - vec3(1.1,3.4,-4.7),wallPoint - vec3(1.1,3.4,-4.7)));
      diffuseColor.rgb *= 0.93 + 0.024 * dye - 0.16 * corner - 0.16 * skirting;
      diffuseColor.rgb += vec3(0.013,0.016,0.022) * windowFalloff;`
    );
  };
  return paper;
}

function makeLinen(anisotropy) {
  const linen = new THREE.MeshStandardMaterial({
    color: 0xe7dfce, alphaMap: roomTexture('linen-density.png', anisotropy),
    roughness: 0.96, metalness: 0, transparent: true, depthWrite: false,
    side: THREE.DoubleSide
  });
  linen.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // A grazing view crosses more threads. Compress transmission and let the
      // folds shade into each other while the flat field remains translucent.
      float facing = abs(dot(normal, normalize(vViewPosition)));
      float layers = 1.0 / max(0.31, facing);
      diffuseColor.a = 1.0 - pow(1.0 - diffuseColor.a, layers);
      diffuseColor.rgb *= mix(0.65, 1.0, smoothstep(0.0, 0.95, facing));
    `);
  };
  return linen;
}

function makeTileCarpet(room, filtering) {
  const swatch = roomTexture('tile-wool.jpg', filtering);
  swatch.encoding = THREE.sRGBEncoding;
  const material = new THREE.MeshStandardMaterial({
    map: swatch, normalMap: roomTexture('tile-pile.png', filtering),
    normalScale: new THREE.Vector2(.78,.78), roughness: .97, metalness: 0
  });
  // The pile leans along its own tile. Modulate its diffuse response slightly
  // at grazing angles; all fine stripes and tuft normals use filtered mipmaps.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 napAxis; varying vec3 napView;\n' + shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nnapView = normalMatrix * vec3(napAxis,0.0);'
    );
    shader.fragmentShader = 'varying vec3 napView;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      vec3 nap = normalize(napView), eye = normalize(vViewPosition);
      float grazing = 1.0 - abs(dot(eye,normalize(vNormal)));
      float along = dot(eye,nap);
      float pileLight = .045 * (along*along-.5);
      #if NUM_DIR_LIGHTS > 0
        pileLight += .052 * along * dot(nap,directionalLights[0].direction);
      #endif
      diffuseColor.rgb *= 1.0 + grazing * pileLight;`
    );
    // Filter just the cast shadow on the carpet. A wider penumbra here
    // preserves crisp relief on the minerals and contact at the feet.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', `
        #include <shadowmap_pars_fragment>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          float carpetShadow(sampler2D depthMap, vec2 mapSize, float bias, float radius, vec4 coord) {
            vec3 p = coord.xyz / coord.w;
            if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
            float total = 0.0;
            vec2 dir = vec2(1.0, 0.0);
            // Golden-angle disc, about 5 cm at the edge of the kernel.
            for (int tap = 0; tap < 24; ++tap) {
              float r = sqrt((float(tap) + 0.5) / 24.0);
              total += texture2DCompare(depthMap, p.xy + dir * r * (9.0 * radius) / mapSize, p.z + bias);
              dir = mat2(-0.737369,0.675490,-0.675490,-0.737369) * dir;
            }
            return total / 24.0;
          }
        #endif
      `)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
        .replace('getShadow( directionalShadowMap', 'carpetShadow( directionalShadowMap'));
  };

  const tile = .50, columns = Math.ceil(room.width/tile), rows = Math.ceil(room.depth/tile);
  const positions = [], normals = [], uvs = [], directions = [], indices = [];
  const axes = [[1,0],[0,1],[-1,0],[0,-1]];
  let seed = 3813;
  function random() {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let row=0; row<rows; row++) for (let col=0; col<columns; col++) {
    const x0 = (col-columns/2)*tile, y0 = (row-rows/2)*tile;
    const left = Math.max(x0,-room.width/2), right = Math.min(x0+tile,room.width/2);
    const bottom = Math.max(y0,-room.depth/2), top = Math.min(y0+tile,room.depth/2);
    const sample = Math.floor(random()*16);
    const turn = ((row+col+(random()<.16 ? 1 : 0)) % 2) + (random()<.5 ? 0 : 2);
    const first = positions.length / 3;
    for (const [x,y] of [[left,bottom],[right,bottom],[right,top],[left,top]]) {
      let u=(x-x0)/tile, v=(y-y0)/tile;
      for (let i=0; i<turn; i++) [u,v]=[v,1-u];
      // 4 px of the edge yarn are extruded into each 512 px atlas gutter.
      uvs.push(((sample%4)*512+4+504*u)/2048, (Math.floor(sample/4)*512+4+504*v)/2048);
      positions.push(x,y,0); normals.push(0,0,1); directions.push(...axes[turn]);
    }
    indices.push(first,first+1,first+2, first,first+2,first+3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setAttribute('napAxis',new THREE.Float32BufferAttribute(directions,2));
  geometry.setIndex(indices);
  const floor = new THREE.Mesh(geometry,material);
  floor.rotation.x = -Math.PI/2;
  floor.receiveShadow = true;
  return floor;
}

function makeContactShadowMaterial() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0.00, 'rgba(0,0,0,0.51)');
  gradient.addColorStop(0.60, 'rgba(0,0,0,0.44)');
  gradient.addColorStop(0.74, 'rgba(0,0,0,0.28)');
  gradient.addColorStop(0.88, 'rgba(0,0,0,0.08)');
  gradient.addColorStop(1.00, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  });
}

function addContactShadow(parent, material, width, x = 0, z = 0, depth = width) {
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
  shade.name = 'Floor contact';
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(x, 0.001, z);
  parent.add(shade);
  return shade;
}

function addNightExterior(scene) {
  // Both windows look into the same world. The far bank sits on a cylinder
  // centred on the curtain viewpoint. The river is a horizontal plane up to
  // that bank, so its reflections foreshorten as the viewer moves.
  const photo = roomTexture('riverside.webp',4);
  const park = roomTexture('park.webp',4);
  const river = new THREE.Mesh(new THREE.SphereGeometry(40,48,24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { plate: {value:photo}, extension: {value:park} },
    vertexShader: `varying vec3 world;
      void main() {
        world = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: `varying vec3 world;
      uniform sampler2D plate, extension;
      void main() {
        const vec3 eye = vec3(.32,3.05,-1.35);
        const float distanceToBank = 18.;
        const float waterLevel = 1.58;
        const float shore = .305;
        const float imageWidth = 1.10;
        vec3 ray = normalize(world - cameraPosition);
        vec3 origin = cameraPosition - eye;
        vec2 dir = normalize(ray.xz);
        float b = dot(origin.xz,dir);
        float reach = sqrt(b*b + distanceToBank*distanceToBank - dot(origin.xz,origin.xz)) - b;
        vec2 bank = origin.xz + reach * dir;
        float slope = ray.y / max(.0001,length(ray.xz));
        float bankHeight = cameraPosition.y + reach * slope - waterLevel;
        float u = (atan(bank.x,-bank.y) + .215) / imageWidth;
        float v = shore + bankHeight * 2. / (distanceToBank * imageWidth);
        if (bankHeight < 0. && slope < -.0001) {
          // Project the intersection on the river back into the reference
          // camera. Reflected lights stay aligned with their emitters on
          // the bank, while foreshortening changes with viewing height.
          float hit = (cameraPosition.y-waterLevel) / -slope;
          float depth = max(.5, distanceToBank - reach + hit);
          float drop = max(0.,(eye.y-waterLevel)*(1./depth - 1./distanceToBank));
          v = shore - drop * 2. / imageWidth;
        }
        // Blend through the dark treeline into a second view at both ends.
        // The landmarks never repeat when looking across the room.
        float wing = smoothstep(.45,.50,abs(u-.5));
        float parkU = u < .5 ? .945 + u*.68 : .055 + (u-1.)*.86;
        vec3 color = mix(texture2D(plate,vec2(u,v)).rgb,
                         texture2D(extension,vec2(parkU,v)).rgb,wing);
        // Continue the river below the photo with a second offset strip
        // of ripples. Keep finite texel density down to the window sill.
        if (v < .05) {
          float depth = .05-v;
          float strip = .17 - abs(mod(.21+depth*.80,.34)-.17);
          vec3 ripples = mix(texture2D(plate,vec2(u,strip)).rgb,
                             texture2D(extension,vec2(parkU,strip)).rgb,wing);
          color = mix(color,ripples,smoothstep(.0,.045,depth));
          color = mix(color,vec3(.042,.039,.035),smoothstep(.0,.50,depth));
        }
        color = mix(color,vec3(.027,.030,.038),smoothstep(.94,1.68,v));
        gl_FragColor = vec4(color,1.);
      }`
  }));
  river.name = 'Thames | skyline and water';
  scene.add(river);

  // A separate, gently curved canopy outside the sash. Use premultiplied
  // filtering to keep soft, fine leaves at a distance without dark halos.
  const leaves = roomTexture('canopy.webp',4);
  leaves.premultiplyAlpha = true;
  const branches = new THREE.Mesh(new THREE.PlaneGeometry(5.4,3.6,32,8), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true, toneMapped: false,
    uniforms: { canopy: {value:leaves} },
    vertexShader: `varying vec2 st;
      void main() {
        st = uv;
        vec3 p = position;
        p.z += .09*p.x*p.x + .21*p.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `varying vec2 st;
      uniform sampler2D canopy;
      void main() {
        float fade = smoothstep(.0,.10,st.x)*smoothstep(.0,.12,1.-st.y);
        gl_FragColor = texture2D(canopy,st) * fade;
      }`
  }));
  branches.name = 'Thames | near canopy';
  branches.position.set(1.86,3.85,-7.6);
  branches.renderOrder = -1;
  scene.add(branches);
}
