// Formas del lienzo (20/12/2026, idea del usuario: como en Procreate). Solo geometría, sin pantalla: así se puede probar aparte.
// Un trazo es [x, y, presión, x, y, presión…], con .color si no es el claro.
'use strict';
const SHAPE_MIN = 40;     // por debajo, un trazo cerrado es un cero o una letra, no una figura
const SHAPE_CLOSED = .25; // hueco entre el principio y el final, respecto a la diagonal
const SHAPE_ERROR = .08;  // lo que se puede apartar de la elipse: un cuadrado o un triángulo no pasan
const SHAPE_ROUND = .85;  // si un eje mide al menos esto del otro, es un círculo

// Elipse que mejor encaja en un trazo cerrado, o null si no es una curva cerrada parecida a una elipse.
function shapeEllipse(s) {
  const n = s.length / 3; if (n < 8) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, length = 0;
  for (let i = 0; i < s.length; i += 3) {
    x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
    if (i) length += Math.hypot(s[i] - s[i - 3], s[i + 1] - s[i - 2]);
  }
  const diagonal = Math.hypot(x1 - x0, y1 - y0);
  if (Math.max(x1 - x0, y1 - y0) < SHAPE_MIN || Math.hypot(s[s.length - 3] - s[0], s[s.length - 2] - s[1]) > SHAPE_CLOSED * diagonal) return null;
  if (length > 4.2 * diagonal) return null;   // más de una vuelta: un garabato o una espiral
  // Momentos del área que encierra: para una elipse, el momento en cada eje es semieje² / 4.
  let area = 0, cx = 0, cy = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < n; i++) {
    const a = 3 * i, b = 3 * ((i + 1) % n), px = s[a] - x0, py = s[a + 1] - y0, qx = s[b] - x0, qy = s[b + 1] - y0, w = px * qy - qx * py;
    area += w / 2; cx += (px + qx) * w / 6; cy += (py + qy) * w / 6;
    xx += (px * px + px * qx + qx * qx) * w / 12; yy += (py * py + py * qy + qy * qy) * w / 12; xy += (px * qy + 2 * px * py + 2 * qx * qy + qx * py) * w / 24;
  }
  if (Math.abs(area) < .12 * diagonal * diagonal * .5) return null;   // casi plano, o un ocho que se anula
  cx /= area; cy /= area; xx = xx / area - cx * cx; yy = yy / area - cy * cy; xy = xy / area - cx * cy;
  const mid = (xx + yy) / 2, half = Math.hypot((xx - yy) / 2, xy);
  if (mid - half <= 0) return null;
  let a = 2 * Math.sqrt(mid + half), b = 2 * Math.sqrt(mid - half), angle = .5 * Math.atan2(2 * xy, xx - yy);
  const c = { x: cx + x0, y: cy + y0 };
  let error = 0;
  for (let i = 0; i < s.length; i += 3) {
    const dx = s[i] - c.x, dy = s[i + 1] - c.y, u = (dx * Math.cos(angle) + dy * Math.sin(angle)) / a, v = (-dx * Math.sin(angle) + dy * Math.cos(angle)) / b;
    error += (Math.hypot(u, v) - 1) ** 2;
  }
  if (Math.sqrt(error / n) > SHAPE_ERROR) return null;
  if (b / a >= SHAPE_ROUND) { a = b = Math.sqrt(a * b); angle = 0; }
  else { const right = Math.round(angle / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(angle - right) < 8 * Math.PI / 180) angle = right; }   // casi recta: recta del todo
  return { x: c.x, y: c.y, a, b, angle };
}
// Trazo de una elipse, con el mismo formato que los demás (se guarda, se borra y va al PDF igual).
function shapeStroke(e, press) {
  const n = Math.max(24, Math.min(96, Math.round((e.a + e.b) / 2))), out = [], r = v => Math.round(v * 10) / 10;
  for (let i = 0; i <= n; i++) {
    const t = 2 * Math.PI * i / n, u = e.a * Math.cos(t), v = e.b * Math.sin(t);
    out.push(r(e.x + u * Math.cos(e.angle) - v * Math.sin(e.angle)), r(e.y + u * Math.sin(e.angle) + v * Math.cos(e.angle)), press);
  }
  return out;
}
// ---------- Lazo ----------
function lassoHas(loop, x, y) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
// Un trazo entra en el lazo si al menos la mitad de su recorrido queda dentro. Las rectas solo guardan sus extremos: se miran también los puntos intermedios.
function lassoTakes(loop, s) {
  let inside = 0, all = 0;
  for (let i = 0; i < s.length; i += 3) {
    const steps = i ? Math.max(1, Math.ceil(Math.hypot(s[i] - s[i - 3], s[i + 1] - s[i - 2]) / 8)) : 1;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps, x = i ? s[i - 3] + (s[i] - s[i - 3]) * f : s[0], y = i ? s[i - 2] + (s[i + 1] - s[i - 2]) * f : s[1];
      all++; if (lassoHas(loop, x, y)) inside++;
    }
  }
  return inside * 2 >= all;
}
function strokesBox(list) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const s of list) for (let i = 0; i < s.length; i += 3) { b.x0 = Math.min(b.x0, s[i]); b.x1 = Math.max(b.x1, s[i]); b.y0 = Math.min(b.y0, s[i + 1]); b.y1 = Math.max(b.y1, s[i + 1]); }
  return b;
}
function strokeMoved(s, dx, dy) {
  const r = v => Math.round(v * 10) / 10, out = Array.from(s, (v, i) => i % 3 === 0 ? r(v + dx) : i % 3 === 1 ? r(v + dy) : v);
  if (s.color) out.color = s.color;
  return out;
}
