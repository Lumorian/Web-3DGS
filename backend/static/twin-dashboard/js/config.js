/**
 * TwinViewer 默认配置
 * 集中管理默认模型路径与常量
 */
export const TWIN_CONFIG = {
  defaultModels: {
    glb: '/static-models/generated/instantmesh_1777609370/model.glb',
    ply: '/static-models/converted/4a1b00fb-8110-4749-b337-2f189bdb898e/input.ply',
    sog: '/static-models/converted/8f3b2a5c-8f1a-4877-a011-b4794e35eb96/output.sog',
  },
  viewerPaths: {
    ply: '/app/supersplat-viewer26/index.html',
    sog: '/app/supersplat-sog/index.html',
  },
  camera: {
    fov: 45,
    near: 0.1,
    far: 1000,
  },
};
