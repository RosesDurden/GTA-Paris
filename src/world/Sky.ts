import {
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type WebGLRenderer,
} from 'three';

/** Direction vers le soleil : bas sur l'ouest-sud-ouest, presque dans l'axe de l'avenue de la tour. */
export const SUN_DIRECTION = new Vector3(-0.88, 0.4, 0.3).normalize();
const SHADOW_EXTENT = 85;
const SHADOW_MAP = 3072;

const skyMaterial = (): ShaderMaterial =>
  new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sun: { value: SUN_DIRECTION } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sun;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
        return v;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float toSun = max(dot(d, sun), 0.0);
        vec3 zenith = vec3(0.20, 0.36, 0.62);
        vec3 mid = vec3(0.62, 0.66, 0.70);
        vec3 horizon = mix(vec3(0.80, 0.66, 0.54), vec3(1.35, 0.82, 0.42), pow(toSun, 3.0));
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.22, h));
        col = mix(col, zenith, smoothstep(0.15, 0.75, h));
        // Voile de cirrus éclairé par en dessous.
        vec2 uv = d.xz / (h + 0.12);
        float c = smoothstep(0.50, 0.82, fbm(uv * vec2(0.9, 1.7) + 3.0)) * smoothstep(0.02, 0.2, h);
        vec3 cloud = mix(vec3(0.86, 0.78, 0.76), vec3(1.9, 1.2, 0.72), pow(toSun, 2.0));
        col = mix(col, cloud, c * 0.6);
        // Halo et disque solaire.
        col += vec3(1.0, 0.55, 0.22) * pow(toSun, 12.0) * 0.28;
        col += vec3(1.0, 0.72, 0.40) * pow(toSun, 120.0) * 0.6;
        col += vec3(14.0, 10.0, 6.0) * smoothstep(0.9993, 0.9997, dot(d, sun));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

/** Ciel, brouillard et lumière de fin d'après-midi. */
export class Sky {
  private readonly dome: Mesh;
  private readonly sun: DirectionalLight;
  private readonly hemisphere: HemisphereLight;
  private readonly scene: Scene;
  private inside = false;
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly focus = new Vector3();

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.dome = new Mesh(new SphereGeometry(2200, 32, 20), skyMaterial());
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);
    scene.fog = new FogExp2(new Color(0.8, 0.63, 0.47).getHex(), 0.00125);

    // Le même ciel sert de carte d'environnement : reflets dorés sur vitres et carrosseries.
    const pmrem = new PMREMGenerator(renderer);
    const probe = new Scene();
    probe.add(new Mesh(new SphereGeometry(50, 32, 20), skyMaterial()));
    scene.environment = pmrem.fromScene(probe, 0.02).texture;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.hemisphere = new HemisphereLight(0xd2d3dc, 0x9a7a56, 0.95);
    this.scene = scene;
    scene.add(this.hemisphere);
    this.sun = new DirectionalLight(0xffc887, 4.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -SHADOW_EXTENT;
    cam.right = cam.top = SHADOW_EXTENT;
    cam.near = 1;
    cam.far = 520;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 2.2;
    scene.add(this.sun, this.sun.target);
    this.right.crossVectors(new Vector3(0, 1, 0), SUN_DIRECTION).normalize();
    this.up.crossVectors(SUN_DIRECTION, this.right);
  }

  /** Scène d'intérieur : plus de soleil ni de ciel, seules les lampes de la pièce éclairent. */
  interior(on: boolean): void {
    if (on === this.inside) return;
    this.inside = on;
    this.sun.intensity = on ? 0 : 4.6;
    this.hemisphere.intensity = on ? 0.55 : 0.95;
    this.scene.environmentIntensity = on ? 0 : 0.55;
  }

  /** Recentre l'ombre sur le joueur, calée sur les texels pour éviter le scintillement. */
  update(x: number, z: number, cameraPosition: Vector3): void {
    this.dome.position.copy(cameraPosition);
    const texel = (2 * SHADOW_EXTENT) / SHADOW_MAP;
    this.focus.set(x, 0, z);
    const r = Math.round(this.focus.dot(this.right) / texel) * texel;
    const u = Math.round(this.focus.dot(this.up) / texel) * texel;
    const d = this.focus.dot(SUN_DIRECTION);
    this.focus.set(0, 0, 0).addScaledVector(this.right, r).addScaledVector(this.up, u).addScaledVector(SUN_DIRECTION, d);
    this.sun.target.position.copy(this.focus);
    this.sun.position.copy(this.focus).addScaledVector(SUN_DIRECTION, 260);
    this.sun.target.updateMatrixWorld();
  }
}
