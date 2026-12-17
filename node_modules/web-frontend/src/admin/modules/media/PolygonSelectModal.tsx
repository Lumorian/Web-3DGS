/**
 * PolygonSelectModal - 放大框选弹窗（纯展示组件）
 * 从 VideoToImgsPage 抽离，行为与原 Modal 完全一致：
 *  - 坐标采用 Canvas 像素空间（width=960/height=720），由父组件 getNormalizedPolygon 归一化
 *  - 点击添加顶点、双击第一个点闭合、批量复用到所有帧
 */
import { Modal, Button, Tag } from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';

interface PolygonPoint {
  x: number;
  y: number;
}

interface PolygonSelectModalProps {
  open: boolean;
  img: string | null;
  selectIdx: number | null;
  points: PolygonPoint[];
  closed: boolean;
  /** canvas 像素宽高（用于坐标换算） */
  canvasWidth?: number;
  canvasHeight?: number;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  onClose: () => void;
  onCanvasClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onCanvasDoubleClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onClosePolygon: () => void;
  onUndoPoint: () => void;
  onClearPolygon: () => void;
  onMatSingle: () => void;
  onMatBatch: () => void;
  /** 未抠图帧数量，用于禁用批量按钮 */
  pendingCount: number;
}

export default function PolygonSelectModal({
  open,
  img,
  selectIdx,
  points,
  closed,
  canvasWidth = 960,
  canvasHeight = 720,
  canvasRef,
  onClose,
  onCanvasClick,
  onCanvasDoubleClick,
  onClosePolygon,
  onUndoPoint,
  onClearPolygon,
  onMatSingle,
  onMatBatch,
  pendingCount,
}: PolygonSelectModalProps) {
  return (
    <Modal
      title={
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          🔍 放大框选抠图区域
          <span style={{ fontSize: 12, fontWeight: 400, color: '#64748b', marginLeft: 8 }}>
            在第 {selectIdx != null ? selectIdx + 1 : '-'} 张上标注，选区将应用于全部未抠图帧
          </span>
        </span>
      }
      open={open}
      onCancel={onClose}
      footer={null}
      width={720}
      destroyOnHidden
    >
      {img && (
        <div>
          {/* 提示条 */}
          <div style={{
            background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af',
            borderRadius: 6, padding: '6px 10px', fontSize: 12, marginBottom: 10, lineHeight: 1.5,
          }}>
            在大图上 <strong>点击添加顶点</strong> 绘制多边形（≥3 点），<strong>双击第一个点</strong> 或点「闭合区域」完成选区。
            选区为归一化坐标，<strong>批量抠图时会自动映射到每张图片</strong>，无需逐张标注。
          </div>

          {/* 大图 + Canvas 叠加 */}
          <div style={{ position: 'relative', width: '100%', maxHeight: 460, overflow: 'hidden', borderRadius: 8, background: '#0f172a' }}>
            <img
              src={img}
              alt="放大框选"
              style={{ width: '100%', display: 'block', maxHeight: 460, objectFit: 'contain' }}
              draggable={false}
            />
            <canvas
              data-polygon-modal-canvas
              width={canvasWidth}
              height={canvasHeight}
              style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                cursor: 'crosshair', zIndex: 5,
              }}
              onClick={(e) => {
                e.stopPropagation();
                onCanvasClick(e);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onCanvasDoubleClick(e);
              }}
              ref={canvasRef}
            />
          </div>

          {/* Modal 底部工具栏 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: '#475569', fontWeight: 600 }}>
              🔷 已选 {points.length} 个顶点
            </span>
            {!closed ? (
              <>
                <Button size="small" type="primary" ghost disabled={points.length < 3} onClick={onClosePolygon}>
                  闭合区域
                </Button>
                <Button size="small" danger ghost disabled={points.length === 0} onClick={onUndoPoint}>
                  撤销
                </Button>
                <Button size="small" onClick={onClearPolygon}>清空重选</Button>
              </>
            ) : (
              <Tag color="green" style={{ fontSize: 12 }}>✓ 选区已闭合</Tag>
            )}

            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <Button size="small" onClick={onClose}>取消</Button>
              {closed && (
                <>
                  {/* 单张：仅当前参考帧 */}
                  {selectIdx != null && (
                    <Button size="small" type="primary" icon={<ThunderboltOutlined />}
                      onClick={onMatSingle}
                      style={{ background: '#16a34a', borderColor: '#16a34a' }}
                    >仅抠此张</Button>
                  )}
                  {/* 批量：所有未抠图帧 */}
                  <Button size="small" type="primary" icon={<ThunderboltOutlined />}
                    onClick={onMatBatch}
                    style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                    disabled={pendingCount === 0}
                  >
                    批量抠图全部 {pendingCount} 帧
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
