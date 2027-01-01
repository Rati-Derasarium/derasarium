import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Fighter } from './types'

type Vec = [number, number, number]
type Profile = [number, number][]
type Paint = {
  dark: number; cloth: number; trim: number; shell: number; plate: number
  edge: number; light: number; scarf: number; lining: number
}

const pilot: Paint = {
  dark: 0x172737, cloth: 0x304351, trim: 0xf1b94d, shell: 0x168879, plate: 0xffefcf,
  edge: 0x09534d, light: 0x91f1ca, scarf: 0xffad26, lining: 0xde6b1f,
}
const rivals: Paint[] = [
  { dark: 0x2c263b, cloth: 0x433240, trim: 0xff9b5e, shell: 0xdb4f35, plate: 0xff8060, edge: 0x8c302a, light: 0xffdd8c, scarf: 0xe44a54, lining: 0x822740 },
  { dark: 0x362339, cloth: 0x543040, trim: 0xffae5d, shell: 0xb73439, plate: 0xee6049, edge: 0x732736, light: 0xffca87, scarf: 0x932a44, lining: 0x581c3b },
  { dark: 0x242333, cloth: 0x433949, trim: 0xfbb051, shell: 0xd75730, plate: 0xffa54f, edge: 0x9c3826, light: 0xfff0b0, scarf: 0xfa7132, lining: 0xa23535 },
]
const down = new T.Vector3(0, -1, 0)
const mix = T.MathUtils.lerp
const clamp = T.MathUtils.clamp
const smoothstep = T.MathUtils.smoothstep

function bone(parent: T.Group, x = 0, y = 0, z = 0) {
  const result = new T.Group()
  parent.add(result)
  result.position.set(x, y, z)
  return result
}

function sculpture(parent: T.Group, material: T.Material) {
  const pieces: T.BufferGeometry[] = []
  function piece(shape: T.BufferGeometry, color: number, position: Vec, scale: Vec, turn: Vec = [0, 0, 0]) {
    const geometry = shape.index ? shape.toNonIndexed() : shape
    if (geometry !== shape) shape.dispose()
    geometry.scale(...scale)
    geometry.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]).translate(...position)
    geometry.deleteAttribute('uv')
    const tint = new T.Color(color)
    const points = geometry.getAttribute('position')
    const normals = geometry.getAttribute('normal')
    const colors = new Float32Array(points.count * 3)
    for (let i = 0; i < points.count; i++) {
      const light = 0.92 + 0.08 * normals.getY(i) + 0.04 * normals.getZ(i)
      colors[i * 3] = tint.r * light
      colors[i * 3 + 1] = tint.g * light
      colors[i * 3 + 2] = tint.b * light
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    pieces.push(geometry)
  }
  return {
    oval(color: number, position: Vec, scale: Vec, turn?: Vec) {
      piece(new T.SphereGeometry(1, 13, 9), color, position, scale, turn)
    },
    plate(color: number, position: Vec, size: Vec, turn?: Vec) {
      piece(new T.IcosahedronGeometry(1, 1), color, position, size, turn)
    },
    loft(color: number, profile: Profile, position: Vec, depth = 1, turn?: Vec) {
      const rings = profile.map(([y, radius]) => new T.Vector2(radius, y))
      piece(new T.LatheGeometry(rings, 12), color, position, [1, 1, depth], turn)
    },
    sweep(color: number, start: Vec, middle: Vec, end: Vec, width: number, depth = 1) {
      const path = new T.QuadraticBezierCurve3(new T.Vector3(...start), new T.Vector3(...middle), new T.Vector3(...end))
      const shape = new T.TubeGeometry(path, 8, width, 8, false)
      const positions = shape.getAttribute('position')
      for (let i = 0; i <= 8; i++) {
        const t = i / 8
        const center = path.getPoint(t)
        const taper = (1 - t) ** 0.72 * (0.69 + 1.1 * Math.sin(t * Math.PI)) + 0.015
        for (let side = 0; side <= 8; side++) {
          const j = i * 9 + side
          positions.setXYZ(j,
            center.x + (positions.getX(j) - center.x) * taper,
            center.y + (positions.getY(j) - center.y) * taper,
            center.z + (positions.getZ(j) - center.z) * taper * depth,
          )
        }
      }
      shape.computeVertexNormals()
      piece(shape, color, [0, 0, 0], [1, 1, 1])
    },
    seal() {
      const geometry = mergeGeometries(pieces)
      for (const part of pieces) part.dispose()
      parent.add(new T.Mesh(geometry, material))
    },
  }
}

