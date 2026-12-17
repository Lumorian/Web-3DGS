/**
 * ParkCompass - 园区数字孪生：方位罗盘 + 6 视图快捷跳转
 *
 * 核心目的（用户反馈驱动）：
 *   "感受不到真实方位感。你看到就知道。都是在一个面。"
 *   "旋转模型时 提示框不应该跟着转。而不是总是在顶层吧？"
 *
 * 设计：
 * 1. 罗盘（右上角 SVG） — 实时根据相机朝向旋转 + 高亮当前立面卡片
 *    用户一眼知道"我现在看的是北/东/南/西"——方位感来自"我现在在哪面"
 * 2. 6 视图按钮（东/西/南/北/顶/底） — 点击直接切换相机位置，
 *    让用户立刻"瞬移到东立面正前方"看清东、对比西——立面对比立刻可见
 *
 * ★ 完全不触碰 Base3DViewer：通过父组件传入的 getCamera() 引用，
 *   自己 setPosition + lookAt，OrbitControls 在自己 render 循环里读 camera
 *   state 自动同步（Three.js 标准做法）。
 *
 * @version 1.0.0
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

export type ViewDir = 'east' | 'south' | 'west' | 'north' | 'top' | 'bottom';

interface ParkCompassProps {
  /** 从 ModelAnnotationEditor.getCamera() 传入；用于读+写相机位置 */
  getCamera: () => THREE.Camera | null;
}

/** 6 个视图按钮：pos = 相机世界坐标，target = 注视点 */
const VIEWS: { id: ViewDir; label: string; pos: [number, number, number]; color: string; short: string; }[] = [
  { id: 'top', label: '顶视图', short: '↑', pos: [0, 4, 0.001], color: '#60a5fa' },
  { id: 'north', label: '北面', short: 'N', pos: [0, 0.8, -3.5], color: '#94a3b8' },
  { id: 'east', label: '东立面', short: 'E', pos: [3.5, 0.8, 0], color: '#22d3ee' },
  { id: 'south', label: '南面', short: 'S', pos: [0, 0.8, 3.5], color: '#94a3b8' },
  { id: 'west', label: '西立面', short: 'W', pos: [-3.5, 0.8, 0], color: '#f472b6' },
  { id: 'bottom', label: '底视图', short: '↓', pos: [0, -4, 0.001], color: '#60a5fa' },
];

const panelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  alignItems: 'center',
  background: 'rgba(15,17,26,0.92)',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: 12,
  padding: 10,
  boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
  backdropFilter: 'blur(8px)',
};

const btnStyle = (active: boolean, color: string): React.CSSProperties => ({
  width: 28,
  height: 24,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: active ? color : 'rgba(255,255,255,0.08)',
  color: active ? '#0c0d14' : '#fff',
  border: `1px solid ${active ? color : 'rgba(255,255,255,0.18)'}`,
  borderRadius: 4,
  fontSize: 11,
  fontWeight: 700,
  cursor: 'pointer',
  userSelect: 'none',
  transition: 'all 0.2s ease',
});

