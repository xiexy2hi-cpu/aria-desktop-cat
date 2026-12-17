// 程序化贴图：爱心、星光、月亮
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

/** 透明的星光或月亮，与桌宠帧一起绘制，不加载外部素材。 */
export function signalTexture(signal) {
  const [canvas, g] = ctx2d(128, 128);
  g.fillStyle = '#ffe39a';
  g.strokeStyle = '#9b6b27';
  g.lineWidth = 4;
  g.lineJoin = 'round';
  g.beginPath();
  if (signal === 'goodnight') {
    g.moveTo(78, 16);
    g.bezierCurveTo(25, 5, 7, 57, 32, 93);
    g.bezierCurveTo(54, 122, 94, 114, 108, 84);
    g.bezierCurveTo(77, 93, 56, 67, 59, 47);
    g.quadraticCurveTo(61, 30, 78, 16);
  } else {
    g.moveTo(64, 11);
    g.quadraticCurveTo(72, 53, 117, 64);
    g.quadraticCurveTo(73, 74, 64, 117);
    g.quadraticCurveTo(55, 76, 11, 64);
    g.quadraticCurveTo(53, 54, 64, 11);
  }
  g.closePath();
  g.fill();
  g.stroke();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