function makeBody(body: T.Group, material: T.Material, p: Paint, id: number) {
  const m = sculpture(body, material)
  const width = id === 2 ? 1.2 : id === 1 ? 0.91 : 1
  m.loft(p.dark, [[-.12, 0], [-.116, .15], [-.076, .194], [.03, .189], [.092, .14], [.11, 0]], [0, 0, 0], .70)
  m.loft(p.cloth, [[-.015, 0], [0, .156], [.13, .185], [.29, .244 * width], [.365, .223 * width], [.425, .109], [.43, 0]], [0, 0, 0], .69)
  m.loft(p.edge, [[.03, 0], [.049, .164], [.21, .204 * width], [.337, .244 * width], [.392, .172], [.403, 0]], [0, 0, 0], .77)
  m.loft(p.shell, [[.10, 0], [.109, .175], [.257, .227 * width], [.343, .224 * width], [.389, .125], [.39, 0]], [0, 0, .012], .76)
  m.oval(p.dark, [0, .31, .15], [.207 * width, .095, .032])
  for (const s of [-1, 1]) {
    m.plate(p.plate, [s * .099 * width, .328, .157], [.109 * width, .076, .044], [0, s * .38, -s * .12])
    m.plate(p.trim, [s * .139 * width, .271, .155], [.055, .014, .018], [0, 0, s * .24])
    m.oval(p.edge, [s * .136, .155, .094], [.041, .065, .035], [0, 0, -s * .26])
    m.plate(p.plate, [s * .158, .01, .087], [.052, .073, .045], [0, s * .32, s * .35])
  }
  m.plate(p.trim, [0, .302, .189], [.063, .071, .024])
  m.plate(p.light, [0, .305, .210], [.037, .046, .018])
  m.loft(p.dark, [[-.003, 0], [.006, .171], [.067, .174], [.075, 0]], [0, 0, 0], .76)
  m.plate(p.trim, [0, .038, .139], [.069, .047, .027])
  m.plate(p.edge, [0, .038, .161], [.043, .029, .011])
  m.oval(p.trim, [0, .038, .173], [.014, .014, .008])
  m.oval(p.plate, [0, .334, -.117], [.157 * width, .087, .039])
  m.oval(p.edge, [0, .334, -.145], [.091, .062, .023])
  m.oval(p.dark, [0, .445, 0], [.095, .104, .083])
  m.loft(p.lining, [[.382, 0], [.389, .119], [.425, .143], [.475, .116], [.485, 0]], [0, 0, .015], .84, [0, 0, -.15])
  m.loft(p.scarf, [[.403, 0], [.412, .13], [.45, .138], [.49, .101], [.496, 0]], [-.01, 0, .019], .86, [0, 0, .16])
  m.oval(p.scarf, [-.101, .439, .061], [.065, .058, .064], [.12, -.1, .4])
  m.seal()
}