export const ParkCompass: React.FC<ParkCompassProps> = ({ getCamera }) => {
  const [orient, setOrient] = useState({ azim: 0, polar: 0, dist: 1 });
  const tweenRef = useRef<number | null>(null);

  // 罗盘：实时读相机算朝向（水平角 azim、俯仰 polar、距离 dist）
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const cam = getCamera();
      if (cam) {
        const p = cam.position;
        const d = Math.max(0.001, p.length());
        // azim: 0=+Z(北/S)，+π/2=+X(东)，±π=−Z(北/N)，−π/2=−X(西)
        const azim = Math.atan2(p.x, p.z) * 180 / Math.PI;
        // polar: 0=顶(+Y)，π/2=水平，π=底(−Y)
        const polar = Math.acos(p.y / d) * 180 / Math.PI;
        setOrient((prev) =>
          Math.abs(prev.azim - azim) < 0.3 && Math.abs(prev.polar - polar) < 0.3
            ? prev
            : { azim, polar, dist: d }
        );
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getCamera]);

  // 当前水平方位卡片（用于字母高亮）
  // 归一化 azim 到 [-180, 180]，然后判断
  const azimNorm = ((orient.azim + 180) % 360 + 360) % 360 - 180;
  let card: ViewDir = 'south';
  if (azimNorm >= -45 && azimNorm < 45) card = 'south';
  else if (azimNorm >= 45 && azimNorm < 135) card = 'west';
  else if (azimNorm >= 135 || azimNorm < -135) card = 'north';
  else if (azimNorm >= -135 && azimNorm < -45) card = 'east';

  // 当前俯仰区间（用于上下箭头高亮）
  const isTop = orient.polar < 35;
  const isBottom = orient.polar > 145;

  /**
   * 6 视图按钮：tween 相机从当前位置飞到目标位置，并 lookAt(0,0,0)
   * 不调 OrbitControls（拿不到 ref），camera 改完后 controls 在自己 render 循环里自动同步
   */
  const flyTo = (target: [number, number, number]) => {
    const cam = getCamera();
    if (!cam) return;
    if (tweenRef.current) cancelAnimationFrame(tweenRef.current);

    const startPos = cam.position.clone();
    const endPos = new THREE.Vector3(...target);
    const startTime = performance.now();
    const DURATION = 800;

    const step = () => {
      const t = Math.min(1, (performance.now() - startTime) / DURATION);
      // easeInOutCubic
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      cam.position.set(
        startPos.x + (endPos.x - startPos.x) * eased,
        startPos.y + (endPos.y - startPos.y) * eased,
        startPos.z + (endPos.z - startPos.z) * eased,
      );
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      if (t < 1) {
        tweenRef.current = requestAnimationFrame(step);
      } else {
        tweenRef.current = null;
      }
    };
    tweenRef.current = requestAnimationFrame(step);
  };

  useEffect(() => () => {
    if (tweenRef.current) cancelAnimationFrame(tweenRef.current);
  }, []);

  return (
    <div style={panelStyle}>
      {/* 罗盘：SVG，固定 4 字母，中间三角箭头随相机方位旋转 */}
      <div style={{ fontSize: 11, color: '#fff', fontWeight: 600, letterSpacing: 1 }}>方位罗盘</div>
      <svg width="120" height="120" viewBox="0 0 120 120" style={{ display: 'block' }}>
        {/* 外圈 */}
        <circle cx="60" cy="60" r="52" fill="rgba(0,0,0,0.35)" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
        {/* 内圈 */}
        <circle cx="60" cy="60" r="32" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />

        {/* 4 cardinal 字母（固定） */}
        <text
          x="60" y="13" textAnchor="middle" fontSize="13" fontWeight={700}
          fill={card === 'north' ? '#22d3ee' : '#e5e7eb'}
        >N</text>
        <text
          x="107" y="64" textAnchor="middle" fontSize="13" fontWeight={700}
          fill={card === 'east' ? '#22d3ee' : '#e5e7eb'}
        >E</text>
        <text
          x="60" y="113" textAnchor="middle" fontSize="13" fontWeight={700}
          fill={card === 'south' ? '#22d3ee' : '#e5e7eb'}
        >S</text>
        <text
          x="13" y="64" textAnchor="middle" fontSize="13" fontWeight={700}
          fill={card === 'west' ? '#22d3ee' : '#e5e7eb'}
        >W</text>

        {/* 旋转的方位指示三角（固定指向上方 = 当前看的方向） */}
        {/* 实际：罗盘基准是 N 朝上；相机看北时三角朝上，看东时三角朝右 */}
        {/* azimuth:0=看+z(south screen up)=→ 不对，让我们重整： */}
        {/* 我们定义：相机位置在 +Z 上看 −Z = 屏幕朝南（S 朝下）。 azim=0 时三角指 S（上）。 */}
        {/* 简化：三角始终指 "azimNorm 对应的方位方向" */}
        <g transform={`rotate(${azimNorm} 60 60)`}>
          <polygon points="60,28 53,48 67,48" fill="#22d3ee" stroke="#fff" strokeWidth="0.5" />
          <polygon points="60,92 56,80 64,80" fill="rgba(255,255,255,0.4)" />
        </g>

        {/* 俯仰指示器：中部小条按 polar 上下滑动 */}
        <rect
          x={56}
          y={60 - Math.cos((orient.polar * Math.PI) / 180) * 22}
          width={8}
          height={3}
          fill="#a78bfa"
          rx={1}
        />

        {/* 十字基准线 */}
        <line x1="60" y1="14" x2="60" y2="106" stroke="rgba(255,255,255,0.08)" strokeWidth="0.5" />
        <line x1="14" y1="60" x2="106" y2="60" stroke="rgba(255,255,255,0.08)" strokeWidth="0.5" />
      </svg>

      {/* 俯仰 + 距离数字 */}
      <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', textAlign: 'center', lineHeight: 1.5 }}>
        俯角 {orient.polar.toFixed(0)}°
        <br />
        距离 {orient.dist.toFixed(2)}
      </div>

      {/* 6 视图按钮（3×2 网格） */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 28px)', gap: 4 }}>
        <div />
        <button
          style={btnStyle(isTop, '#60a5fa')}
          title="顶视图"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'top')!.pos)}
        >
          ↑
        </button>
        <div />
        <button
          style={btnStyle(card === 'west', '#f472b6')}
          title="西立面"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'west')!.pos)}
        >
          W
        </button>
        <button
          style={btnStyle(card === 'south', '#94a3b8')}
          title="南面"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'south')!.pos)}
        >
          S
        </button>
        <button
          style={btnStyle(card === 'east', '#22d3ee')}
          title="东立面"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'east')!.pos)}
        >
          E
        </button>
        <div />
        <button
          style={btnStyle(card === 'north', '#94a3b8')}
          title="北面"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'north')!.pos)}
        >
          N
        </button>
        <div />
        <div />
        <button
          style={btnStyle(isBottom, '#60a5fa')}
          title="底视图"
          onClick={() => flyTo(VIEWS.find((v) => v.id === 'bottom')!.pos)}
        >
          ↓
        </button>
        <div />
      </div>
    </div>
  );
};

export default ParkCompass;
