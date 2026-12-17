/**
 * OpenSplat 高斯生成模块 - 统一导出
 *
 * 默认导出：OpenSplatTabs（三页签容器：生成 / 模型列表 / 模型日志）
 * 兼容导出：OpenSplatGeneration（原单页生成界面）
 */
export { OpenSplatTabs, OpenSplatTabs as default } from './OpenSplatTabs';
export { OpenSplatGeneration } from './OpenSplatPage';
export { OpenSplatModels } from './OpenSplatModels';
export { OpenSplatLogs } from './OpenSplatLogs';
