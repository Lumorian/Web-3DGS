/**
 * 模型管理 - 模型详情页（集成 Spark Viewer 3D 预览）
 */

import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Card, Row, Col, Descriptions, Tag, Button, Space, Spin, Statistic, Tooltip,  } from 'antd';
import { message } from '@/shared/message';
import {
  ArrowLeftOutlined,
  EditOutlined,
  DeleteOutlined,
  DownloadOutlined,
  BoxPlotOutlined,
  FileImageOutlined,
  DatabaseOutlined,
  CameraOutlined,
  AimOutlined,
  EyeOutlined,
  RotateLeftOutlined,
} from '@ant-design/icons';
import { SparkViewer } from '@/components/3d/Spark/SparkViewer';
import type { IModel, ModelStatus, ModelCategory } from '../types';
import { modelApi } from '../api';

// 状态映射
const statusMap: Record<ModelStatus, { color: string; text: string }> = {
  pending: { color: 'gold', text: '待审核' },
  approved: { color: 'green', text: '已通过' },
  rejected: { color: 'red', text: '已驳回' },
  archived: { color: 'default', text: '已归档' },
  disabled: { color: 'gray', text: '已禁用' },
};

// 分类映射
const categoryMap: Record<ModelCategory, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
  vehicle: '载具',
  box: '盒子',
  animation: '动画',
  nature: '自然',
  animal: '动物',
  architecture: '建筑',
  food: '食物',
  industry: '工业',
  art: '艺术',
  other: '其他',
};

// 格式映射
const formatMap: Record<string, string> = {
  glb: 'GLB',
  gltf: 'GLTF',
  fbx: 'FBX',
  obj: 'OBJ',
  ply: 'PLY',
  splat: 'Splat (3DGS)',
};

/** 解析 camera_params JSON 字符串 → 统一格式 { position, target, zoom, ... }（兼容三种格式）
 *  - viewer26 实际格式（球坐标）: { p:[x,y,z], a:[α,β,γ], d:distance, f:fov, ap, at, cm }
 *  - viewer26 早期格式:           { p:[x,y,z], t:[x,y,z], f:fov }
 *  - 标准笛卡尔格式:               { position:[x,y,z], target:[x,y,z], zoom:n } */
function parseCameraParams(raw?: string): {
  position: number[]; target: number[]; zoom: number;
  angles?: number[]; distance?: number; fov?: number;
  mode?: string; animationTime?: number;
} | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    // ★ viewer26 当前球坐标格式: { p, a, d, f, ap, at, cm }
    if (Array.isArray(obj?.p) && obj.p.length === 3 &&
        Array.isArray(obj?.a) && obj.a.length === 3 &&
        typeof obj?.d === 'number') {
      // 球坐标 → target：视线方向由 α(方位/yaw) β(俯仰/pitch) 决定
      const [px, py, pz] = obj.p;
      const alpha = (obj.a[0] * Math.PI) / 180;
      const beta  = (obj.a[1] * Math.PI) / 180;
      const dist  = obj.d;
      const dx = Math.cos(beta) * Math.sin(alpha);
      const dy = Math.sin(beta);
      const dz = Math.cos(beta) * Math.cos(alpha);
      return {
        position: obj.p,
        target: [px + dx * dist, py + dy * dist, pz + dz * dist],
        zoom: dist,
        angles: obj.a,
        distance: dist,
        fov: obj.f,
        mode: obj.cm,
        animationTime: obj.at,
      };
    }
    // viewer26 早期笛卡尔格式: { p, t, f }
    if (Array.isArray(obj?.p) && obj.p.length === 3 &&
        Array.isArray(obj?.t) && obj.t.length === 3 &&
        typeof obj?.f === 'number') {
      return { position: obj.p, target: obj.t, zoom: obj.f };
    }
    // 标准笛卡尔格式: { position, target, zoom }
    if (Array.isArray(obj?.position) && obj.position.length === 3 &&
        Array.isArray(obj?.target) && obj.target.length === 3 &&
        typeof obj?.zoom === 'number') {
      return obj;
    }
  } catch { /* ignore */ }
  return null;
}