function makePilotHead(head: T.Group, material: T.Material, p: Paint) {
  const m = sculpture(head, material)
  const hair = 0x192434
  const glint = 0x293e51
  const skin = 0xf9bc93
  m.oval(0xce7c64, [0, .185, .011], [.229, .204, .185])
  m.oval(skin, [0, .235, .055], [.23, .218, .183])
  m.oval(0xffcb9e, [0, .13, .101], [.174, .105, .139])
  m.oval(hair, [0, .31, -.037], [.254, .209, .205])
  m.oval(hair, [0, .381, .029], [.248, .124, .203], [0, 0, -.17])
  m.oval(p.edge, [0, .311, .097], [.236, .057, .16])
  m.oval(p.shell, [0, .326, .104], [.232, .039, .16])
  m.plate(p.trim, [0, .329, .254], [.052, .035, .019])
  m.plate(p.plate, [0, .337, .269], [.029, .021, .01])
  for (const s of [-1, 1]) {
    const twist = s * .29
    m.oval(skin, [s * .224, .174, .032], [.046, .061, .031], [0, 0, s * .25])
    m.oval(0xc5735a, [s * .243, .174, .052], [.018, .032, .013])
    m.oval(p.trim, [s * .244, .133, .051], [.022, .015, .023])
    m.oval(0x4a3240, [s * .097, .226, .212], [.081, .052, .024], [0, twist, s * .14])
    m.oval(0xfffbec, [s * .097, .221, .224], [.067, .038, .020], [0, twist, s * .14])
    m.oval(0x326b64, [s * .087 + .009, .219, .241], [.032, .038, .012], [0, twist, 0])
    m.oval(0x192630, [s * .087 + .011, .220, .251], [.017, .026, .009], [0, twist, 0])
    m.oval(0xffffff, [s * .087 + .002, .231, .258], [.010, .012, .005])
    m.oval(hair, [s * .104, .283, .224], [.081, .015, .013], [0, twist, s * .22])
    m.oval(0xeb8f78, [s * .133, .156, .209], [.038, .017, .010], [0, twist, s * .21])
    m.sweep(hair, [s * .186, .356, .113], [s * .237, .294, .117], [s * .218, .184, .133], .042)
  }
  m.oval(0xffcb9e, [0, .168, .233], [.034, .042, .037], [.26, 0, .14])
  m.oval(0x9d574d, [0, .100, .219], [.039, .009, .011], [0, 0, .13])
  m.oval(0xffd4ad, [0, .085, .218], [.026, .006, .008])

  m.sweep(hair, [.143, .405, .133], [.011, .606, .144], [-.276, .573, .053], .107, 1.06)
  m.sweep(glint, [.159, .429, .098], [-.024, .586, .13], [-.245, .578, .073], .046)
  m.sweep(hair, [.065, .413, -.021], [-.132, .588, -.132], [-.336, .496, -.187], .107, 1.15)
  m.sweep(glint, [-.036, .442, -.076], [-.195, .55, -.139], [-.326, .502, -.181], .059)
  m.sweep(hair, [-.106, .378, -.075], [-.247, .461, -.189], [-.343, .388, -.217], .094)
  m.sweep(hair, [-.122, .392, .114], [-.249, .462, .169], [-.326, .426, .08], .07)
  m.sweep(glint, [.129, .411, .12], [.042, .45, .239], [-.092, .325, .255], .058)
  m.sweep(hair, [.193, .396, .126], [.154, .427, .222], [.078, .345, .268], .056)
  m.sweep(hair, [.137, .385, -.09], [.076, .461, -.204], [-.108, .437, -.254], .076)
  m.seal()
}

