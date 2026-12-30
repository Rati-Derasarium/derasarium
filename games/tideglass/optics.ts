// A single orthographic camera sees the actual stepped sides of each hex,
// turned brass socket, and raised light guide. Geometry units are hex pitches.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, LinearSRGBColorSpace, Matrix4,
  OrthographicCamera, Scene, ShaderMaterial, Vector2, WebGLRenderer,
} from 'three'
import type { TideglassEngine } from './engine'
import { layout, LIGHTS, TAU } from './layout'

type Ring = [radius: number, height: number, material: number]
const GLASS = 0, BRASS = 1, OXIDE = 2, CORE = 3, LIGHT = 4

// The profile is swept around a circle for sockets or along a filleted hex
// for tiles. Deliberately keep the transitions between bevels hard.
function turned(profile: Ring[], hex = false) {
  const xy: [number, number][] = []
  for (let i = 0; i < (hex ? 6 : 48); i++) {
    const angle = TAU * (i / (hex ? 6 : 48) + 0.25)
    if (!hex) xy.push([Math.cos(angle), Math.sin(angle)])
    else {
      for (let j = -2; j <= 2; j++) {
        xy.push([
          Math.cos(angle) * 0.894 + Math.cos(angle + j * TAU / 24) * 0.106,
          Math.sin(angle) * 0.894 + Math.sin(angle + j * TAU / 24) * 0.106,
        ])
      }
    }
  }
  const vertices: number[] = [], kinds: number[] = []
  function add(r: number, i: number, kind: number) {
    const [x, y] = xy[i % xy.length]
    vertices.push(x * profile[r][0], y * profile[r][0], profile[r][1])
    kinds.push(kind)
  }
  for (let j = 1; j < profile.length; j++) {
    const type = profile[j][2]
    for (let i = 0; i < xy.length; i++) {
      add(j - 1, i, type)
      add(j - 1, i + 1, type)
      add(j, i, type)
      if (profile[j][0] === 0) continue
      add(j, i, type)
      add(j - 1, i + 1, type)
      add(j, i + 1, type)
    }
  }
  return meshGeometry(vertices, kinds)
}

function guide() {
  const vertices: number[] = [], kinds: number[] = []
  // Crystal rod with a half-round cross section and a domed end.
  const levels = [[-0.085, 0.002], [-0.073, 0.044], [-0.044, 0.073], [0, 0.085],
    [1, 0.085], [1.044, 0.073], [1.073, 0.044], [1.085, 0.002]]
  function add(r: number, n: number) {
    const [x, rad] = levels[r], angle = n * Math.PI / 16
    vertices.push(x, rad * Math.cos(angle), 0.116 + rad * Math.sin(angle))
    kinds.push(LIGHT)
  }
  for (let j = 1; j < levels.length; j++) {
    for (let i = 0; i < 16; i++) {
      add(j - 1, i)
      add(j - 1, i + 1)
      add(j, i)
      add(j, i)
      add(j - 1, i + 1)
      add(j, i + 1)
    }
  }
  return meshGeometry(vertices, kinds)
}

function meshGeometry(vertices: number[], kinds: number[]) {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
  geo.setAttribute('kind', new BufferAttribute(new Float32Array(kinds), 1))
  geo.computeVertexNormals()
  return geo
}

const vertex = `
attribute float kind;
varying vec3 world, local, direction, tint;
varying float band, seat;
void main(){
  local = position;
  vec4 p = instanceMatrix * vec4(position, 1.);
  world = p.xyz;
  direction = mat3(instanceMatrix) * normal;
  tint = instanceColor;
  band = kind;
  seat = instanceMatrix[3].z;
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`

