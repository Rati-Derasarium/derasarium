import { memo } from 'react'
import { points } from './spotRules'

const palettes = [
  ['#89d5ed', '#4e91a4', '#33866c', '#39a4ad', '#9ec664'],
  ['#485883', '#31526d', '#2e4160', '#36798e', '#426e65'],
  ['#ffaf72', '#b76d66', '#8c573b', '#349aa1', '#ffca78'],
  ['#94ddef', '#6c9cb8', '#4c9287', '#96c759', '#5b9b55'],
  ['#ffd395', '#b48974', '#bc663e', '#e7aa4f', '#b76537'],
  ['#81d3d6', '#5a9ca1', '#31766d', '#448db4', '#efcd89'],
]
const cream = '#fff7db'
const ink = '#243f50'

function Spruce({ x, y, scale, fill }: { x: number; y: number; scale: number; fill: string }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <path d="M-4 2V-26H4V2Z" fill="#724434" />
    <path d="M0-82L20-47H13L26-28H18L31-10H-31L-18-28H-26L-13-47H-20Z" fill={fill} />
    <path d="M0-82L-20-47H-13L-26-28H-18L-31-10H0Z" fill="#fff" opacity=".14" />
  </g>
}

function House({ variant, water }: { variant: boolean; water: boolean }) {
  return <g stroke={ink} strokeWidth="2" strokeLinejoin="round">
    <path fill={cream} d="M-26 28V-7L0-27 26-7V28Z" />
    <path fill="#9b543c" d="M10-19V-32H20V-8Z" />
    <path fill={variant ? '#218ca0' : '#e55237'} d="M-34-5L0-34 34-5 29 1 0-23-29 1Z" />
    <path fill={water ? '#329aa1' : '#c0583d'} d="M-6 28V6H6V28Z" />
    <path fill="#ffd267" d="M-21 5H-11V16H-21ZM11 5H21V16H11Z" />
    <circle cy="-8" r="5" fill={variant ? '#fdbd30' : '#639db3'} />
  </g>
}

function Boat({ variant }: { variant: boolean }) {
  return <g stroke={ink} strokeWidth="2.3" strokeLinejoin="round">
    <path d="M-35 14H35L22 26H-24Z" fill="#b65636" />
    <path d="M-4-33V14" />
    <path d="M0-29L29 9H0Z" fill={variant ? '#ff7452' : cream} />
    <path d="M-8-21V9H-28Z" fill="#ffca3a" />
    <path d="M-36 29Q-26 24-16 29T4 29T24 29T44 29" stroke={cream} fill="none" />
  </g>
}

