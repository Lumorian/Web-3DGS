// 环境模块声明：CDN ESM 动态导入（Vite 运行时加载，无官方类型）。
// 放在 .d.ts 中以避免普通 .ts 中 declare module 触发 TS2664（augmentation）报错。
declare module 'https://cdn.jsdelivr.net/npm/gaussian-splatting-web@1.0.0/+esm';
