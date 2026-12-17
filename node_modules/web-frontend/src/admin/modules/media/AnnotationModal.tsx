/**
 * AnnotationModal — 标注抠图区域弹窗（多工具模式）
 *
 * 从 PolygonSelectModal 升级：左侧纯图标工具栏 + 右侧画布区。
 * 支持 5 种标注工具：矩形框选 / 多边形 / 自由套索 / 前景点(+) / 背景点(-)。
 * 布局规范：无长文字提示、底部精简、图标即意。
 *
 * 输出格式（按 toolMode）：
 *   box       → { type: 'box', data: [x, y, w, h] }  （归一化）
 *   polygon   → { type: 'polygon', data: [{x,y}, ...] }
 *   lasso     → { type: 'polygon', data: [{x,y}, ...] } （闭合后复用 polygon_points）
 *   pos_point → { type: 'points', data: [{x,y,label:1}, ...] }
 *   neg_point → { type: 'points', data: [{x,y,label:0}, ...] }
 */
import { Modal, Button, Tag, Space, Tooltip } from 'antd';
import { ThunderboltOutlined, UndoOutlined, ClearOutlined } from '@ant-design/icons';
import type { ToolMode } from './AnnotationToolbar';
import AnnotationToolbar from './AnnotationToolbar';

export interface AnnotationResult {
  type: 'box' | 'polygon' | 'points';
  /** 归一化坐标 0~1 */
  data: any;
}

interface Point2D {
  x: number;
  y: number;
  label?: number; // 1=前景 0=背景
}

/** 套索工具光标：模块级预计算（真实表达式，避免把 encodeURIComponent 塞进 JSX 字符串字面量） */
const LASSO_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.85 0 3.58-.5 5.07-1.37M22 12c0-1.66-1.34-3-3-3s-3 1.34-3 3"/></svg>'
)}") 0 24, crosshair`;

interface AnnotationModalProps {
  open: boolean;
  img: string | null;
  selectIdx: number | null;
  canvasWidth?: number;
  canvasHeight?: number;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  onClose: () => void;
  onMatSingle: () => void;
  onMatBatch: () => void;
  pendingCount: number;

  // ── 多工具状态（由父组件持有）──
  toolMode: ToolMode;
  onChangeTool: (mode: ToolMode) => void;
  polygonPoints: Point2D[];
  boxRect: [number, number, number, number] | null; // [x, y, w, h] 归一化
  posPoints: Point2D[];
  negPoints: Point2D[];
  isPolygonClosed: boolean;

  // ── Canvas 事件（根据 toolMode 不同行为）──
  onCanvasMouseDown: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onCanvasMouseMove: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onCanvasMouseUp: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onCanvasClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onCanvasDoubleClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  // ★ 套索专用事件（按住拖动→松手闭合）
  onLassoMouseDown?: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onLassoMouseMove?: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onLassoMouseUp?: (e: React.MouseEvent<HTMLCanvasElement>) => void;

  // ── 操作 ──
  onUndo: () => void;
  onClear: () => void;
  onClosePolygon: () => void;
}

