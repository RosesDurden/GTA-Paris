import {
  ACESFilmicToneMapping,
  HalfFloatType,
  PCFShadowMap,
  SRGBColorSpace,
  Vector2,
  WebGLRenderTarget,
  WebGLRenderer,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** Étalonnage : ombres bleutées, hautes lumières dorées, contraste doux et vignettage. */
const GradeShader = {
  name: 'Etalonnage',
  uniforms: { tDiffuse: { value: null }, drain: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float drain;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += mix(vec3(-0.012, 0.004, 0.030), vec3(0.030, 0.010, -0.028), smoothstep(0.1, 0.8, l));
      c = mix(vec3(l), c, 1.1 * (1.0 - drain * 0.85));
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      float v = length((vUv - 0.5) * vec2(1.05, 0.95));
      c *= 1.0 - smoothstep(0.42, 0.95, v) * (0.32 + drain * 0.4);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

/** Niveaux de qualité : échelle de rendu et bloom, du plus fin au plus léger. */
const LEVELS = [
  { ratio: 1, bloom: true },
  { ratio: 0.85, bloom: true },
  { ratio: 0.7, bloom: true },
  { ratio: 0.6, bloom: false },
] as const;

export class RenderPipeline {
  readonly renderer: WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private level = 0;
  private slow = 0;
  private average = 1 / 60;

  constructor(container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap a été retiré du moteur : PCFShadowMap est désormais le filtrage doux.
    this.renderer.shadowMap.type = PCFShadowMap;
    container.appendChild(this.renderer.domElement);
    const target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.bloom = new UnrealBloomPass(new Vector2(4, 4), 0.2, 0.45, 1.15);
    this.grade = new ShaderPass(GradeShader);
  }

  setScene(scene: Scene, camera: PerspectiveCamera): void {
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.grade);
  }

  /** Désaturation de l'image quand le joueur est à terre (0 à 1). */
  set drain(v: number) {
    this.grade.uniforms.drain!.value = v;
  }

  resize(width: number, height: number): void {
    const { ratio, bloom } = LEVELS[this.level] as (typeof LEVELS)[number];
    const pixelRatio = Math.min(window.devicePixelRatio, 1.5) * ratio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloom.enabled = bloom;
  }

  /** Baisse la résolution si la machine passe durablement sous 42 images par seconde. */
  adapt(dt: number): void {
    if (dt > 0.2) return;
    this.average += (dt - this.average) * 0.03;
    this.slow = this.average > 1 / 42 ? this.slow + dt : Math.max(0, this.slow - dt);
    if (this.slow > 3 && this.level < LEVELS.length - 1) {
      this.level++;
      this.slow = 0;
      this.average = 1 / 60;
      this.resize(window.innerWidth, window.innerHeight);
    }
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
