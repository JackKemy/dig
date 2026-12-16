import { useEffect, useRef } from 'preact/hooks';

/**
 * 作図領域の色と線の見本（本物の描画エンジンは M0〜M1 で作る）。
 * 系統は色だけで見分けさせない：線の種類と文字（記号＋管径）も必ず付ける。
 */
export const SYSTEM_STYLE = {
  supply: { name: '給水', mark: 'W', token: '--color-canvas-sys-supply', dash: [] as number[], width: 2 },
  hot: { name: '給湯', mark: 'HW', token: '--color-canvas-sys-hot', dash: [12, 4], width: 2 },
  drain: { name: '排水', mark: 'D', token: '--color-canvas-sys-drain', dash: [], width: 3 },
  vent: { name: '通気', mark: 'V', token: '--color-canvas-sys-vent', dash: [4, 4], width: 2 },
  rain: { name: '雨水', mark: 'RD', token: '--color-canvas-sys-rain', dash: [12, 4, 2, 4], width: 2 },
} as const;

export function CanvasPreview({ height = 260 }: { height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const css = getComputedStyle(c);
      const v = (n: string) => css.getPropertyValue(n).trim();
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      c.width = w * dpr; c.height = h * dpr;
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = v('--color-canvas-bg'); g.fillRect(0, 0, w, h);

      // 方眼
      g.strokeStyle = v('--color-canvas-grid'); g.lineWidth = 1;
      for (let x = 0; x < w; x += 20) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, h); g.stroke(); }
      for (let y = 0; y < h; y += 20) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(w, y + .5); g.stroke(); }

      // 下図（建築の壁）
      g.strokeStyle = v('--color-canvas-underlay'); g.lineWidth = 1; g.setLineDash([]);
      g.strokeRect(20.5, 20.5, w - 260, h - 40);
      g.beginPath(); g.moveTo(20, h / 2 + .5); g.lineTo(w - 240, h / 2 + .5); g.stroke();

      // 配管（系統ごとの色・線・文字）
      const font = v('--font-mono');
      Object.values(SYSTEM_STYLE).forEach((s, i) => {
        const y = 50 + i * 38;
        g.strokeStyle = v(s.token); g.lineWidth = s.width; g.setLineDash(s.dash);
        g.beginPath(); g.moveTo(60, y); g.lineTo(w - 330, y); g.lineTo(w - 300, y + 20); g.stroke();
        g.setLineDash([]);
        g.fillStyle = v(s.token); g.font = `12px ${font}`;
        g.fillText(`${s.mark} 50A`, 70, y - 6);
      });

      // 選択中の部材
      g.strokeStyle = v('--color-canvas-select'); g.lineWidth = 3; g.setLineDash([]);
      g.beginPath(); g.moveTo(60, 126); g.lineTo(w - 330, 126); g.stroke();
      g.fillStyle = v('--color-canvas-select');
      for (const x of [60, w - 330]) g.fillRect(x - 4, 122, 8, 8);

      // 描いている途中（プレビュー）とスナップの印
      g.strokeStyle = v('--color-canvas-preview'); g.lineWidth = 1; g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(w - 300, 70); g.lineTo(w - 300, h - 30); g.stroke();
      g.setLineDash([]);
      g.strokeStyle = v('--color-canvas-snap'); g.lineWidth = 2;
      g.strokeRect(w - 306, 64, 12, 12);
      g.fillStyle = v('--color-canvas-snap'); g.font = `12px ${font}`;
      g.fillText('端点', w - 288, 74);

      // つながっていない端（エラー）
      g.strokeStyle = v('--color-canvas-error'); g.lineWidth = 2;
      g.beginPath(); g.arc(w - 300, 222, 8, 0, Math.PI * 2); g.stroke();
      g.fillStyle = v('--color-canvas-error');
      g.fillText('未接続', w - 286, 226);

      // 線の見本の説明
      g.fillStyle = v('--color-canvas-line'); g.font = `12px ${v('--font-sans')}`;
      g.fillText('文字・寸法などの一般の線', w - 220, 40);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    const mo = new MutationObserver(draw);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-canvas'] });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, []);

  return (
    <div class="canvas-wrap" style={{ height: `${height}px` }}>
      <canvas ref={ref} role="img" aria-label="作図領域の見本：給水・給湯・排水・通気・雨水の配管、選択中の管、スナップの印、未接続の印" />
    </div>
  );
}