const fragment = `
varying vec3 world, local, direction, tint;
varying float band, seat;
uniform float time, night, flare;
uniform vec2 pointer;
float hash(vec2 p){
  vec3 s=fract(p.xyx*vec3(.1031,.1030,.0973));
  s+=dot(s,s.yzx+33.33);
  return fract((s.x+s.y)*s.z);
}
float noise(vec2 uv){
  vec2 p = floor(uv), w = fract(uv);
  w = w*w*(3.-2.*w);
  return mix(mix(hash(p),hash(p+vec2(1,0)),w.x),mix(hash(p+vec2(0,1)),hash(p+vec2(1)),w.x),w.y);
}
void main() {
  vec2 v = world.xy, uv = local.xy;
  float r = length(uv);
  float grain = hash(floor(v * 155.)) - .5;
  float patina = noise(v*8.)*.45 + noise(v*18.)*.33 + noise(v*55.)*.22;
  float ripples = sin(v.x*8. + sin(v.y*13.+time*.45)*1.6 + time*.3) +
                  sin(v.y*11. + v.x*4. + sin(v.x*6.+time*.21)*1.7 - time*.48);
  vec2 pan = pointer*0.07 + vec2(sin(time*.3),cos(time*.4))*.048;
  vec3 n = normalize(direction + vec3(uv*.12+pan + vec2(patina-.5,grain)*.045,0.));
  if(n.z < 0.) n=-n;
  vec3 eye = normalize(vec3(-v*.058,1.));
  vec3 refl = reflect(-eye,n);
  float facing = max(0.,dot(n,eye));
  float edge = pow(1.-facing,2.25);
  vec3 key = normalize(vec3(-.8,.52,.54));
  vec3 sky = mix(vec3(.56,.8,.98),vec3(.39,.66,1.),night);
  vec3 sun = mix(vec3(1.,.76,.43),vec3(.9,.93,1.),night*.82);
  float lit = max(0.,dot(n,key));
  float shine = pow(max(dot(key,refl),0.),25.);
  float line = exp(-abs(refl.y-.255+.07*sin(refl.x*6.))*29.);
  float sea = smoothstep(-.61,.66,refl.y);
  float beam = exp(-24.*abs(length(v)-flare)) * step(0.,flare);
  vec3 col;
  if(band<.5 && seat>-.08){
    // Thick, colored edge, a dark foot and a shallow lens across the face.
    float facet=1.-max(0.,n.z);
    float rim=smoothstep(.36,.54,r);
    float internal=pow(max(0.,ripples*.5),4.);
    vec3 glass=mix(vec3(.016,.066,.12), vec3(.098,.30,.338), patina+.18*uv.y);
    glass+=vec3(.025,.083,.13)*(internal + rim*.5);
    vec2 lens = uv + vec2(-.25,.32);
    float cloud = exp(-dot(lens,lens)*6.);
    glass += sky * (.043*cloud + .025*noise(v*4.+time*.05));
    col=glass*(.8+lit*.38)+grain*.038;
    col+=sky*(line*.082+edge*.62+facet*.18+shine*.69);
    col+=sun*(shine*1.16 + pow(lit,11.)*.61 + (1.-sea)*facet*.29);
    float depth = .08+.12*internal+.215*rim+edge*.24;
    col+=tint*depth;
    // A shallow horizon reflection refracts through the inset face.
    float horizon = v.y+.14*v.x+pan.y*2.+.09*noise(v*1.7+time*.02);
    col+=sky*exp(-abs(horizon-.42)*3.)*.09;
    col+=sun*exp(-length(v-vec2(-1.55,1.4)-pan*1.2)*1.5)*.11;
    col+=sky*beam*.65;
    // Recess and contact shadow beneath the fittings.
    float mount=seat>.026 ? .365 : seat>.008 ? .222 : 0.;
    float ao = exp(-max(0.,length(uv-vec2(.018,-.032))-mount)*19.)*step(.001,mount);
    col*=1.-.6*ao;
  }else if(band>3.5){
    float z = clamp((local.z-.116)/.085,0.,1.);
    float pulse = pow(.5+.5*cos((local.x - time*1.25)*6.283185),12.);
    float flareLine = .32*pow(max(n.y,0.),2.)*z;
    col=tint*(.43+.65*z) + vec3(1.,.99,.94)*(.53*pow(z,16.) + pulse*.4*z+flareLine);
    col+=sky*pow(max(dot(refl,normalize(vec3(-.1,.75,.6))),0.),14.)*.6;
    // Twin brass ferrules clamp each guide at the tile boundary.
    float ferrule = abs(abs(local.x-.5)-.031);
    vec3 brass = vec3(.31,.16,.06)+vec3(.59,.52,.32)*z*z + .31*sky*pow(z,13.);
    col=mix(col,brass,1.-smoothstep(.009,.016,ferrule));
    col=mix(vec3(.52,.34,.15)*(.6+lit),col,smoothstep(0.,.38,z));
  }else if(band>2.5){
    col=tint*(.54+facing*.26+.24*patina)+sky*line*.42+sun*shine;
  }else if((band>1.5 && band<2.5) || seat<-.08){
    col=vec3(.08,.089,.095)*(.7+patina*.7)+grain*.055;
    col+=sky*(pow(lit,8.)*.23+edge*.21)+tint*.045;
  }else{
    vec3 gold=mix(vec3(.22,.107,.057),vec3(1.,.74,.37),.68*patina+.36*lit);
    float scratch=noise(vec2(r*810.,v.x*3.));
    float knurl = .5+.5*cos(atan(uv.y,uv.x)*120.);
    col=gold*(.3+.79*lit+.2*sea+line*.79+grain*.13+scratch*.18);
    if(r>.349 && r<.40) col*=.74+.29*knurl;
    col+=sun*shine*1.45 + sky*(edge*.65+line*.24);
    col+=tint*(.04+edge*.31);
  }
  gl_FragColor=vec4(col,1.);
}
`

