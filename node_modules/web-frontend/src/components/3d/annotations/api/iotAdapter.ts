/**
 * iotAdapter - IoT 数据可移植层（数据看板真实数据接入点）
 *
 * ★ 设计：DataPanel 只调 `getIoTAdapter()`，不直接 fetch。
 *   当前默认 = mock 适配器（无后端也能跑演示）；
 *   独立项目接真实时序库 = `setIoTAdapter(restAdapter)`，DataPanel 零改动。
 *
 * ★ 对齐仿真 UI v2 的"数据看板"：KPI + 趋势。binding 字段驱动取数。
 */
export interface IoTBinding {
  source: 'mock' | 'rest' | 'ws';
  endpoint?: string;
  datasourceId: string;
  entityId: string;
  metric?: string;
}

export interface IoTSample {
  t: string; // 时间戳
  v: number; // 数值
}

export interface IoTReadout {
  kpi: { label: string; value: number; unit: string }[];
  series: IoTSample[];
}

export interface IoTAdapter {
  /** 拉取某标注绑定源的实时读数（KPI + 近 N 点趋势） */
  read(binding: IoTBinding, lang?: 'zh' | 'en'): Promise<IoTReadout>;
}

/** 默认 mock 适配器：生成稳定的伪随机 KPI + 7 点趋势 */
const mockAdapter: IoTAdapter = {
  async read(binding, lang = 'zh') {
    const seed = (binding.datasourceId + binding.entityId).split('').reduce((s, c) => s + c.charCodeAt(0), 0);
    const jitter = (n: number) => Math.round((((seed * 9301 + n * 49297) % 233280) / 233280) * 100) / 100;
    const kpi = [
      { label: lang === 'zh' ? '温度' : 'Temp', value: 20 + jitter(1) * 10, unit: '°C' },
      { label: lang === 'zh' ? '湿度' : 'Humidity', value: 50 + jitter(2) * 30, unit: '%' },
      { label: lang === 'zh' ? '在线率' : 'Online', value: 95 + jitter(3) * 5, unit: '%' },
    ];
    const series: IoTSample[] = Array.from({ length: 7 }).map((_, i) => ({
      t: `D${i + 1}`,
      v: 40 + jitter(i + 10) * 60,
    }));
    return { kpi, series };
  },
};

let adapter: IoTAdapter = mockAdapter;

export function getIoTAdapter(): IoTAdapter {
  return adapter;
}

/** 独立项目替换为真实 REST/WebSocket 适配器 */
export function setIoTAdapter(a: IoTAdapter): void {
  adapter = a;
}