function makeRivalHead(head: T.Group, material: T.Material, p: Paint, id: number) {
  const m = sculpture(head, material)
  const breadth = id === 2 ? 1.12 : id === 1 ? .93 : 1
  m.oval(p.dark, [0, .232, 0], [.245 * breadth, .231, .197])
  m.plate(p.edge, [0, .243, -.007], [.269 * breadth, .253, .213])
  m.oval(p.shell, [0, .305, -.004], [.253 * breadth, .197, .213], [0, 0, -.06])
  m.plate(p.plate, [0, .367, .106], [.203 * breadth, .124, .126])
  m.plate(p.dark, [0, .235, .139], [.233 * breadth, .124, .11])
  m.plate(p.shell, [0, .10, .080], [.184 * breadth, .107, .139])
  m.plate(p.plate, [0, .095, .156], [.097, .081, .074])
  m.plate(p.trim, [0, .179, .224], [.033, .055, .023])
  for (const s of [-1, 1]) {
    const pivot = s * breadth
    m.plate(p.edge, [pivot * .176, .157, .122], [.063, .09, .071], [0, s * .27, -s * .25])
    m.plate(p.plate, [pivot * .183, .163, .154], [.039, .063, .053], [0, s * .27, -s * .25])
    m.oval(p.shell, [pivot * .221, .243, .017], [.055, .082, .080])
    m.oval(p.trim, [pivot * .248, .243, .026], [.033, .056, .052])
    m.oval(p.dark, [pivot * .270, .242, .035], [.017, .036, .031])
    m.plate(p.trim, [pivot * .103, .243, .209], [.099, .033, .027], [0, s * .33, s * .22])
    m.plate(p.light, [pivot * .105, .249, .226], [.075, .014, .012], [0, s * .33, s * .22])
  }
  if (id === 1) {
    m.sweep(p.shell, [0, .423, .101], [-.025, .618, .034], [-.104, .545, -.232], .094, 1.1)
    m.sweep(p.plate, [.006, .452, .113], [-.016, .597, .038], [-.082, .554, -.181], .045)
    for (const s of [-1, 1]) m.sweep(p.trim, [s * .215, .296, -.043], [s * .282, .406, -.139], [s * .293, .429, -.273], .047)
  } else if (id === 2) {
    for (const s of [-1, 1]) {
      m.sweep(p.edge, [s * .195, .331, -.037], [s * .303, .428, -.081], [s * .321, .575, -.105], .082)
      m.sweep(p.trim, [s * .226, .355, -.006], [s * .318, .446, -.051], [s * .323, .577, -.103], .055)
    }
  } else {
    m.sweep(p.dark, [0, .434, -.022], [-.032, .621, -.064], [-.10, .635, -.234], .109, .85)
    m.sweep(p.plate, [0, .414, .046], [-.038, .608, -.031], [-.10, .632, -.215], .082)
    m.sweep(p.trim, [0, .419, .07], [-.044, .574, -.026], [-.086, .605, -.17], .039)
  }
  m.plate(p.trim, [0, .355, .214], [.039, .039, .016])
  m.plate(p.light, [0, .358, .226], [.022, .024, .009])
  m.seal()
}

type Limb = {
  upper: T.Group; lower: T.Group; end: T.Group; anchor: T.Vector3
  upperLength: number; lowerLength: number; side: number
}