export class GlassBench {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30)
  private shader = new ShaderMaterial({
    side: DoubleSide, vertexShader: vertex, fragmentShader: fragment,
    uniforms: { time: { value: 0 }, pointer: { value: new Vector2() }, night: { value: 0 }, flare: { value: -1 } },
  })
  private tiles = new InstancedMesh(turned([
    [0.565, -0.07, OXIDE], [0.562, -0.02, OXIDE], [0.551, 0.015, BRASS],
    [0.545, 0.026, OXIDE], [0.54, 0.043, GLASS], [0.515, 0.078, GLASS],
    [0.502, 0.087, GLASS], [0.476, 0.091, GLASS], [0.421, 0.102, GLASS],
    [0, 0.116, GLASS],
  ], true), this.shader, 61)
  private sockets = new InstancedMesh(turned([
    [0.409, 0.117, OXIDE], [0.40, 0.162, OXIDE], [0.389, 0.19, BRASS],
    [0.361, 0.201, BRASS], [0.35, 0.195, OXIDE], [0.343, 0.207, BRASS],
    [0.325, 0.221, BRASS], [0.314, 0.223, CORE], [0.296, 0.236, CORE],
    [0.274, 0.249, CORE], [0, 0.28, CORE],
  ]), this.shader, 32)
  private strands = new InstancedMesh(guide(), this.shader, 61)
  private pieces = [this.tiles, this.sockets, this.strands]
  private colors = LIGHTS.map(c => new Color().setHex(parseInt(c.slice(1), 16), LinearSRGBColorSpace))
  private blank = new Color(0)
  private span = 1

  private fallback: () => void

  constructor(canvas: HTMLCanvasElement, fallback: () => void) {
    this.fallback = fallback
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
    this.renderer.setClearColor(0, 0)
    this.renderer.debug.onShaderError = () => fallback()
    this.camera.position.z = 15
    for (const part of this.pieces) {
      part.frustumCulled = false
      part.setColorAt(0, this.blank)
      this.scene.add(part)
    }
  }

  resize(size: number) {
    this.renderer.setSize(size, size, false)
  }

  place(engine: TideglassEngine) {
    const { cells, xy, step } = layout(engine.puzzle, 1)
    this.span = 1 / step
    this.camera.top = this.camera.right = this.span / 2
    this.camera.left = this.camera.bottom = -this.span / 2
    this.camera.updateProjectionMatrix()
    let t = 0, b = 0, k = 0
    const pose = new Matrix4(), hue = new Color()
    for (const id of cells) {
      const { x, y } = xy[id]
      const cx = (x - 0.5) / step, cy = (0.5 - y) / step
      const index = engine.owners[id]
      const lit = engine.paths.findIndex(path => path.includes(id))
      const bevel = index < 0 ? 0 : engine.terminal(index, id) ? 1 : 0.611
      const lift = index === -2 ? -0.114 : bevel * 0.032
      pose.makeTranslation(cx, cy, lift)
      this.tiles.setMatrixAt(t, pose)
      this.tiles.setColorAt(t++, lit !== -1 ? this.colors[lit] :
        index >= 0 ? hue.copy(this.colors[index]).multiplyScalar(0.21) : this.blank)
      if (bevel) {
        pose.makeScale(bevel, bevel, 1).setPosition(cx, cy, lift)
        this.sockets.setMatrixAt(b, pose)
        this.sockets.setColorAt(b++, this.colors[index])
      }
    }
    engine.paths.forEach((path, i) => {
      for (let j = 1; j < path.length; j++) {
        const p = xy[path[j - 1]], q = xy[path[j]]
        pose.makeRotationZ(Math.atan2(p.y - q.y, q.x - p.x)).setPosition((p.x - 0.5) / step, (0.5 - p.y) / step, 0)
        this.strands.setMatrixAt(k, pose)
        this.strands.setColorAt(k++, this.colors[i])
      }
    })
    this.tiles.count = t
    this.sockets.count = b
    this.strands.count = k
    for (const part of this.pieces) {
      part.instanceMatrix.needsUpdate = true
      if (part.instanceColor) part.instanceColor.needsUpdate = true
    }
  }

  render(time: number, x: number, y: number, dark: boolean, flash: number) {
    if (this.renderer.getContext().isContextLost()) return this.fallback()
    const u = this.shader.uniforms
    u.time.value = time
    u.pointer.value.set(x, y)
    u.night.value = dark ? 1 : 0
    u.flare.value = flash < 1 ? this.span * flash * 0.52 : -1
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    for (const part of this.pieces) {
      part.geometry.dispose()
      part.dispose()
    }
    this.shader.dispose()
    this.renderer.dispose()
  }
}