export default function AnnotationModal({
  open,
  img,
  selectIdx,
  canvasWidth = 960,
  canvasHeight = 720,
  canvasRef,
  onClose,
  onMatSingle,
  onMatBatch,
  pendingCount,
  toolMode,
  onChangeTool,
  polygonPoints,
  boxRect,
  posPoints,
  negPoints,
  isPolygonClosed,
  onCanvasMouseDown,
  onCanvasMouseMove,
  onCanvasMouseUp,
  onCanvasClick,
  onCanvasDoubleClick,
  // ★ 套索事件
  onLassoMouseDown,
  onLassoMouseMove,
  onLassoMouseUp,
  onUndo,
  onClear,
  onClosePolygon,
}: AnnotationModalProps) {
  /** 当前工具下的状态摘要 */
  const statusText = () => {
    switch (toolMode) {
      case 'box':
        return boxRect ? `框 ${boxRect[2].toFixed(0)}×${boxRect[3].toFixed(0)}` : '拖拽画框';
      case 'polygon':
        return `${polygonPoints.length} 点${isPolygonClosed ? ' ✓' : ''}`;
      case 'lasso':
        return isPolygonClosed ? `${polygonPoints.length} 点 ✓` : '按住拖动圈选';
      case 'pos_point':
        return `+${posPoints.length} 点`;
      case 'neg_point':
        return `-${negPoints.length} 点`;
      default:
        return '';
    }
  };

  /** 是否有有效选区（可执行批量） */
  const hasSelection =
    (toolMode === 'box' && !!boxRect) ||
    (toolMode === 'polygon' && isPolygonClosed) ||
    (toolMode === 'lasso' && isPolygonClosed) ||
    ((toolMode === 'pos_point' || toolMode === 'neg_point') &&
      (posPoints.length > 0 || negPoints.length > 0));

  return (
    <Modal
      title={
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          标注抠图区域
          <span style={{ fontSize: 12, fontWeight: 400, color: '#94a3b8', marginLeft: 8 }}>
            第 {selectIdx != null ? selectIdx + 1 : '-'} 张 → 全部帧
          </span>
        </span>
      }
      open={open}
      onCancel={onClose}
      footer={null}
      width={780}
      destroyOnHidden
    >
      {img && (
        <div style={{ display: 'flex', gap: 10 }}>
          {/* ═══ 左侧：纯图标工具栏 ═══ */}
          <AnnotationToolbar value={toolMode} onChange={onChangeTool} />

          {/* ═══ 右侧：画布区 + 底部操作 ═══ */}
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* 画布区 */}
            <div
              style={{
                position: 'relative',
                width: '100%',
                height: 440,
                overflow: 'hidden',
                borderRadius: 8,
                background: '#0f172a',
              }}
            >
              <img
                src={img}
                alt="标注"
                draggable={false}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  objectFit: 'contain',
                }}
              />
              <canvas
                data-annotation-canvas
                width={canvasWidth}
                height={canvasHeight}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: '100%',
                  cursor:
                    toolMode === 'box'
                      ? 'crosshair'
                      : toolMode === 'lasso'
                        ? LASSO_CURSOR
                        : toolMode === 'pos_point' || toolMode === 'neg_point'
                          ? 'cell'
                          : 'crosshair',
                  zIndex: 5,
                }}
                ref={canvasRef}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'box') onCanvasMouseDown(e);
                  else if (toolMode === 'lasso' && onLassoMouseDown) onLassoMouseDown(e);
                  else onCanvasClick(e);
                }}
                onMouseMove={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'box') onCanvasMouseMove(e);
                  else if (toolMode === 'lasso' && onLassoMouseMove) onLassoMouseMove(e);
                }}
                onMouseUp={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'box') onCanvasMouseUp(e);
                  else if (toolMode === 'lasso' && onLassoMouseUp) onLassoMouseUp(e);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'polygon') onCanvasDoubleClick(e);
                }}
              />
            </div>

            {/* 底部操作栏 — 紧凑单行 */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 8,
                flexWrap: 'wrap',
                gap: 6,
              }}
            >
              {/* 左侧：状态 + 撤销/清空 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag color={hasSelection ? 'blue' : 'default'} style={{ margin: 0 }}>
                  {statusText()}
                </Tag>
                {toolMode === 'polygon' && !isPolygonClosed && polygonPoints.length >= 3 && (
                  <Button size="small" type="link" onClick={onClosePolygon}>
                    闭合
                  </Button>
                )}
                <Button
                  size="small"
                  icon={<UndoOutlined />}
                  disabled={
                    (toolMode === 'box' && !boxRect) ||
                    (toolMode === 'polygon' && polygonPoints.length === 0) ||
                    (toolMode === 'lasso' && !isPolygonClosed) ||
                    ((toolMode === 'pos_point' || toolMode === 'neg_point') &&
                      posPoints.length === 0 &&
                      negPoints.length === 0)
                  }
                  onClick={onUndo}
                >
                  撤销
                </Button>
                <Button size="small" icon={<ClearOutlined />} danger ghost onClick={onClear}>
                  清空
                </Button>
              </div>

              {/* 右侧：取消 + 抠图按钮 */}
              <Space size={4}>
                <Button size="small" onClick={onClose}>
                  取消
                </Button>
                {hasSelection && (
                  <>
                    <Tooltip title="用当前标注仅抠选中的这一张图">
                      <Button
                        size="small"
                        type="primary"
                        icon={<ThunderboltOutlined />}
                        onClick={onMatSingle}
                        style={{ background: '#16a34a', borderColor: '#16a34a' }}
                      >
                        仅此张
                      </Button>
                    </Tooltip>
                    <Tooltip title={toolMode === 'pos_point' || toolMode === 'neg_point'
                      ? '点模式将自动检测全部帧（SAM2 传播）'
                      : '用当前框选/多边形作为首帧提示，SAM2 追踪抠完全部帧'}>
                      <Button
                        size="small"
                        type="primary"
                        icon={<ThunderboltOutlined />}
                        onClick={onMatBatch}
                        disabled={pendingCount === 0}
                        style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                      >
                        批量全部 {pendingCount > 0 ? pendingCount : ''}
                      </Button>
                    </Tooltip>
                  </>
                )}
              </Space>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
