/**
 * AdvancedPanel - 右侧「高级」页签
 *
 * ★ 选中标注的【高级】设置：LOD(距离/始终可见) + 层级(父级/层级/排序) + 看板 3D世界坐标开关。
 */
import React from 'react';
import * as THREE from 'three';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';
import { getAnnotationType, BASE_PROPERTY_GROUPS } from '../annotationTypeSchema';
import { FieldRenderer } from '../FieldRenderer';

const ADVS = ['lod', 'hierarchy'];

/** ★ 位置参数编辑器（导出，供属性面板「高级」子页签复用）：精确放置不依赖鼠标。
 *  ★ 紧凑布局：X/Y/Z 与 nx/ny/nz 各一行三列紧凑网格，input 紧凑内嵌，整体美观。 */
export const PositionEditor: React.FC<{ ann: any; isZh: boolean }> = ({ ann, isZh }) => {
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const startRePose = useEditorStore((s) => s.startRePose);
  const cancelRePose = useEditorStore((s) => s.cancelRePose);
  const rePosingId = useEditorStore((s) => s.rePosingId);
  const editing = useEditorStore((s) => s.editing);
  const p = Array.isArray(ann.position) ? ann.position : [0, 0, 0];
  const n = Array.isArray(ann.normal) ? ann.normal : [0, 0, 1];
  const setP = (i: number, v: string) => { const next = [...p] as [number, number, number]; next[i] = Number(v) || 0; updateAnnotation(ann.id, { position: next }); };
  const setN = (i: number, v: string) => { const next = [...n] as [number, number, number]; next[i] = Number(v) || 0; updateAnnotation(ann.id, { normal: next }); };
  const fmt = (v: number) => (Math.abs(v) < 0.0001 ? '0' : v.toFixed(3));
  const isRePosingThis = rePosingId === ann.id;
  const AxisRow = ({ label, vals, onChange, step }: { label: string; vals: [number, number, number]; onChange: (i: number, v: string) => void; step: 0 | 1 }) => (
    <div style={{ display: 'grid', gridTemplateColumns: '38px 1fr 1fr 1fr', gap: 3, alignItems: 'center', marginBottom: 3 }}>
      <span style={{ fontSize: 10, color: 'var(--aeed-accent, #7ea6ff)', fontWeight: 600 }}>{label}</span>
      {(['X', 'Y', 'Z'] as const).map((ax, i) => (
        <label key={ax} style={{ display: 'flex', alignItems: 'center', gap: 2, background: 'var(--aeed-input-bg, #0a1a30)', border: '1px solid var(--aeed-border, #23344f)', borderRadius: 3, padding: '2px 4px' }}>
          <span style={{ fontSize: 9, color: 'var(--aeed-muted, #8fa3cc)', minWidth: 8 }}>{ax}</span>
          <input type="number" step={step ? '0.01' : '0.01'} value={fmt(vals[i])} onChange={(e) => onChange(i, e.target.value)} style={{ width: '100%', minWidth: 0, border: 'none', background: 'transparent', color: 'var(--aeed-text, #d6ecff)', fontSize: 11, outline: 'none', padding: 0 }} />
        </label>
      ))}
    </div>
  );
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 10, color: 'var(--aeed-accent, #7ea6ff)', fontWeight: 600, marginBottom: 4, letterSpacing: 0.3 }}>📍 {isZh ? '位置参数（模型局部坐标）' : 'Position (model-local)'}</div>
      <AxisRow label={isZh ? '位置' : 'Pos'} vals={p} onChange={setP} step={1} />
      <AxisRow label={isZh ? '法向' : 'Norm'} vals={n} onChange={setN} step={1} />
      {/* ★ 贴附到表面：点击 → 在模型上点一下即重锚（比手填 xyz 直观） */}
      {editing && (
        <button
          className="aeed-btn-s"
          style={{ width: '100%', marginTop: 4, fontSize: 10, padding: '3px 6px', color: isRePosingThis ? '#22c55e' : undefined, borderColor: isRePosingThis ? '#22c55e' : undefined }}
          onClick={() => isRePosingThis ? cancelRePose() : startRePose(ann.id)}
          title={isZh ? '在模型表面点选新位置，自动写回坐标与法线' : 'Click a point on the model to re-anchor'}
        >{isRePosingThis
          ? (isZh ? '✓ 已在模型上点选新位置（再次点击取消）' : '✓ Click on model to set new anchor (click again to cancel)')
          : (isZh ? '📌 贴附到表面（点模型选新位置）' : '📌 Attach to surface (click model)')}</button>
      )}
    </div>
  );
};

