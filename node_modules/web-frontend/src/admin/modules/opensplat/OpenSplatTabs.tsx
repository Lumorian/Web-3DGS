/**
 * OpenSplat 高斯生成 - 三页签容器
 *
 * 页签：
 *  1. 3D 高斯生成  - 当前生成界面（上传图片/视频 → 训练 → 预览）
 *  2. 模型列表    - 查看已生成的模型，预览、查看开始/结束时间、编辑入口
 *  3. 模型日志    - 查看每个训练任务的详细日志，便于复盘改进
 *
 * 跨页签联动：
 *  - 模型列表「导入精修」→ 自动切到「生成」页签 + 注入模型数据进入精修模式
 */
import React, { useState, useCallback } from 'react';
import { Tabs } from 'antd';
import {
  ExperimentOutlined, AppstoreOutlined, FileTextOutlined,
} from '@ant-design/icons';
import { OpenSplatGeneration } from './OpenSplatPage';
import { OpenSplatModels } from './OpenSplatModels';
import { OpenSplatLogs } from './OpenSplatLogs';

/** 从模型列表导入精修的模型数据（轻量，只传必要字段） */
export interface ImportedRefineModel {
  name: string;
  uid: string;
  result_url?: string;
  size_mb?: number;
  /** v1.3：原图/COLMAP 可用性（后端 can_refine 字段） */
  can_refine?: boolean;
  refine_reason?: string;
  /** 来自 meta.json 的训练元数据 */
  meta?: {
    source_step?: number;
    final_step?: number;
    [key: string]: any;
  };
  /** 源步数 */
  source_step?: number;
  /** 最终步数 */
  final_step?: number;
}

export const OpenSplatTabs: React.FC = () => {
  const [activeTab, setActiveTab] = useState('generation');
  /** 跨页签传递：模型列表点击「导入精修」时设置，生成页读取后清空 */
  const [importedModel, setImportedModel] = useState<ImportedRefineModel | null>(null);
  /** ★ v2.22 训练启动信号：生成页进入训练任务时 +1，模型日志监听后启动 1s 自动刷新 */
  const [trainingStartedTick, setTrainingStartedTick] = useState<number>(0);
  /** ★ v2.26 切换到日志页签时的刷新信号 */
  const [logTabActivatedTick, setLogTabActivatedTick] = useState<number>(0);

  /** 模型列表点击「导入精修」→ 切到生成页 + 传入模型 */
  const handleImportRefine = useCallback((model: any) => {
    setImportedModel({
      name: model.name,
      uid: model.uid,
      result_url: model.result_url,
      size_mb: model.size_mb,
      // v1.3：把原图/COLMAP 可用性透传给生成页，未通过则禁用并提示
      can_refine: model.can_refine,
      refine_reason: model.refine_reason,
    });
    // 立即切换到「生成」页签，用户看到精修模式已就绪
    setActiveTab('generation');
  }, []);

  /** 生成页消费完 importedModel 后回调清空（避免重复触发） */
  const handleImportConsumed = useCallback(() => {
    setImportedModel(null);
  }, []);

  /** 训练完成时自动切换到模型列表页签（预览结果） */
  const handleTrainingComplete = useCallback((_url: string | null, _isRefine: boolean) => {
    setActiveTab('models');
  }, []);

  const items = [
    {
      key: 'generation',
      label: <span><ExperimentOutlined /> 3D 高斯生成</span>,
      children: (
        <OpenSplatGeneration
          importedModel={importedModel}
          onImportConsumed={handleImportConsumed}
          onTrainingComplete={handleTrainingComplete}
          onTrainingStart={() => setTrainingStartedTick((v) => v + 1)}
        />
      ),
    },
    {
      key: 'models',
      label: <span><AppstoreOutlined /> 模型列表</span>,
      children: <OpenSplatModels onImportRefine={handleImportRefine} />,
    },
    {
      key: 'logs',
      label: <span><FileTextOutlined /> 模型日志</span>,
      children: <OpenSplatLogs trainingStartedTick={trainingStartedTick} logTabActivatedTick={logTabActivatedTick} />,
    },
  ];

  return (
    <div className="os-tabs-page">
      <style>{`
        .os-tabs-page { padding: 0; }
        .os-tabs-page .ant-tabs-nav { margin-bottom: 6px !important; }
        .os-tabs-page .ant-tabs-nav::before { border-bottom: 1px solid #e5e7eb !important; }
        .os-tabs-page .ant-tabs-tab { padding: 4px 0 !important; font-size: 13.5px; }
      `}</style>
      <Tabs
        activeKey={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          // ★ v2.26 切换到日志页签时发送刷新信号，确保任务列表立即更新
          if (key === 'logs') {
            setLogTabActivatedTick(t => t + 1);
          }
        }}
        items={items}
        size="large"
        destroyOnHidden={false}
      />
    </div>
  );
};

export default OpenSplatTabs;
