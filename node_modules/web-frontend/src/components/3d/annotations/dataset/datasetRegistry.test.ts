/**
 * datasetRegistry 单元测试（Phase 7 · 数据源=数据集）
 */
import { describe, it, expect } from 'vitest';
import { listDatasets, getDataset, datasetToBinding } from './datasetRegistry';

describe('datasetRegistry', () => {
  it('内置数据集已注册（设备监测/访客趋势/维保情况）', () => {
    const ids = listDatasets().map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(['device-monitor', 'visitor-flow', 'maintenance']));
  });

  it('datasetToBinding 把指标映射为字段（label→路径）', () => {
    const b = datasetToBinding(getDataset('device-monitor')!);
    expect(b.source).toBe('mock');
    expect(b.fields['温度']).toBe('temp');
    expect(b.fields['告警数']).toBe('alarms');
    expect(b.fields['在线率']).toBe('online');
  });

  it('getDataset 未命中返回 undefined', () => {
    expect(getDataset('nope')).toBeUndefined();
  });
});
