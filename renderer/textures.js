// 程序化贴图（仅保留还在使用的：爱心）
import * as THREE from 'three';

function ctx2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

/** 被摸时飘起的爱心 */
export function heartTexture() {
  const S = 128;
  const [c, g] = ctx2d(S, S);
  g.translate(S / 2, S / 2 + 6);
  g.fillStyle = '#ef8fa6';
  g.beginPath();
  const s = 38;
  g.moveTo(0, s * 0.9);
  g.bezierCurveTo(-s * 1.5, -s * 0.35, -s * 0.55, -s * 1.25, 0, -s * 0.35);
  g.bezierCurveTo(s * 0.55, -s * 1.25, s * 1.5, -s * 0.35, 0, s * 0.9);
  g.fill();
  g.strokeStyle = 'rgba(150,60,80,0.75)';
  g.lineWidth = 4;
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