function makeArm(body: T.Group, material: T.Material, p: Paint, id: number, side: number): Limb {
  const upper = bone(body), lower = bone(body), end = bone(body)
  const anchor = new T.Vector3(side * (id === 2 ? .273 : .228), .323, 0)
  const upperLength = .254
  const lowerLength = .227
  const width = id === 2 ? 1.22 : id === 1 ? .91 : 1
  const m = sculpture(upper, material)
  m.loft(p.cloth, [[-.275, 0], [-.262, .063], [-.192, .078], [-.101, .097], [.021, .091], [.055, 0]], [0, 0, 0], .93)
  m.oval(p.edge, [side * .015, -.027, 0], [.119 * width, .104, .118])
  m.plate(p.plate, [side * .025, -.003, .024], [.128 * width, .096, .113], [0, side * .24, -side * .16])
  m.plate(p.trim, [side * .063, -.042, .106], [.065 * width, .020, .017], [0, side * .37, -side * .23])
  m.oval(p.dark, [0, -.163, 0], [.089, .037, .072])
  if (id === 2) m.plate(p.shell, [side * .117, -.058, .010], [.084, .103, .09], [0, 0, side * .22])
  if (id === 3) m.sweep(p.plate, [side * .038, -.012, -.01], [side * .136, .038, -.017], [side * .213, .143, -.023], .078, .9)
  m.seal()
  const n = sculpture(lower, material)
  n.oval(p.dark, [0, 0, 0], [.067, .066, .072])
  n.loft(p.edge, [[-.238, 0], [-.23, .064], [-.197, .079 * width], [-.077, .09 * width], [-.029, .068], [-.022, 0]], [0, 0, 0], .94)
  n.plate(p.shell, [0, -.143, .051], [.081 * width, .101, .052])
  n.plate(p.plate, [0, -.101, .085], [.055 * width, .057, .027])
  n.loft(p.trim, [[-.226, 0], [-.222, .068], [-.2, .075], [-.196, 0]], [0, 0, 0], .97)
  n.seal()
  const hand = sculpture(end, material)
  hand.oval(p.dark, [0, -.040, 0], [.074 * width, .075, .062])
  hand.oval(p.cloth, [-side * .058, -.036, .018], [.026, .044, .039], [0, 0, side * .31])
  hand.plate(p.plate, [0, -.052, .047], [.057 * width, .045, .027])
  for (const i of [-1, 0, 1]) hand.oval(p.trim, [i * .039, -.084, .026], [.015, .018, .018])
  hand.seal()
  return { upper, lower, end, anchor, upperLength, lowerLength, side }
}

function makeLeg(body: T.Group, material: T.Material, p: Paint, id: number, side: number): Limb {
  const upper = bone(body), lower = bone(body), end = bone(body)
  const anchor = new T.Vector3(side * .124, -.04, 0)
  const upperLength = .325
  const lowerLength = .238
  const width = id === 2 ? 1.10 : 1
  const m = sculpture(upper, material)
  m.loft(p.cloth, [[-.346, 0], [-.335, .068], [-.279, .104 * width], [-.2, .121 * width], [-.086, .117 * width], [0, .10], [.044, 0]], [0, 0, 0], .87)
  m.oval(p.dark, [-side * .035, -.174, -.055], [.073, .117, .038], [0, 0, side * .1])
  m.oval(p.shell, [side * .073, -.127, .035], [.044, .117, .064], [0, 0, side * .11])
  m.oval(p.edge, [side * .078, -.196, .065], [.035, .032, .042])
  m.oval(p.trim, [side * .088, -.114, .08], [.021, .047, .017], [0, 0, side * .16])
  m.seal()
  const n = sculpture(lower, material)
  n.loft(p.dark, [[-.253, 0], [-.247, .064], [-.184, .076], [-.089, .089], [-.037, .091], [.035, .067], [.05, 0]], [0, 0, 0], .86)
  n.oval(p.edge, [0, -.004, .063], [.093, .086, .058])
  n.plate(p.plate, [0, -.005, .093], [.082, .071, .042], [.10, 0, 0])
  n.plate(p.shell, [0, -.102, .059], [.079, .104, .046])
  n.plate(p.trim, [0, -.145, .094], [.041, .015, .013])
  n.seal()
  const foot = sculpture(end, material)
  foot.oval(p.edge, [0, -.035, .009], [.089, .085, .084])
  foot.oval(p.dark, [0, -.087, .057], [.101 * width, .043, .166])
  foot.oval(p.plate, [0, -.070, .064], [.102 * width, .038, .155])
  foot.oval(p.shell, [0, -.038, .066], [.095 * width, .051, .149])
  foot.oval(p.plate, [0, -.036, .147], [.089 * width, .043, .077])
  foot.plate(p.trim, [0, .006, .062], [.073, .013, .025], [-.15, 0, 0])
  foot.plate(p.dark, [0, .015, .009], [.071, .030, .034])
  foot.seal()
  return { upper, lower, end, anchor, upperLength, lowerLength, side }
}

