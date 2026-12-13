import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  PointLight,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';

const MAX_PARTICLES = 1100;
const MAX_TRACERS = 48;
const MAX_HOLES = 220;
const FORWARD = new Vector3(0, 0, 1);
const MAX_MARKS = 700;

export type ParticleKind = 'fumee' | 'poussiere' | 'etincelle' | 'feuille' | 'feu' | 'suie' | 'eclat' | 'flamme' | 'touche' | 'eau' | 'douille' | 'vapeur' | 'plume';

const PRESETS: Record<ParticleKind, { color: [number, number, number]; alpha: number; size: number; grow: number; life: number; gravity: number }> = {
  fumee: { color: [0.32, 0.31, 0.31], alpha: 0.4, size: 0.5, grow: 1.8, life: 1.6, gravity: -1.1 },
  poussiere: { color: [0.42, 0.37, 0.31], alpha: 0.26, size: 0.5, grow: 2.2, life: 1, gravity: -0.4 },
  etincelle: { color: [4, 2, 0.6], alpha: 1, size: 0.07, grow: 0, life: 0.45, gravity: 9 },
  feu: { color: [3.4, 1.25, 0.28], alpha: 0.85, size: 0.7, grow: 1.9, life: 0.6, gravity: -2.4 },
  suie: { color: [0.07, 0.065, 0.065], alpha: 0.55, size: 1.1, grow: 3.6, life: 2.6, gravity: -1.5 },
  eclat: { color: [0.6, 0.52, 0.42], alpha: 1, size: 0.06, grow: 0, life: 0.7, gravity: 10 },
  flamme: { color: [5, 3, 1.1], alpha: 1, size: 0.3, grow: 0.3, life: 0.05, gravity: 0 },
  touche: { color: [0.42, 0.3, 0.27], alpha: 0.6, size: 0.14, grow: 0.5, life: 0.4, gravity: 1.5 },
  eau: { color: [0.8, 0.86, 0.9], alpha: 0.5, size: 0.07, grow: 0.12, life: 1.05, gravity: 8.5 },
  douille: { color: [0.75, 0.52, 0.16], alpha: 1, size: 0.035, grow: 0, life: 0.9, gravity: 11 },
  vapeur: { color: [0.75, 0.72, 0.68], alpha: 0.1, size: 0.12, grow: 0.5, life: 1.5, gravity: -0.5 },
  plume: { color: [0.62, 0.63, 0.68], alpha: 0.9, size: 0.06, grow: 0, life: 1.6, gravity: 0.7 },
  feuille: { color: [0.62, 0.5, 0.16], alpha: 0.9, size: 0.11, grow: 0, life: 2.2, gravity: 1.2 },
};

/** Particules (fumée, poussière, étincelles) et traces de pneus. */
export class Effects {
  private readonly position = new Float32Array(MAX_PARTICLES * 3);
  private readonly color = new Float32Array(MAX_PARTICLES * 4);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly velocity = new Float32Array(MAX_PARTICLES * 3);
  private readonly age = new Float32Array(MAX_PARTICLES).fill(99);
  private readonly kind: ParticleKind[] = new Array<ParticleKind>(MAX_PARTICLES).fill('fumee');
  private readonly geometry = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly marks: InstancedMesh;
  private readonly m = new Matrix4();
  private readonly tracers: InstancedMesh;
  private readonly tracks: { a: Vector3; d: Vector3; length: number; age: number }[] = [];
  private readonly holes: InstancedMesh;
  private holeCursor = 0;
  private readonly flash = new PointLight(0xffb35c, 0, 20, 1.7);
  private flashDecay = 18;
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3();
  private cursor = 0;
  private markCursor = 0;