/** ★ 朝向快捷预设：一键设表面法线方向（避免手填 nx/ny/nz 数值） */
const NormalPresets: React.FC<{ ann: any; isZh: boolean }> = ({ ann, isZh }) => {
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const set = (v: [number, number, number]) => updateAnnotation(ann.id, { normal: v } as any);
  const presets: { label: string; v: [number, number, number] }[] = [
    { label: isZh ? '前' : 'F', v: [0, 0, 1] },
    { label: isZh ? '后' : 'B', v: [0, 0, -1] },
    { label: isZh ? '左' : 'L', v: [-1, 0, 0] },
    { label: isZh ? '右' : 'R', v: [1, 0, 0] },
    { label: isZh ? '上' : 'U', v: [0, 1, 0] },
    { label: isZh ? '下' : 'D', v: [0, -1, 0] },
  ];
  return (
    <div style={{ marginTop: 4, marginBottom: 8 }}>
      <div style={{ fontSize: 10, color: 'var(--aeed-accent, #7ea6ff)', fontWeight: 600, marginBottom: 4, letterSpacing: 0.3 }}>↗ {isZh ? '朝向（法线方向）' : 'Orientation'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 3 }}>
        {presets.map((p) => (
          <button key={p.label} className="aeed-btn-s" style={{ padding: '3px 0', fontSize: 10 }} onClick={() => set(p.v)} title={`${p.label} (${p.v.join(',')})`}>{p.label}</button>
        ))}
      </div>
    </div>
  );
};