function PostcardArt({ scene, variants }: { scene: number; variants: number[] }) {
  const [sky, mountain, forest, field, shore] = palettes[scene]
  const night = scene === 1
  const water = scene !== 3 && scene !== 4
  const v = (i: number) => variants.includes(i)
  const leaves = scene === 4 ? '#b8462e' : '#1f7259'
  const cloud = (i: number) => <g fill={cream}>
    <rect x="-36" y="-3" width="72" height="14" rx="7" />
    <circle cx="-16" cy="-5" r="12" />
    <circle cx="3" cy="-10" r="17" />
    {v(i) && <path d="M-19 19l-6 11M0 19l-6 11M19 19l-6 11" stroke={ink} strokeWidth="5" strokeLinecap="round" />}
  </g>
  const details = [
    <g key="sun">
      <circle r="26" fill={night ? cream : '#ffdc49'} />
      {v(0) ? <circle cx="12" cy="-8" r="22" fill={sky} /> : <circle r="33" stroke={cream} strokeWidth="3" fill="none" strokeDasharray="4 9" />}
    </g>,
    cloud(1),
    <g key="flock" stroke={night ? cream : ink} strokeWidth="4" strokeLinecap="round" fill="none">
      <path d="M-30-5Q-20-9-15 0Q-10-10 0-10M2 13Q12 9 17 18Q22 8 32 8" />
      {v(2) && <path d="M1-18Q11-20 16-12Q21-21 31-21" />}
    </g>,
    <g key="balloon" stroke={ink} strokeWidth="2">
      <path d="M-12 6L-6 26H6L12 6" fill="none" />
      <path d="M-9 21H9L7 32H-7Z" fill="#af693c" />
      <path d="M-9 13C-42-21-6-44 12-28Q34-14 9 13Z" fill={v(3) ? '#ea5443' : '#22b9a6'} />
      <path d="M-4 12Q-16-15 0-32Q16-15 4 12Z" fill={cream} stroke="none" />
    </g>,
    <g key="trees">
      <Spruce x={-14} y={31} fill={leaves} scale={0.97} />
      {v(4) && <Spruce x={17} y={33} fill="#79aa43" scale={0.67} />}
    </g>,
    <House key="house" variant={v(5)} water={water} />,
    <g key="flag" stroke={ink} strokeWidth="2">
      <path d="M-15 33V-34" strokeWidth="4" />
      <path d={v(6) ? 'M-14-31H21L9-20 21-9H-14Z' : 'M-14-31L21-20-14-9Z'} fill={v(6) ? '#fcbe23' : '#e75344'} />
      <path d="M-34 33L-26 19H-5L4 33Z" fill="#adb2a4" />
    </g>,
    water ? <Boat key="boat" variant={v(7)} /> : <House key="farm" variant={v(7)} water={false} />,
    <g key="duck" stroke={ink} strokeWidth="2.5" transform={v(8) ? 'scale(-1 1)' : undefined}>
      <path d="M-30 0Q-16 6 3 0C-6-27 28-23 21-3L21 6Q16 21-9 16Q-25 14-30 0Z" fill={cream} />
      <path d="M21-10L32-6 21-3Z" fill="#fd9028" />
      <circle cx="13" cy="-10" r="2.5" fill={ink} />
      <path d="M-17 4Q-2-3 3 6Q-7 14-17 4Z" fill="#f3c663" strokeWidth="1.5" />
    </g>,
    <g key="flowers">
      <path d="M0 34Q-4 0 0-12M0 25Q14 5 27 12Q17 27 0 25M0 21Q-14 0-27 8Q-17 20 0 21" stroke="#275940" fill="#459455" strokeWidth="3" />
      {[0, 72, 144, 216, 288].map(angle => <circle key={angle} transform={`rotate(${angle} 0 -11)`} cy="-24" r="10" fill={v(9) ? '#ec544b' : cream} />)}
      <circle cy="-11" r="9" stroke={ink} strokeWidth="2" fill="#ffd639" />
    </g>,
  ]
  return <>
    <rect width="480" height="300" fill={sky} />
    {night && Array.from({ length: 34 }, (_, i) =>
      <circle key={i} cx={i * 73 % 480} cy={i * i * 7 % 98} r="1.6" fill={cream} />)}
    <path d="M0 123L41 95L73 121L135 64L226 142L269 92L308 122L361 78L480 133V212H0Z" fill={mountain} />
    <path d="M100 96L135 64L173 97L146 87L138 94L120 86ZM333 101L361 78L394 93L367 91L356 99L351 94Z" fill={cream} />
    <path d="M0 125Q96 166 162 136T313 141Q399 155 480 109V210H0Z" fill={forest} />
    <path d="M0 168Q144 148 239 166T480 142V300H0Z" fill={field} />
    <path d="M0 157Q94 179 159 161T330 171T480 142V176Q300 198 221 178T0 201Z" fill={shore} />
    {[12, 31, 247, 269, 293, 394, 422, 459, 478].map(x =>
      <Spruce key={x} x={x} y={166 + x % 9} scale={0.44 + x % 5 * 0.09} fill={leaves} />)}
    {Array.from({ length: 24 }, (_, i) => <rect key={i} x={i * 107 % 480} y={194 + i * 29 % 100}
      width={10 + i % 6 * 3} height={3} rx={1.5} opacity=".5" fill={cream} />)}
    <path d="M0 223Q34 215 60 262T198 298Q372 278 382 252T480 224V300H0Z" fill={shore} />
    <Spruce x={10} y={309} scale={1.25} fill={leaves} />
    <Spruce x={49} y={314} scale={0.83} fill="#468744" />
    <Spruce x={474} y={297} scale={1.26} fill={leaves} />
    {points.map(([x, y], i) => <g key={i} transform={`translate(${x} ${y})`}>{details[i]}</g>)}
  </>
}
export default memo(PostcardArt)
