// Small canvas helpers for the holiday snow: shapes by their middle, colours from 0..1 channels.

export type Ctx = CanvasRenderingContext2D
export type Point = readonly [number, number]

export const rgb = (r: number, g: number, b: number, a = 1) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`

/** An ellipse by its middle. */
export function oval(c: Ctx, cx: number, cy: number, width: number, height: number, fill: string) {
  c.beginPath()
  c.ellipse(cx, cy, Math.max(0, width / 2), Math.max(0, height / 2), 0, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
}

export function ovalLine(c: Ctx, cx: number, cy: number, width: number, height: number, color: string, lineWidth: number) {
  c.beginPath()
  c.ellipse(cx, cy, Math.max(0, width / 2), Math.max(0, height / 2), 0, 0, Math.PI * 2)
  c.strokeStyle = color
  c.lineWidth = lineWidth
  c.stroke()
}

/** A rounded rectangle's outline (arcTo: `roundRect` is newer than some browsers still in use). */
export function boxPath(c: Ctx, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + width, y, x + width, y + height, r)
  c.arcTo(x + width, y + height, x, y + height, r)
  c.arcTo(x, y + height, x, y, r)
  c.arcTo(x, y, x + width, y, r)
  c.closePath()
}

export function box(c: Ctx, x: number, y: number, width: number, height: number, radius: number, fill: string) {
  boxPath(c, x, y, width, height, radius)
  c.fillStyle = fill
  c.fill()
}

export function poly(c: Ctx, points: readonly Point[], fill: string) {
  if (points.length === 0) return
  c.beginPath()
  c.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) c.lineTo(points[i][0], points[i][1])
  c.closePath()
  c.fillStyle = fill
  c.fill()
}

export function line(c: Ctx, points: readonly Point[], color: string, lineWidth: number, cap: CanvasLineCap = "round", dash?: number[]) {
  if (points.length === 0) return
  c.beginPath()
  c.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) c.lineTo(points[i][0], points[i][1])
  c.strokeStyle = color
  c.lineWidth = lineWidth
  c.lineCap = cap
  c.lineJoin = "round"
  c.setLineDash(dash ?? [])
  c.stroke()
  c.setLineDash([])
}

/** A heart, `size` from its middle to its side. */
export function heart(c: Ctx, x: number, y: number, s: number, fill: string) {
  c.beginPath()
  c.moveTo(x, y + s)
  c.bezierCurveTo(x - s * 0.5, y + s * 0.6, x - s, y + s * 0.2, x - s, y - s * 0.3)
  c.arc(x - s * 0.5, y - s * 0.3, s * 0.5, Math.PI, Math.PI * 2)
  c.arc(x + s * 0.5, y - s * 0.3, s * 0.5, Math.PI, Math.PI * 2)
  c.bezierCurveTo(x + s, y + s * 0.2, x + s * 0.5, y + s * 0.6, x, y + s)
  c.closePath()
  c.fillStyle = fill
  c.fill()
}

/** A five-pointed star about the origin. */
export function star(c: Ctx, radius: number, fill: string) {
  c.beginPath()
  for (let k = 0; k < 10; k++) {
    const angle = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? radius : radius * 0.45
    if (k === 0) c.moveTo(Math.cos(angle) * r, Math.sin(angle) * r)
    else c.lineTo(Math.cos(angle) * r, Math.sin(angle) * r)
  }
  c.closePath()
  c.fillStyle = fill
  c.fill()
}

/** A short line of text in a pill (a hint, or something a visitor says), centred on x, y. */
export function pill(c: Ctx, text: string, x: number, y: number, dark: boolean, alpha: number, font: string, within: number) {
  if (alpha <= 0) return
  c.save()
  c.globalAlpha *= alpha
  c.font = font
  c.textAlign = "center"
  c.textBaseline = "middle"
  const width = c.measureText(text).width + 20
  const height = 24
  const cx = Math.min(Math.max(x, width / 2 + 8), Math.max(width / 2 + 8, within - width / 2 - 8))
  box(c, cx - width / 2, y - height / 2, width, height, height / 2, dark ? "#ffffff" : "#1f1f1f")
  c.fillStyle = dark ? "#000000" : "#ffffff"
  c.fillText(text, cx, y + 0.5)
  c.restore()
}