  constructor(scene: Scene) {
    for (const [name, array, n] of [
      ['position', this.position, 3],
      ['tint', this.color, 4],
      ['size', this.size, 1],
    ] as const)
      this.geometry.setAttribute(name, new BufferAttribute(array, n).setUsage(DynamicDrawUsage));
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { scale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec4 tint;
        attribute float size;
        uniform float scale;
        varying vec4 vTint;
        void main() {
          vTint = tint;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = min(220.0, size * scale / max(0.1, -mv.z));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vTint;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.2, d) * vTint.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vTint.rgb, a);
        }`,
    });
    const points = new Points(this.geometry, this.material);
    points.frustumCulled = false;
    this.marks = new InstancedMesh(
      new PlaneGeometry(0.2, 1).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: '#17161a', transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      MAX_MARKS,
    );
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.tracers = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: new Color(5, 3.4, 1.5), transparent: true, opacity: 0.85, depthWrite: false }), MAX_TRACERS);
    this.holes = new InstancedMesh(
      new PlaneGeometry(0.11, 0.11),
      new MeshBasicMaterial({ color: '#1d1916', transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      MAX_HOLES,
    );
    for (const mesh of [this.tracers, this.holes]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
    }
    scene.add(points, this.marks, this.tracers, this.holes, this.flash);
  }

  resize(height: number, fov: number): void {
    this.material.uniforms.scale!.value = height / (2 * Math.tan((fov * Math.PI) / 360));
  }

  emit(kind: ParticleKind, x: number, y: number, z: number, count: number, spread: number, vx = 0, vy = 0, vz = 0): void {
    for (let n = 0; n < count; n++) {
      const k = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      const r = (): number => (Math.random() - 0.5) * 2;
      this.position.set([x + r() * 0.2, y + r() * 0.1, z + r() * 0.2], k * 3);
      this.velocity.set([vx + r() * spread, vy + Math.random() * spread, vz + r() * spread], k * 3);
      this.age[k] = Math.random() * 0.15;
      this.kind[k] = kind;
    }
  }

  private light(x: number, y: number, z: number, intensity: number, decay: number): void {
    if (intensity < this.flash.intensity) return;
    this.flash.position.set(x, y, z);
    this.flash.intensity = intensity;
    this.flashDecay = decay;
  }

  /** Départ de coup : flamme, lueur et traînée lumineuse. */
  shot(x: number, y: number, z: number, d: { x: number; y: number; z: number }, length: number, shell: boolean): void {
    this.emit('flamme', x, y, z, 2, 0.3, d.x * 3, d.y * 3, d.z * 3);
    if (shell) this.emit('douille', x - d.x * 0.4, y, z - d.z * 0.4, 1, 0.4, -d.z * 1.8, 1.6, d.x * 1.8);
    this.light(x, y + 0.1, z, 26, 22);
    this.tracer(x, y, z, d, length);
  }

  tracer(x: number, y: number, z: number, d: { x: number; y: number; z: number }, length: number): void {
    if (length < 2) return;
    if (this.tracks.length >= MAX_TRACERS) this.tracks.shift();
    this.tracks.push({ a: new Vector3(x, y, z), d: new Vector3(d.x, d.y, d.z), length, age: 0 });
  }

  /** Impact sur une paroi : éclats, poussière et trace. */
  impact(h: { x: number; y: number; z: number; nx: number; ny: number; nz: number; kind: string }): void {
    if (h.kind === 'humain') {
      this.emit('touche', h.x, h.y, h.z, 4, 1.1, h.nx, 0.4, h.nz);
      return;
    }
    if (h.kind === 'voiture') {
      this.emit('etincelle', h.x, h.y, h.z, 5, 2.6, h.nx * 2, 0.6, h.nz * 2);
      return;
    }
    this.emit('eclat', h.x, h.y, h.z, 4, 1.7, h.nx * 2, 0.8 + h.ny, h.nz * 2);
    this.emit('poussiere', h.x, h.y, h.z, 1, 0.5, h.nx, h.ny * 0.5, h.nz);
    this.q.setFromUnitVectors(FORWARD, this.p.set(h.nx, h.ny, h.nz));
    this.m.compose(this.p.set(h.x + h.nx * 0.012, h.y + h.ny * 0.012, h.z + h.nz * 0.012), this.q, this.s.setScalar(0.7 + Math.random() * 0.6));
    this.holes.setMatrixAt(this.holeCursor, this.m);
    this.holeCursor = (this.holeCursor + 1) % MAX_HOLES;
    this.holes.count = Math.min(MAX_HOLES, this.holes.count + 1);
    this.holes.instanceMatrix.needsUpdate = true;
  }

  explosion(x: number, y: number, z: number, size = 1): void {
    this.emit('feu', x, y + 0.5, z, Math.round(26 * size), 5.5 * size, 0, 2.5, 0);
    this.emit('suie', x, y + 0.9, z, Math.round(16 * size), 2.6 * size, 0, 2.6, 0);
    this.emit('etincelle', x, y + 0.4, z, Math.round(26 * size), 10 * size, 0, 3, 0);
    this.emit('eclat', x, y + 0.3, z, Math.round(18 * size), 7 * size, 0, 3, 0);
    this.light(x, y + 1.6, z, 420 * size, 6);
  }

  skid(x0: number, z0: number, x1: number, z1: number): void {
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length < 0.02 || length > 3) return;
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    this.m.makeRotationY(yaw).scale({ x: 1, y: 1, z: length * 1.08 } as never).setPosition((x0 + x1) / 2, 0.024, (z0 + z1) / 2);
    this.marks.setMatrixAt(this.markCursor, this.m);
    this.markCursor = (this.markCursor + 1) % MAX_MARKS;
    this.marks.count = Math.min(MAX_MARKS, this.marks.count + 1);
    this.marks.instanceMatrix.needsUpdate = true;
  }

  private updateTracers(dt: number): void {
    const SPEED = 260;
    for (let k = this.tracks.length - 1; k >= 0; k--) {
      const t = this.tracks[k] as (typeof this.tracks)[number];
      t.age += dt;
      if (t.age * SPEED > t.length + 8 && t.age > 0.03) this.tracks.splice(k, 1);
    }
    this.tracks.forEach((t, k) => {
      const head = Math.min(t.length, t.age * SPEED + 5);
      const tail = Math.max(0, Math.min(head - 0.2, t.age * SPEED - 3));
      this.q.setFromUnitVectors(FORWARD, t.d);
      this.p.copy(t.a).addScaledVector(t.d, (head + tail) / 2);
      this.tracers.setMatrixAt(k, this.m.compose(this.p, this.q, this.s.set(0.018, 0.018, head - tail)));
    });
    this.tracers.count = this.tracks.length;
    this.tracers.instanceMatrix.needsUpdate = true;
    this.flash.intensity = this.flash.intensity < 0.2 ? 0 : this.flash.intensity * Math.exp(-this.flashDecay * dt);
  }

  update(dt: number): void {
    this.updateTracers(dt);
    for (let k = 0; k < MAX_PARTICLES; k++) {
      const p = PRESETS[this.kind[k] as ParticleKind];
      const age = (this.age[k] = (this.age[k] as number) + dt);
      if (age > p.life) {
        this.size[k] = 0;
        this.color[k * 4 + 3] = 0;
        continue;
      }
      const t = age / p.life;
      const o = k * 3;
      this.velocity[o + 1] = (this.velocity[o + 1] as number) - p.gravity * dt;
      for (let c = 0; c < 3; c++) this.position[o + c] = (this.position[o + c] as number) + (this.velocity[o + c] as number) * dt;
      if ((this.position[o + 1] as number) < 0.04) this.position[o + 1] = 0.04;
      this.color.set(p.color, k * 4);
      this.color[k * 4 + 3] = p.alpha * (1 - t) * Math.min(1, t * 8);
      this.size[k] = p.size + p.grow * t;
    }
    for (const name of ['position', 'tint', 'size']) (this.geometry.getAttribute(name) as BufferAttribute).needsUpdate = true;
  }
}
