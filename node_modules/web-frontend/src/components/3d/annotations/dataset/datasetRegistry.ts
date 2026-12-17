/**
 * datasetRegistry - 数据集（DatasetModel）抽象（数据源优先 · 看板核心）
 *
 * ★ 数据源=数据集：把 Excel/数据库表/REST/列表字段 定义成【数据集】，含指标(metrics)/维度(dimensions)。
 *   看板字段从数据集选 → 动态渲染；数据集可复用、可保存。
 * ★ 复用 binding 取数层：datasetToBinding(ds) 转成 AnnotationBinding → 走 useBindingData(mock/rest/ws)。
 * ★ 内置 mock 数据集（无后端也能看效果）；新增数据源=registerDataset(ds)。
 */
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';

export interface DatasetMetric {
  key: string;
  label: string;
  unit?: string;
  /** 聚合方式（预留多行/汇总） */
  aggregate?: 'sum' | 'avg' | 'max' | 'min' | 'count';
}
export interface DatasetDimension {
  key: string;
  label: string;
  type?: 'category' | 'time' | 'geo';
}
export interface DatasetModel {
  id: string;
  name: string;
  source: 'mock' | 'rest' | 'ws' | 'db';
  endpoint?: string;                       // REST/DB 取数地址
  /** 字段映射：字段名(key) → 数据源 JSON 路径（mock 可省略，自动生成） */
  fields: Record<string, string>;
  metrics: DatasetMetric[];
  dimensions: DatasetDimension[];
  /** 样例/说明（Excel 上传可给出列头） */
  sample?: string[];
}

const registry = new Map<string, DatasetModel>();

export function registerDataset(ds: DatasetModel): void {
  registry.set(ds.id, ds);
}
export function getDataset(id: string | undefined): DatasetModel | undefined {
  if (!id) return undefined;
  return registry.get(id);
}
export function listDatasets(): DatasetModel[] {
  return Array.from(registry.values());
}

/** 把 DatasetModel 转成 binding（复用 binding 数据源取数） */
export function datasetToBinding(ds: DatasetModel): AnnotationBinding {
  const fields: Record<string, string> = {};
  ds.metrics.forEach((m) => { fields[m.label] = ds.fields[m.key] || m.key; });
  return { source: ds.source === 'db' ? 'rest' : ds.source, endpoint: ds.endpoint, fields, refreshCards: [] };
}

/* ============ 内置 mock 数据集（无后端演示用） ============ */
registerDataset({
  id: 'device-monitor',
  name: '设备监测',
  source: 'mock',
  fields: {},
  metrics: [
    { key: 'temp', label: '温度', unit: '°C' },
    { key: 'humidity', label: '湿度', unit: '%' },
    { key: 'alarms', label: '告警数', unit: '次' },
    { key: 'online', label: '在线率', unit: '%' },
  ],
  dimensions: [{ key: 'device', label: '设备', type: 'category' }],
  sample: ['device', 'temp', 'humidity', 'alarms', 'online'],
});

registerDataset({
  id: 'visitor-flow',
  name: '访客趋势',
  source: 'mock',
  fields: {},
  metrics: [
    { key: 'visitors', label: '访客量', unit: '人' },
    { key: 'cars', label: '车流量', unit: '辆' },
  ],
  dimensions: [{ key: 'date', label: '日期', type: 'time' }],
  sample: ['date', 'visitors', 'cars'],
});

registerDataset({
  id: 'maintenance',
  name: '维保情况',
  source: 'mock',
  fields: {},
  metrics: [
    { key: 'cost', label: '维保支出', unit: '元' },
    { key: 'done', label: '维保达成率', unit: '%' },
    { key: 'due', label: '即将到期', unit: '单' },
  ],
  dimensions: [{ key: 'month', label: '月份', type: 'time' }],
  sample: ['month', 'cost', 'done', 'due'],
});
