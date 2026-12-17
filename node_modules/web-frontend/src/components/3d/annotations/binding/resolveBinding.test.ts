/**
 * resolveBinding 单元测试（Phase 3 · 数据绑定解析层）
 *
 * 覆盖：mock 源按字段路径生成并解析（嵌套路径）、rest 源失败自动降级 mock（永不 reject）、
 * fields 缺失的脏数据防御。
 */
import { describe, it, expect } from 'vitest';
import { resolveBinding } from './resolveBinding';

describe('resolveBinding', () => {
  it('mock 源按字段路径生成嵌套对象并解析', async () => {
    const rows = await resolveBinding(
      { source: 'mock', fields: { '温度': 'env.temperature', '告警数': 'alarms.count' }, refreshCards: [] },
      0,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].label).toBe('温度');
    expect(rows[1].label).toBe('告警数');
    expect(typeof rows[0].raw).toBe('number');
    expect(typeof rows[1].raw).toBe('number');
  });

  it('rest 源失败自动降级 mock，永不 reject', async () => {
    const rows = await resolveBinding(
      { source: 'rest', endpoint: '/api/definitely-not-exist', fields: { v: 'value' }, refreshCards: [] },
      0,
      new AbortController().signal,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('v');
    expect(rows[0].value).not.toBe('—'); // 降级 mock 产生数值
  });

  it('fields 缺失的脏数据不崩（防御）', async () => {
    const rows = await resolveBinding({ source: 'mock', fields: {}, refreshCards: [] }, 0);
    expect(rows).toEqual([]);
  });

  it('未注册 source 回退 mock 插件', async () => {
    const rows = await resolveBinding(
      { source: 'ws' as any, fields: { x: 'a.b' }, refreshCards: [] },
      0,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('x');
  });
});
