// Original spot illustrations. The paper plane follows the flight motif of
// apps/site/public/brand/open-book.svg. Paths and ink stay local to this sheet.
export const forest = '#142c25'
export const ivory = '#f5f3e9'
export const citron = '#c9f36b'
export const clay = '#e9b6a2'

function ticks(n: number, radius: number, size: number) {
  return Array.from({ length: n }, (_, i) =>
    `<path transform="rotate(${i * 360 / n})" d="M0 -${radius} v${size}"/>`).join('')
}

function sparkle(x: number, y: number, scale: number, fill = ivory) {
  return `<path transform="translate(${x} ${y}) scale(${scale})" fill="${fill}" stroke="none"
    d="M0-24Q2-3 20 0Q2 3 0 24Q-2 3-20 0Q-2-3 0-24Z"/>`
}

function sun(x: number, y: number, ink: string) {
  return `<g transform="translate(${x} ${y})" stroke="${ink}" stroke-width="2">
    <circle r="104" fill="${ink}"/>${ticks(72, 119, 7)}
  </g>`
}

const plane = `
  ${sun(326, 154, clay)}
  <path d="M6 247C101 259 170 149 112 143C54 137 81 298 231 206"
    stroke="${ivory}" stroke-width="3.5" stroke-dasharray="10 12"/>
  <g stroke-linejoin="round" stroke="${forest}" stroke-width="4.5">
    <path d="M155 109L474 46L338 233L292 185L231 212L244 146Z" fill="${forest}" transform="translate(0 8)"/>
    <path d="M155 109L474 46L338 233L292 185L231 212L244 146Z" fill="${citron}"/>
    <path d="M231 212L244 146L474 46L270 165Z" fill="${ivory}"/>
    <path d="M231 212L270 165L292 185Z" fill="${forest}"/>
    <path d="M270 165L474 46L338 233Z" fill="${citron}"/>
    <path d="M344 210L433 92M184 112L341 81" stroke="${ivory}" stroke-width="5"/>
    <path d="M296 211L281 223M308 220L269 252M315 232L307 239"/>
  </g>
  ${sparkle(141, 50, 1, citron)} ${sparkle(54, 107, .52)}
  ${sparkle(465, 194, .91)} ${sparkle(435, 228, .42, citron)}
`

const clock = `
  ${sun(294, 150, ivory)}
  <g stroke="${forest}" stroke-linecap="round">
    <path d="M144 104L115 92M142 119L93 114M148 136L124 141M424 190L459 191M420 203L470 217M413 216L433 229" stroke-width="4"/>
    <g transform="translate(286 153) rotate(14)" stroke-width="5">
      <path d="M-44 70L-67 108M44 70L67 108M-48-55L-76-93M48-55L76-93M0-89V-105" stroke-width="12"/>
      <path d="M-17-106H17" stroke-width="13"/>
      <path d="M-116-65A40 40 0 0 1-48-111Z M116-65A40 40 0 0 0 48-111Z" fill="${citron}"/>
      <circle r="97" fill="${forest}" cx="4" cy="5"/>
      <circle r="97" fill="${citron}"/>
      <circle r="80" fill="${ivory}"/>
      ${ticks(12, 69, 9)}
      <path d="M-36-18L0 0L20-48" stroke-width="10"/>
      <path d="M0 0L44 27" stroke-width="3"/>
      <circle r="9" fill="${clay}"/>
    </g>
  </g>
  ${sparkle(117, 209, .88, forest)}${sparkle(147, 235, .42, forest)}${sparkle(446, 60, .7, forest)}
`

function sheet(angle: number, fill: string) {
  return `<g transform="translate(276 243) rotate(${angle})" stroke="${forest}" stroke-width="4" stroke-linejoin="round">
    <path d="M-73 0V-190H42L73-159V0Z" fill="${forest}" transform="translate(5 5)"/>
    <path d="M-73 0V-190H42L73-159V0Z" fill="${fill}"/>
    <path d="M42-190V-159H73Z" fill="${ivory}"/>
    <path d="M-47-151H6" stroke-width="10"/>
    <path d="M-47-123H47M-47-104H47M-47-85H24"/>
  </g>`
}

const papers = `
  ${sun(283, 152, citron)}
  ${sheet(-35, clay)} ${sheet(-10, ivory)} ${sheet(17, citron)}
  <g stroke="${forest}" stroke-width="4">
    <circle cx="379" cy="189" r="44" fill="${forest}"/>
    <circle cx="375" cy="184" r="44" fill="${clay}"/>
    <circle cx="375" cy="184" r="34" stroke-width="2" stroke-dasharray="4 4"/>
    <path d="M357 184L371 199L395 168" stroke-width="8"/>
  </g>
  ${sparkle(82, 152, .92)} ${sparkle(125, 199, .58, citron)} ${sparkle(436, 75, .93, clay)}
`

export function illustration(kind: 'drop' | 'deadline' | 'roundup') {
  return `<svg viewBox="0 0 500 300" fill="none" aria-hidden="true">
    ${{ drop: plane, deadline: clock, roundup: papers }[kind]}
  </svg>`
}
