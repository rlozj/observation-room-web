// The render mesh keeps all of its sculpted pleats. A lower-resolution cage
// solves only their displacement, in metres, at a bounded fixed timestep.
class Chiffon {
  constructor(geometry, open, closed, widthSegments, heightSegments, windowSpec, wallZ) {
    this.geometry = geometry;
    this.open = open;
    this.closed = closed;
    this.window = windowSpec;
    this.wallZ = wallZ;
    this.stride = 4;
    this.cols = widthSegments / this.stride + 1;
    this.rows = heightSegments / this.stride + 1;
    this.nodes = [];
    this.links = [];
    this.mix = 0;
    this.time = 0;
    this.remainder = 0;
    this.awake = true;
    this.difference = new THREE.Vector3();
    this.offset = new THREE.Vector3();
    for (let j = 0; j < this.rows; j++) {
      for (let i = 0; i < this.cols; i++) {
        const k = 3 * this.stride * (j * (widthSegments + 1) + i);
        const rest = new THREE.Vector3().fromArray(open, k);
        this.nodes.push({
          u: i / (this.cols - 1), v: j / (this.rows - 1), pinned: j === 0,
          open: rest.clone(), closed: new THREE.Vector3().fromArray(closed, k),
          pos: rest.clone(), previous: rest.clone(), rest, delta: new THREE.Vector3()
        });
      }
    }
    // Warp/weft resist extension, diagonals resist shear. Softer two-hop
    // constraints resist changes of curvature without ironing out the folds.
    const families = [[1,0,.96],[0,1,.96],[1,1,.57],[-1,1,.57],[2,0,.14],[0,2,.12]];
    this.nodes.forEach((a, index) => {
      const col = index % this.cols;
      for (const [x, y, stiffness] of families) {
        const end = index + y * this.cols + x;
        if (col+x < 0 || col+x >= this.cols || end >= this.nodes.length) continue;
        const b = this.nodes[end];
        if (!a.pinned || !b.pinned) this.links.push({a, b, stiffness, length: a.rest.distanceTo(b.rest)});
      }
    });
  }

  // Front of the casing, deep jamb and sash respectively. The central rail
  // and latch are both behind the last plane. Apply to cage AND render mesh.
  clearance(x, y) {
    const w = this.window;
    const inset = Math.min(w.w/2 - Math.abs(x-w.cx), w.h/2 - Math.abs(y-w.cy));
    if (inset < .022) return this.wallZ + .018;
    if (inset < .035) return this.wallZ - .022;
    return this.wallZ - .104;
  }

  displacement(u, v, out) {
    const x = u * (this.cols-1), y = v * (this.rows-1);
    const i = Math.min(this.cols-2, Math.floor(x)), j = Math.min(this.rows-2, Math.floor(y));
    const a = j*this.cols+i, b = a+this.cols;
    const s = x-i, t = y-j;
    return out.copy(this.nodes[a].delta).multiplyScalar((1-s)*(1-t))
      .addScaledVector(this.nodes[a+1].delta, s*(1-t))
      .addScaledVector(this.nodes[b].delta, (1-s)*t)
      .addScaledVector(this.nodes[b+1].delta, s*t);
  }

