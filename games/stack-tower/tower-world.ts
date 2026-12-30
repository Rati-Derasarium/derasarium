import * as T from "three";
import type { TowerBlock } from "@derasarium/shared";
import { CAMERA_Y, ELEVATION, HOVER, SLAB, smooth, type View } from "./scene-art";
import { floorGeometry } from "./floor-geometry";
import { FloorMaterial } from "./floor-material";
import { terrace } from "./terrace";
import { gulls } from "./gulls";

export const STORED_LEVELS = 224;
const MAX_VISIBLE = STORED_LEVELS + 12; // including the lift and falling offcuts
const SPARKS = 92;
const BEACONS = 8;
export type Storey = {
  block: TowerBlock;
  y: number;
  part: 0 | 1 | 2 | 3; // landed, moving, cut, terrace
  rotation?: [number, number, number];
};
export type SceneFrame = {
  view: View;
  floors: Storey[];
  top: TowerBlock;
  lift?: Storey;
  contact: number;
  milestone: boolean;
  altitude: number;
  seconds: number;
};

function sparks() {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(new Float32Array((SPARKS + BEACONS) * 3), 3));
  const material = new T.ShaderMaterial({
    uniforms: { amount: { value: 1 }, scale: { value: 1 }, beacons: { value: 0 } },
    vertexShader: `
      uniform float scale, beacons;
      varying float light;
      void main(){
        float id = float(gl_VertexID);
        light = id < beacons ? (id < 4. ? 1. : 2.) : 0.;
        gl_PointSize = max(1.,scale * (light > 0. ? 41. : 5. + mod(id, 6.)));
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform float amount;
      varying float light;
      void main(){
        vec2 p = gl_PointCoord-.5;
        float r = dot(p,p);
        if (light > 0.) {
          vec3 c = light > 1.5 ? vec3(1.,.59,.19) : vec3(.16,1.,.84);
          float haze = .23 * exp(-r*22.) + .44 * exp(-r*177.);
          gl_FragColor = vec4(c,haze * (1.-smoothstep(.17,.25,r)));
        } else {
          gl_FragColor = vec4(1.,.74,.31,amount * (exp(-r*116.) + .24*exp(-r*16.)));
        }
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  return new T.Points(geometry, material);
}

export class TowerWorld {
  private readonly renderer: T.WebGLRenderer;
  private readonly scene = new T.Scene();
  private readonly camera = new T.Camera();
  private readonly shape = floorGeometry();
  private readonly sizes = new T.InstancedBufferAttribute(new Float32Array(MAX_VISIBLE * 4), 4);
  private readonly above = new T.InstancedBufferAttribute(new Float32Array(MAX_VISIBLE * 4), 4);
  private readonly finish = new FloorMaterial();
  private readonly garden = terrace(this.finish);
  private readonly birds = gulls();
  private readonly building = new T.InstancedMesh(this.shape, this.finish, MAX_VISIBLE);
  private readonly transform = new T.Object3D();
  private readonly lights = sparks();
  readonly canvas: HTMLCanvasElement;
  lost = false;

  constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    this.renderer.setClearColor(0, 0);
    canvas.addEventListener("webglcontextlost", this.onLoss);
    canvas.addEventListener("webglcontextrestored", this.onRestore);
    this.shape.setAttribute("footprint", this.sizes.setUsage(T.DynamicDrawUsage));
    this.shape.setAttribute("above", this.above.setUsage(T.DynamicDrawUsage));
    this.building.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.building.frustumCulled = this.lights.frustumCulled = false;
    this.scene.add(this.building, this.garden, this.birds, this.lights);
    // Queue every program before uploading photos. The driver can link them
    // in parallel during setup, including the lobby wait in Classic.
    if (this.renderer.extensions.has("KHR_parallel_shader_compile")) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private readonly onLoss = (event: Event): void => {
    event.preventDefault();
    this.lost = true;
    this.canvas.style.visibility = "hidden";
    // Detach this context's resource listeners before Three creates new
    // caches on restore. CPU geometry and source images remain reusable.
    this.releaseBuffers();
  };

  private readonly onRestore = (): void => {
    this.lost = false;
    this.canvas.style.visibility = "";
  };

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setDrawingBufferSize(width, height, dpr);
  }

  private impact({ top, lift, contact, milestone, view }: SceneFrame): void {
    const lights = this.lights;
    const burst = contact >= 0 && contact < 0.78;
    lights.visible = !!lift || burst;
    if (!lights.visible) return;
    const positions = lights.geometry.getAttribute("position");
    const beacons = lift ? BEACONS : 0;
    if (lift) {
      for (let i = 0; i < beacons; ++i) {
        const b = i < 4 ? lift.block : top;
        const y = i < 4 ? lift.y : lift.y - SLAB - HOVER;
        positions.setXYZ(
          i,
          b.x + (i % 2 ? -1 : 1) * (b.w / 2 - 2),
          y + SLAB / 2 + 0.7,
          b.z + (i % 4 < 2 ? -1 : 1) * (b.d / 2 - 2),
        );
      }
    }
    lights.geometry.setDrawRange(0, beacons + (burst ? SPARKS : 0));
    const t = contact;
    // Spark origins follow the perimeter of the accepted cut, including very thin floors.
    for (let i = 0; burst && i < SPARKS; i++) {
      const phase = ((i * 0.61803399) % 1) * 2 - 1;
      const dir = i % 4 < 2 ? 1 : -1;
      const s = (i * 0.3247) % 1;
      const x = i % 2 ? dir : phase;
      const z = i % 2 ? phase : dir;
      const push = t * (32 + s * (milestone ? 180 : 85));
      const y = SLAB * (top.level - 0.4) + (44 + ((i * 0.754878) % 1) * 171) * t - 246 * t * t;
      positions.setXYZ(i + beacons, top.x + x * (top.w * 0.5 + push), y, top.z + z * (top.d * 0.5 + push));
    }
    positions.needsUpdate = true;
    lights.material.uniforms.beacons.value = beacons;
    lights.material.uniforms.amount.value = 1 - smooth(0.02, 0.78, t);
    lights.material.uniforms.scale.value = this.renderer.getPixelRatio() * Math.min(1.5, view.scale);
  }

  draw(frame: SceneFrame): void {
    const { view: v, floors, lift, top, contact, altitude } = frame;
    const camera = this.camera;
    // Shift the lens vertically. Parallel verticals keep the drop line exact
    // even as near and far facades converge. Classic has zero perspective.
    const fy = (2 * v.scale) / v.height;
    camera.position.set(v.x, v.y, v.z);
    camera.rotation.y = Math.atan2(v.sin, v.cos);
    camera.projectionMatrix.set(
      (2 * v.scale) / v.width,
      0,
      0,
      0,
      0,
      CAMERA_Y * fy,
      -ELEVATION * fy,
      0,
      0,
      0,
      -1 / 1200,
      0,
      0,
      0,
      -v.perspective,
      1,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    this.finish.sync(this.renderer);
    const u = this.finish.uniforms;
    const distance = v.perspective ? 1 / v.perspective : 1800;
    u.uEye.value.set(v.x + v.sin * distance, v.y + (ELEVATION / CAMERA_Y) * distance, v.z + v.cos * distance);
    u.uWeather.value.set(smooth(26, 57, altitude), smooth(67, 159, altitude));
    u.uHeight.value = top.level;
    u.uPulse.value = contact >= 0 ? 1 - smooth(0, 0.43, contact) : 0;
    u.uBottom.value = lift ? lift.y - SLAB / 2 : -1e6;
    if (lift) u.uMoving.value.set(lift.block.x, lift.block.z, lift.block.w / 2, lift.block.d / 2);

    this.building.count = Math.min(floors.length, MAX_VISIBLE);
    for (let i = 0; i < this.building.count; ++i) {
      const { block: b, y, rotation, part } = floors[floors.length - 1 - i];
      this.transform.position.set(b.x, y, b.z);
      if (rotation) this.transform.rotation.set(...rotation);
      else this.transform.rotation.set(0, 0, 0);
      this.transform.updateMatrix();
      this.building.setMatrixAt(i, this.transform.matrix);
      this.sizes.setXYZW(i, b.w / 2, b.d / 2, b.level, part);
      const next = floors[floors.length - i];
      if (part === 0 && next?.part === 0) {
        const roof = next.block;
        this.above.setXYZW(i, roof.x, roof.z, roof.w / 2, roof.d / 2);
      } else this.above.setXYZW(i, 0, 0, 0, 0);
    }
    this.building.instanceMatrix.needsUpdate = this.sizes.needsUpdate = this.above.needsUpdate = true;
    this.garden.visible = floors[0]?.block.level <= -1;
    this.birds.visible = frame.seconds >= 0 && frame.seconds < 17 && altitude < 24;
    this.birds.material.uniforms.time.value = frame.seconds;
    this.impact(frame);
    this.renderer.render(this.scene, camera);
  }

  private releaseBuffers(): void {
    this.finish.dispose();
    this.shape.dispose();
    this.building.dispose();
    this.garden.geometry.dispose();
    this.garden.material.dispose();
    this.birds.geometry.dispose();
    this.birds.material.dispose();
    this.birds.dispose();
    this.lights.geometry.dispose();
    this.lights.material.dispose();
  }

  dispose(): void {
    this.canvas.removeEventListener("webglcontextlost", this.onLoss);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestore);
    if (!this.lost) this.releaseBuffers();
    this.renderer.dispose();
    if (!this.lost) this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