function makeTail(body: T.Group, material: T.Material, p: Paint, long: boolean) {
  const sections: T.Group[] = []
  const base = bone(body, -.08, .438, -.064)
  const span = long ? .235 : .176
  for (let i = 0; i < 3; i++) {
    const section = i === 0 ? base : bone(sections[i - 1], -span, 0, 0)
    const m = sculpture(section, material)
    const size = (long ? 1 : .78) * (1 - i * .15)
    m.oval(p.lining, [-span * .47, 0, 0], [span * .59, .052 * size, .023], [0, 0, i === 1 ? .13 : -.13])
    m.oval(p.scarf, [-span * .51, .006, .007], [span * .55, .043 * size, .020], [0, 0, i === 1 ? .13 : -.13])
    if (i === 2) m.sweep(p.trim, [-span * .47, .014, .016], [-span * .82, .018, .009], [-span * 1.28, -.032, -.017], .032 * size, .57)
    m.seal()
    sections.push(section)
  }
  return sections
}

export function createHero(id: number): { root: T.Group; pose: (f: Fighter, time: number) => void } {
  const p = id === 0 ? pilot : rivals[(id - 1) % rivals.length]
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: .77, metalness: .07 })
  const root = new T.Group()
  const body = bone(root)
  body.rotation.order = 'ZYX'
  const head = bone(body, 0, .466, 0)
  makeBody(body, material, p, id)
  if (id === 0) makePilotHead(head, material, p)
  else makeRivalHead(head, material, p, id)
  const arms = [-1, 1].map(side => makeArm(body, material, p, id, side))
  const legs = [-1, 1].map(side => makeLeg(body, material, p, id, side))
  const tails = [makeTail(body, material, p, true), makeTail(body, material, p, false)]
  const worldToBody = new T.Matrix4()
  const target = new T.Vector3()
  const axis = new T.Vector3()
  const bend = new T.Vector3()
  const joint = new T.Vector3()
  const tip = new T.Vector3()
  const direction = new T.Vector3()

  // Two-link IK keeps the endpoints on the attack line while the chest twists.
  function aimLimb(limb: Limb, goal: Vec, hint: Vec, footFlex?: number) {
    target.set(...goal).applyMatrix4(worldToBody)
    axis.subVectors(target, limb.anchor)
    const max = limb.upperLength + limb.lowerLength - .002
    const min = Math.abs(limb.upperLength - limb.lowerLength) + .003
    const distance = clamp(axis.length(), min, max)
    axis.normalize()
    bend.set(...hint).transformDirection(worldToBody)
    bend.addScaledVector(axis, -bend.dot(axis)).normalize()
    const along = (distance * distance + limb.upperLength ** 2 - limb.lowerLength ** 2) / (2 * distance)
    const across = Math.sqrt(Math.max(0, limb.upperLength ** 2 - along ** 2))
    joint.copy(limb.anchor).addScaledVector(axis, along).addScaledVector(bend, across)
    tip.copy(limb.anchor).addScaledVector(axis, distance)
    limb.upper.position.copy(limb.anchor)
    limb.lower.position.copy(joint)
    limb.end.position.copy(tip)
    direction.subVectors(joint, limb.anchor).normalize()
    limb.upper.quaternion.setFromUnitVectors(down, direction)
    direction.subVectors(tip, joint).normalize()
    limb.lower.quaternion.setFromUnitVectors(down, direction)
    limb.end.quaternion.copy(limb.lower.quaternion)
    if (footFlex !== undefined) {
      limb.end.quaternion.slerp(tipOrientation.setFromAxisAngle(down, -limb.side * .12), .55 - footFlex * .44)
      limb.end.rotateX(footFlex * .31)
    }
  }
  const tipOrientation = new T.Quaternion()
  let face = id === 0 ? 1 : -1

  function pose(f: Fighter, time: number) {
    if (Math.abs(f.aim.x) > .14) face = Math.sign(f.aim.x)
    const dial = clamp(f.progress, 0, 1)
    const wind = clamp(Math.hypot(f.vx, f.vy) / 9, 0, 1)
    const breath = Math.sin(time * 5.8 + id * .7)
    const a = Math.atan2(f.aim.y, Math.max(.05, Math.abs(f.aim.x)))
    const ax = Math.cos(a)
    const ay = Math.sin(a)
    const pulse = Math.sin(dial * Math.PI)
    let yaw = .68
    let lean = -.045
    let twist = .02
    let height = breath * .025
    let headPitch = -.16 * ay
    let headTilt = a * .24
    let stretch = 0
    let nearArm: Vec = [.285, .32, .255]
    let farArm: Vec = [.34, .365, -.095]
    let nearLeg: Vec = [-.12, -.53, .131]
    let farLeg: Vec = [.148, -.491, -.118]
    let knee = .46
    let sail = 0
    const strike = (reach: number, y: number, z: number): Vec => [ax * reach, y + ay * reach, z]

    switch (f.action) {
      case 'fly': {
        const travel = clamp((f.vx * face + f.vy * .30) / 10, -.6, 1)
        yaw = .85
        lean = -.19 - travel * .48
        height *= .35
        headTilt = -.22 * lean
        nearArm = [.19 + travel * .19, .18, .26]
        farArm = [-.20 - travel * .17, .07, -.11]
        nearLeg = [-.33, -.42 + breath * .045, .115]
        farLeg = [-.42, -.33 - breath * .035, -.127]
        knee = .79
        sail = .55 + .42 * wind
        break
      }
      case 'charge': {
        const power = clamp(f.charge, 0, 1)
        const gather = mix(.255, .435, power)
        yaw = .53 + power * .15
        lean = -.07 + a * .31
        height = breath * (.015 + .013 * power)
        headPitch = .08 - .22 * ay
        nearArm = strike(gather, .32 - .058 * ax, .173 - power * .09)
        farArm = strike(gather + .023, .32 + .074 * ax, -.109 + power * .15)
        nearLeg = [-.25, -.48, .157]
        farLeg = [.21, -.46, -.158]
        sail = .19 + power * .45
        break
      }
      case 'beam': {
        const force = (1 - dial) ** 2
        yaw = .86 - force * .15
        lean = .15 * force + a * .41
        twist = -.16 * force
        height = breath * .012
        headPitch = -.23 * ay
        nearArm = strike(.56 - force * .035, .332, .092)
        farArm = strike(.57 - force * .035, .355, -.013)
        nearLeg = [-.29, -.49, .168]
        farLeg = [-.04, -.56, -.19]
        knee = .77
        sail = 1
        break
      }
      case 'fire': {
        const reach = mix(.56, .28, smoothstep(dial, .14, 1))
        yaw = .58 + pulse * .39
        lean = .15 * (1 - dial) + a * .34
        nearArm = strike(reach, .345, .157)
        farArm = [.05, .29, -.23]
        nearLeg = [-.18, -.52, .14]
        farLeg = [.14, -.45, -.15]
        sail = .43 * (1 - dial)
        break
      }
      case 'blink': {
        yaw = .94
        lean = -.52 + a * .6
        height = .025
        headTilt = .22
        nearArm = [.24, .24, .22]
        farArm = [-.28, .10, -.15]
        nearLeg = [-.36, -.40, .13]
        farLeg = [-.47, -.265, -.20]
        knee = .74
        sail = 1
        break
      }
      case 'punch': {
        const cock = Math.sin(clamp(dial / .16, 0, 1) * Math.PI)
        const drive = smoothstep(dial, .07, .25) * (1 - smoothstep(dial, .40, .96))
        yaw = .65 + drive * .59 - cock * .32
        lean = -.37 * drive + .16 * cock + a * .35
        twist = -.13 * drive
        height = .06 * drive
        nearArm = strike(.235 + .38 * drive - .20 * cock, .32 + .045 * drive, .20)
        farArm = [.24 - .35 * drive, .30, -.18]
        nearLeg = [-.18 - drive * .20, -.48 + drive * .11, .14]
        farLeg = [.18 - drive * .19, -.46, -.11]
        knee = .65
        sail = drive * .56
        break
      }
      case 'kick': {
        const tuck = Math.sin(clamp(dial / .22, 0, 1) * Math.PI)
        stretch = smoothstep(dial, .05, .22) * (1 - smoothstep(dial, .34, .99))
        yaw = .61 + stretch * .37
        lean = stretch * .58 + a * .29
        height = .065 + .028 * stretch
        twist = .17 * stretch
        nearArm = [-.14 - stretch * .29, .28, .29]
        farArm = [.30 - stretch * .245, .31 + stretch * .135, -.17]
        nearLeg = [ax * (.19 + .39 * stretch), mix(-.49, -.065 + ay * .53, clamp(stretch + tuck * .68, 0, 1)), .145]
        farLeg = [-.19 - stretch * .13, -.49, -.12]
        knee = .64 + tuck * .36
        sail = stretch * .67
        break
      }
      case 'hurt': {
        const hit = (1 - dial) ** .56
        yaw = .62 - .23 * hit
        lean = .60 * hit
        twist = .32 * hit
        height = .055 * hit
        headTilt = -.48 * hit
        headPitch = -.29 * hit
        nearArm = [.26 - .39 * hit, .30 + .16 * hit, .34]
        farArm = [.26 - .28 * hit, .34 + .20 * hit, -.25]
        nearLeg = [-.13 + .42 * hit, -.48, .21]
        farLeg = [.13 - .28 * hit, -.44, -.18]
        sail = -.48 * hit
        break
      }
      case 'ko': {
        yaw = .33
        lean = .92 + .62 * dial
        twist = .23
        height = -.10 - .24 * dial
        headTilt = -.37
        headPitch = .49
        nearArm = [-.24, -.06, .27]
        farArm = [-.29, .02, -.18]
        nearLeg = [.26, -.20, .12]
        farLeg = [-.32, -.30, -.20]
        sail = -.37
        break
      }
      case 'idle':
        nearArm[1] += breath * .029
        farArm[1] -= breath * .028
        nearLeg[1] += breath * .021
        farLeg[1] -= breath * .021
        break
    }

    body.position.y = height
    body.rotation.set(twist, face * yaw, face * lean)
    head.rotation.set(headPitch, face * (.19 + .055 * breath), face * headTilt)
    body.updateMatrix()
    worldToBody.copy(body.matrix).invert()
    const oriented = (v: Vec): Vec => [v[0] * face, v[1], v[2]]
    for (const arm of arms) {
      const near = arm.side === -face
      aimLimb(arm, oriented(near ? nearArm : farArm), oriented([-.25, -.91, near ? .48 : -.64]))
    }
    for (const leg of legs) {
      const near = leg.side === -face
      aimLimb(leg, oriented(near ? nearLeg : farLeg), oriented([knee, .11, near ? .35 : -.44]), near ? stretch : 0)
    }
    for (let i = 0; i < tails.length; i++) {
      const wave = time * (6 + sail * 2) + id * 2 + i * 1.9
      const line = tails[i]
      line[0].position.x = -.104 * face
      line[0].rotation.set(.19 * Math.sin(wave), face * -yaw, (face < 0 ? Math.PI : 0) + face * (-lean + .20 - sail * .21 + Math.sin(wave) * .16 + i * .23))
      line[1].rotation.z = .30 * Math.sin(wave - .72) + i * .12
      line[1].rotation.y = .17 * Math.cos(wave - .24)
      line[2].rotation.z = .46 * Math.sin(wave - 1.57)
      line[2].rotation.x = .43 * Math.cos(wave - 1.03)
    }
  }

  pose({ id, x: 0, y: 0, vx: 0, vy: 0, aim: { x: face, y: 0 }, hp: 1, maxHp: 1, action: 'idle', progress: 0, charge: 0 }, 0)
  return { root, pose }
}