export const ModelDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [model, setModel] = useState<IModel | null>(null);

  useEffect(() => {
    if (!id) {
      message.error('模型 ID 不能为空');
      navigate('/admin/models');
      return;
    }

    // 获取模型详情
    modelApi.getById(id)
      .then((response) => {
        setModel(response.data);
      })
      .catch(() => {
        message.error('获取模型信息失败');
        navigate('/admin/models');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [id, navigate]);

  // 删除模型
  const handleDelete = async () => {
    if (!id) return;
    
    try {
      await modelApi.delete(id);
      message.success('删除成功');
      navigate('/admin/models');
    } catch {
      message.error('删除失败');
    }
  };

  // 下载模型
  const handleDownload = () => {
    if (!model) return;
    
    const link = document.createElement('a');
    link.href = model.modelUrl;
    link.download = `${model.name}.${model.format}`;
    link.click();
    message.success('开始下载');
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 100 }}>
        <Spin size="large" tip="加载中..." />
      </div>
    );
  }

  if (!model) {
    return (
      <Card>
        <p>模型不存在</p>
        <Button onClick={() => navigate('/admin/models')}>返回列表</Button>
      </Card>
    );
  }

  const statusInfo = statusMap[model.status];
  const fileSizeMB = (model.fileSize / (1024 * 1024)).toFixed(2);

  return (
    <div>
      {/* 顶部操作栏 */}
      <Card style={{ marginBottom: 16 }}>
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/admin/models')}>
            返回
          </Button>
          {/* ★ 编辑按钮暂指向列表页（暂无独立编辑表单，详情页已含完整信息） */}
          <Tooltip title="暂无独立的编辑表单；模型的名称/分类/描述/镜头等字段可通过后端 API 修改，并在此页面查看效果。">
            <Button icon={<EditOutlined />} onClick={() => message.info('暂未实现独立编辑表单，请通过 API 或数据库修改字段')}>
              编辑
            </Button>
          </Tooltip>
          <Button icon={<DownloadOutlined />} onClick={handleDownload}>
            下载
          </Button>
          <Button danger icon={<DeleteOutlined />} onClick={handleDelete}>
            删除
          </Button>
        </Space>
      </Card>

      <Row gutter={16}>
        {/* 左侧：3D 预览 */}
        <Col span={16}>
          <Card title="3D 预览" bordered={false}>
            <div style={{ height: 600, background: '#000', borderRadius: 8, overflow: 'hidden' }}>
              {model.format === 'splat' || model.format === 'ply' ? (
                <SparkViewer
                  splatUrl={model.modelUrl}
                  autoRotate={false}
                  enableControls={true}
                  showStats={true}
                />
              ) : (
                <div
                  style={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    fontSize: 16,
                  }}
                >
                  <p>该格式暂不支持 3D 预览（仅支持 Splat/PLY 格式）</p>
                </div>
              )}
            </div>
          </Card>
        </Col>

        {/* 右侧：详细信息 */}
        <Col span={8}>
          <Card title="模型信息" bordered={false} style={{ marginBottom: 16 }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="名称">{model.name}</Descriptions.Item>
              <Descriptions.Item label="分类">
                <Tag>{categoryMap[model.category]}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={statusInfo.color}>{statusInfo.text}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="格式">
                <Tag>{formatMap[model.format] || model.format}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="文件大小">
                <Space>
                  <DatabaseOutlined />
                  {fileSizeMB} MB
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="面数">
                <Space>
                  <BoxPlotOutlined />
                  {model.polygonCount?.toLocaleString() || '-'}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="贴图数量">
                <Space>
                  <FileImageOutlined />
                  {model.textureCount || '-'}
                </Space>
              </Descriptions.Item>
            </Descriptions>
          </Card>

          <Card title="描述" bordered={false} style={{ marginBottom: 16 }}>
            <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
              {model.description || '暂无描述'}
            </p>
          </Card>

          <Card title="标签" bordered={false} style={{ marginBottom: 16 }}>
            <Space wrap>
              {model.tags && model.tags.length > 0 ? (
                model.tags.map((tag, index) => (
                  <Tag key={index}>{tag}</Tag>
                ))
              ) : (
                <span style={{ color: '#999' }}>暂无标签</span>
              )}
            </Space>
          </Card>

          <Card title="元数据" bordered={false}>
            <pre style={{ fontSize: 12, maxHeight: 200, overflow: 'auto' }}>
              {JSON.stringify(model.metadata || {}, null, 2)}
            </pre>
          </Card>

          {/* ★ 镜头坐标（camera_params）- 来自 Showcase 截图保存 */}
          <Card title={<><CameraOutlined /> 镜头坐标</>} bordered={false} style={{ marginTop: 16 }}>
            {(() => {
              const cam = parseCameraParams(model.cameraParams || (model as any).camera_params);
              if (!cam) {
                return <p style={{ color: '#999', margin: 0 }}>
                  暂无 — 去 Showcase 打开模型点击「📷 截图保存」即可记录
                </p>;
              }
              // ★ viewer26 球坐标格式额外展示 α/β/γ / 距离 / 视角 / 模式
              const isSpherical = !!cam.angles && !!cam.distance;
              return (
                <Descriptions column={1} size="small" colon={false}>
                  <Descriptions.Item label={<><AimOutlined /> 位置 (x,y,z)</>}>
                    <code style={{ fontSize: 12 }}>{cam.position.map(v => v.toFixed(3)).join(', ')}</code>
                  </Descriptions.Item>
                  <Descriptions.Item label={<><EyeOutlined /> 注视点 (x,y,z){isSpherical ? '（由球坐标反算）' : ''}</>}>
                    <code style={{ fontSize: 12 }}>{cam.target.map(v => v.toFixed(3)).join(', ')}</code>
                  </Descriptions.Item>
                  <Descriptions.Item label="距离 / zoom">
                    <code style={{ fontSize: 12 }}>{cam.zoom.toFixed(2)}</code>
                  </Descriptions.Item>
                  {isSpherical && (
                    <>
                      <Descriptions.Item label="球坐标角 (α/β/γ)">
                        <code style={{ fontSize: 12 }}>{cam.angles!.map(v => v.toFixed(1) + '°').join(', ')}</code>
                      </Descriptions.Item>
                      <Descriptions.Item label="视角 fov">
                        <code style={{ fontSize: 12 }}>{cam.fov!.toFixed(0)}°</code>
                      </Descriptions.Item>
                      <Descriptions.Item label="相机模式 / 动画">
                        <code style={{ fontSize: 12 }}>{cam.mode || 'orbit'}{typeof cam.animationTime === 'number' ? ` · ${cam.animationTime.toFixed(2)}s` : ''}</code>
                      </Descriptions.Item>
                    </>
                  )}
                </Descriptions>
              );
            })()}
          </Card>

          {/* ★ 模型朝向（modelTransform）- 来自 metadata_json.renderConfig.modelTransform */}
          {(() => {
            const meta = model.metadata || {};
            const mt = (meta as any).renderConfig?.modelTransform;
            if (!mt || !mt.rotation) return null;
            return (
              <Card title={<><RotateLeftOutlined /> 模型朝向</>} bordered={false} style={{ marginTop: 16 }}>
                <Descriptions column={1} size="small" colon={false}>
                  <Descriptions.Item label="旋转 (rx,ry,rz)">
                    {Array.isArray(mt.rotation)
                      ? <code style={{ fontSize: 12 }}>{mt.rotation.map((v: number) => (v * 180 / Math.PI).toFixed(1) + '°').join(', ')}</code>
                      : <code style={{ fontSize: 12 }}>{JSON.stringify(mt.rotation)}</code>
                    }
                  </Descriptions.Item>
                  {mt.position && Array.isArray(mt.position) && (
                    <Descriptions.Item label="位移 (x,y,z)">
                      <code style={{ fontSize: 12 }}>{mt.position.map((v: number) => v.toFixed(3)).join(', ')}</code>
                    </Descriptions.Item>
                  )}
                  {mt.scale !== undefined && (
                    <Descriptions.Item label="缩放">
                      <code style={{ fontSize: 12 }}>{Array.isArray(mt.scale) ? mt.scale.map((v: number) => v.toFixed(2)).join(', ') : String(mt.scale)}</code>
                    </Descriptions.Item>
                  )}
                </Descriptions>
              </Card>
            );
          })()}
        </Col>
      </Row>

      {/* 底部：审核信息 */}
      {(model.reviewedBy || model.rejectionReason) && (
        <Card title="审核信息" style={{ marginTop: 16 }}>
          <Descriptions column={2}>
            <Descriptions.Item label="审核者">
              {model.reviewedBy || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="审核时间">
              {model.reviewedAt || '-'}
            </Descriptions.Item>
            {model.rejectionReason && (
              <Descriptions.Item label="驳回原因" span={2}>
                <span style={{ color: '#ff4d4f' }}>{model.rejectionReason}</span>
              </Descriptions.Item>
            )}
          </Descriptions>
        </Card>
      )}

      {/* 时间信息 */}
      <Card style={{ marginTop: 16 }}>
        <Row gutter={16}>
          <Col span={8}>
            <Statistic title="创建者" value={model.createdBy} />
          </Col>
          <Col span={8}>
            <Statistic
              title="创建时间"
              value={new Date(model.createdAt).toLocaleString('zh-CN')}
            />
          </Col>
          <Col span={8}>
            <Statistic
              title="更新时间"
              value={new Date(model.updatedAt).toLocaleString('zh-CN')}
            />
          </Col>
        </Row>
      </Card>
    </div>
  );
};

export default ModelDetail;