export const AdvancedPanel: React.FC = () => {
  const { annotations, selectedIds, isZh, updateAnnotation, requestRightTab, viewer: storeViewer } = useEditorStore(useShallow((s) => ({
    annotations: s.annotations, selectedIds: s.selectedIds, isZh: s.isZh, updateAnnotation: s.updateAnnotation,
    requestRightTab: s.requestRightTab, viewer: s.viewer,
  })));
  const ann = annotations.find((a) => selectedIds.has(a.id));
  if (!ann) return <div className="aeed-empty" style={{ padding: 30 }}>{isZh ? '选中标注以配置高级' : 'Select an annotation'}</div>;
  const schema = getAnnotationType(ann.type);
  const groups = (schema?.propertyGroups?.length ? schema.propertyGroups : BASE_PROPERTY_GROUPS).filter((g) => ADVS.includes(g.id));
  const values = { ...(ann as any), ...((ann as any).propertyValues || {}) };
  const setField = (key: string, v: any) => updateAnnotation(ann.id, { [key]: v } as any);

  return (
    <div className="aeed-properties" style={{ padding: 10 }}>
      {/* ★ 第 17 轮：看板模式切换 — Radio 分段控制器（清晰两选一，替代模糊 checkbox） */}
      {ann.type === 'screen' && (
        <div style={{ padding: '6px 8px', background: 'rgba(64,158,255,0.08)', border: '1px solid rgba(64,158,255,0.25)', borderRadius: 5, marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 4, marginBottom: 5 }}>
            {([
              { key: 'world', label: isZh ? '🌐 3D世界坐标' : '🌐 World Coords', sub: isZh ? '融入模型' : 'In model' },
              { key: 'hud', label: isZh ? '🖥 HUD屏显' : '🖥 HUD Overlay', sub: isZh ? '驾驶舱' : 'Cockpit' },
            ] as const).map((opt) => {
              const active = ((ann as any).screenMode || 'hud') === opt.key;
              return (
                <button
                  key={opt.key}
                  onClick={() => {
                    if (opt.key === 'world' && (ann as any).screenMode !== 'world') {
                      // ★ HUD → World 切换时，自动设置合理的 3D 世界坐标（相机前方 80 单位处）
                      const viewer = storeViewer;
                      if (viewer?.getCamera?.() && viewer.getModel?.()) {
                        const cam = viewer.getCamera()!;
                        const model = viewer.getModel()!;
                        const dir = new THREE.Vector3(0, 0, -1);
                        if (cam.getWorldDirection) {
                          const wd = cam.getWorldDirection(new THREE.Vector3(0, 0, 0));
                          dir.x = wd.x; dir.y = wd.y; dir.z = wd.z;
                        }
                        const target = { x: cam.position.x + dir.x * 80, y: cam.position.y + dir.y * 80, z: cam.position.z + dir.z * 80 };
                        if (model.worldToLocal) {
                          const local = model.worldToLocal(new THREE.Vector3(target.x, target.y, target.z));
                          updateAnnotation(ann.id, { screenMode: 'world', position: [local.x, local.y, local.z] } as any);
                          return;
                        }
                        updateAnnotation(ann.id, { screenMode: 'world', position: [target.x, target.y, target.z] } as any);
                        return;
                      }
                    }
                    updateAnnotation(ann.id, { screenMode: opt.key } as any);
                  }}
                  style={{
                    flex: 1,
                    padding: '5px 6px',
                    borderRadius: 5,
                    border: `1.5px solid ${active ? '#3b82f6' : 'rgba(64,158,255,0.2)'}`,
                    background: active ? 'rgba(59,130,246,0.18)' : 'transparent',
                    color: active ? '#8fd3ff' : '#8a90a3',
                    fontSize: 11,
                    cursor: 'pointer',
                    textAlign: 'center',
                    lineHeight: 1.3,
                    transition: 'all .15s',
                  }}
                >
                  <div>{opt.label}</div>
                  <div style={{ fontSize: 9, opacity: 0.7 }}>{opt.sub}</div>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <button className="aeed-btn-s" style={{ flex: 1, fontSize: 10, padding: '3px 6px' }} title={isZh ? '在数据看板中编辑图表/数据集/模板' : 'Edit chart/dataset/template in Data tab'} onClick={() => requestRightTab('editor-data')}>✏️ {isZh ? '编辑内容' : 'Edit'}</button>
          </div>
        </div>
      )}
      {/* ★ 位置参数（x/y/z + 法线 nx/ny/nz）：紧凑布局 */}
      <PositionEditor ann={ann} isZh={isZh} />
      {/* ★ 朝向快捷预设：一键设表面法线方向（避免手填数值） */}
      <NormalPresets ann={ann} isZh={isZh} />
      {/* LOD / 层级 字段（紧凑分组） */}
      {groups.map((g) => (
        <div key={g.id} style={{ marginBottom: 6, padding: '5px 8px', background: 'rgba(15,32,60,0.4)', border: '1px solid rgba(64,158,255,0.15)', borderRadius: 5 }}>
          <div style={{ fontSize: 10, color: '#7ea6ff', fontWeight: 600, marginBottom: 4, letterSpacing: 0.3 }}>{isZh ? g.titleZh : g.titleEn}</div>
          {g.fields.map((f) => (
            <FieldRenderer key={f.key} field={f} value={values[f.key]} isZh={isZh} onChange={(v) => setField(f.key, v)} />
          ))}
        </div>
      ))}
    </div>
  );
};

export default AdvancedPanel;