  step(h, wind, state) {
    this.time += h;
    const distance = state.closeGoal - state.closeT;
    state.closeT += Math.sign(distance) * Math.min(Math.abs(distance), h*.86);
    const k = state.closeT * state.closeT * (3 - 2*state.closeT);
    if (k !== this.mix) {
      this.mix = k;
      for (const p of this.nodes) {
        // Carry both Verlet samples with the moving rest shape, retaining
        // physical velocity when opening reverses or the user grabs mid-travel.
        this.difference.copy(p.rest);
        p.rest.lerpVectors(p.open, p.closed, k);
        this.difference.sub(p.rest);
        p.pos.sub(this.difference);
        p.previous.sub(this.difference);
      }
      for (const link of this.links) link.length = link.a.rest.distanceTo(link.b.rest);
    }
    for (const p of this.nodes) {
      if (p.pinned) continue;
      const {u,v,pos,previous,rest} = p;
      const edge = Math.abs(2*u-1);
      const phase = this.time - .75*v - .26*edge;
      const gust = Math.pow(.5+.5*Math.cos(phase*2.36 + .48*Math.sin(phase*.91)), 4);
      const ripple = Math.sin(phase*6.2 - v*5.8 + .8*Math.sin(u*22));
      const pressure = .76*wind*(1-.48*k)*Math.sqrt(v) *
        (.31 + 2.45*gust*(1-.32*edge) + .31*ripple*(v+.28*edge));
      const velocity = this.difference.copy(pos).sub(previous).multiplyScalar(Math.exp(-2.25*h));
      previous.copy(pos);
      pos.add(velocity);
      pos.addScaledVector(this.difference.copy(rest).sub(pos), 13*h*h);
      pos.x -= pressure*(.53+.26*v)*h*h;
      pos.y += pressure*(.16+.15*v)*h*h;
      pos.z += pressure*h*h;
    }
    for (let pass = 0; pass < 6; pass++) {
      if (state.grabbing) {
        for (const p of this.nodes) {
          if (p.pinned) continue;
          const du=(p.u-state.grabUV.x)*.80, dv=(p.v-state.grabUV.y)*1.86;
          const weight=.085*Math.exp(-(du*du+dv*dv)/.031);
          this.difference.copy(p.rest).add(state.grabBias).add(state.target).sub(p.pos);
          p.pos.addScaledVector(this.difference,weight);
        }
      }
      for (let index=0; index<this.links.length; index++) {
        const {a,b,length,stiffness} = this.links[pass%2 ? this.links.length-1-index : index];
        const d = this.difference.copy(b.pos).sub(a.pos);
        const actual = d.length();
        if (actual < 1e-7) continue;
        d.multiplyScalar((1-length/actual)*stiffness/(a.pinned || b.pinned ? 1 : 2));
        if (!a.pinned) a.pos.add(d);
        if (!b.pinned) b.pos.sub(d);
      }
      for (const p of this.nodes) {
        if (!p.pinned) p.pos.z = Math.max(p.pos.z,this.clearance(p.pos.x,p.pos.y));
      }
    }
    let residual = 0;
    for (const p of this.nodes) {
      p.delta.copy(p.pos).sub(p.rest);
      residual = Math.max(residual,p.delta.lengthSq(),p.pos.distanceToSquared(p.previous)*100);
    }
    if (!wind && !state.grabbing && state.closeGoal === state.closeT && residual < 1e-8) {
      this.awake = false;
      for (const p of this.nodes) {
        p.pos.copy(p.rest); p.previous.copy(p.rest); p.delta.set(0,0,0);
      }
    }
  }

  update(dt, wind, state) {
    if (wind || state.grabbing || state.closeGoal !== state.closeT) this.awake = true;
    if (!this.awake) return;
    const h = 1/60;
    this.remainder = Math.min(this.remainder + Math.max(0,dt), 5*h);
    if (this.remainder < h) return;
    while (this.remainder >= h) {
      this.step(h,wind,state);
      this.remainder -= h;
    }
    const {position,uv} = this.geometry.attributes;
    for (let i=0; i<position.count; i++) {
      const d = this.displacement(uv.getX(i),1-uv.getY(i),this.offset);
      const j = 3*i, k = this.mix;
      const x = this.open[j] + k*(this.closed[j]-this.open[j]) + d.x;
      const y = this.open[j+1] + k*(this.closed[j+1]-this.open[j+1]) + d.y;
      const z = this.open[j+2] + k*(this.closed[j+2]-this.open[j+2]) + d.z;
      position.setXYZ(i,x,y,Math.max(z,this.clearance(x,y)));
    }
    position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }
}
