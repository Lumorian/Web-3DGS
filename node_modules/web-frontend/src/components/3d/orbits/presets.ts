/**
 * presets - 内置环绕预设配置
 *
 * 按场景类型预设环绕模式、参数和时长
 * 方便快速切换不同展示风格
 */

import type { OrbitPreset } from './types';

/**
 * 内置预设列表
 * 按应用场景分类，每类预设适用于不同的模型类型
 */
export const BUILTIN_PRESETS: OrbitPreset[] = [
  // ========== 通用展示 ==========
  {
    id: 'full-showcase',
    name: '全景展示',
    nameEn: 'Full Showcase',
    description: '水平 360° + 前后 180° 全方位无死角观赏',
    descriptionEn: 'Horizontal 360° + front/back 180° for a complete, dead-angle-free view',
    modeId: 'hemispherical',
    params: {
      heightFactor: 1.5,
      topDistFactor: 0.40,
      pulseAmplitude: 0.15,
      pulseCycles: 2,
      nonlinearStrength: 0.20,
    },
    duration: 12000,
    tags: ['通用', '作品', '推荐'],
    tagsEn: ['General', 'Artwork', 'Recommended'],
  },
  {
    id: 'quick-spin',
    name: '快速浏览',
    nameEn: 'Quick Browse',
    description: '快速水平旋转，快速掌握作品全貌',
    descriptionEn: 'Fast horizontal spin to quickly grasp the whole artwork',
    modeId: 'horizontal',
    params: {
      heightOffset: 0,
      pulseAmplitude: 0.05,
      tiltAngle: 0,
    },
    duration: 6000,
    tags: ['通用', '快速'],
    tagsEn: ['General', 'Quick'],
  },

  // ========== 产品展示 ==========
  {
    id: 'product-tour',
    name: '产品环视',
    nameEn: 'Product Tour',
    description: '平稳水平环绕，带轻微上下脉动，突出产品细节',
    descriptionEn: 'Smooth horizontal orbit with slight vertical pulse to highlight product details',
    modeId: 'horizontal',
    params: {
      heightOffset: 0,
      pulseAmplitude: 0.10,
      tiltAngle: 0.05,
    },
    duration: 15000,
    tags: ['产品', '电商'],
    tagsEn: ['Product', 'E-commerce'],
  },
  {
    id: 'product-spiral',
    name: '产品螺旋',
    nameEn: 'Product Spiral',
    description: '从下到上螺旋展示，突出产品立体感',
    descriptionEn: 'Ascending spiral to emphasize the product’s three-dimensional form',
    modeId: 'spiral',
    params: {
      direction: 'ascend',
      turns: 2,
      heightRange: 1.0,
    },
    duration: 16000,
    tags: ['产品', '立体'],
    tagsEn: ['Product', '3D'],
  },

  // ========== 艺术品/雕塑 ==========
  {
    id: 'art-vertical',
    name: '艺术垂直弧',
    nameEn: 'Art Vertical Arc',
    description: '沿垂直弧线正面→头顶→背面缓慢移动',
    descriptionEn: 'Slow vertical arc from front → top → back',
    modeId: 'vertical-arc',
    params: {
      arcRange: 1.0,
      keepHorizOffset: 0.5,
    },
    duration: 18000,
    tags: ['艺术', '雕塑', '细节'],
    tagsEn: ['Art', 'Sculpture', 'Detail'],
  },
  {
    id: 'art-figure8',
    name: '艺术8字',
    nameEn: 'Art Figure-8',
    description: '8 字形轨迹环绕，展示作品的全方位美感',
    descriptionEn: 'Figure-8 trajectory orbit showing the artwork from every angle',
    modeId: 'figure-8',
    params: {
      width: 1.0,
      heightAmplitude: 0.3,
    },
    duration: 16000,
    tags: ['艺术', '对称'],
    tagsEn: ['Art', 'Symmetric'],
  },

  // ========== 建筑展示 ==========
  {
    id: 'architecture-spiral',
    name: '建筑螺旋',
    nameEn: 'Architecture Spiral',
    description: '多圈螺旋上升，展示建筑全貌和高度',
    descriptionEn: 'Multi-loop ascending spiral showing the building’s full form and height',
    modeId: 'spiral',
    params: {
      direction: 'ascend',
      turns: 3,
      heightRange: 1.5,
    },
    duration: 24000,
    tags: ['建筑', '室外'],
    tagsEn: ['Architecture', 'Outdoor'],
  },
  {
    id: 'architecture-horizontal',
    name: '建筑平转',
    nameEn: 'Architecture Horizontal',
    description: '低速水平环绕，展示建筑外立面',
    descriptionEn: 'Low-speed horizontal orbit showing the building’s facade',
    modeId: 'horizontal',
    params: {
      heightOffset: 0.2,
      pulseAmplitude: 0.05,
      tiltAngle: 0.08,
    },
    duration: 20000,
    tags: ['建筑', '外立面'],
    tagsEn: ['Architecture', 'Facade'],
  },

  // ========== 轻量/手机端 ==========
  {
    id: 'mobile-horizontal',
    name: '手机水平',
    nameEn: 'Mobile Horizontal',
    description: '轻量水平环绕，适合移动端性能优化',
    descriptionEn: 'Lightweight horizontal orbit optimized for mobile performance',
    modeId: 'horizontal',
    params: {
      heightOffset: 0,
      pulseAmplitude: 0,
      tiltAngle: 0,
    },
    duration: 10000,
    tags: ['移动端', '轻量'],
    tagsEn: ['Mobile', 'Lightweight'],
  },
];

/**
 * 根据标签查询预设
 */
export function findPresets(tags?: string[]): OrbitPreset[] {
  if (!tags || tags.length === 0) return BUILTIN_PRESETS;

  return BUILTIN_PRESETS.filter(preset =>
    preset.tags.some(tag =>
      tags.some(userTag =>
        userTag.toLowerCase() === tag.toLowerCase()
      )
    )
  );
}

/**
 * 根据 ID 查询预设
 */
export function findPresetById(id: string): OrbitPreset | undefined {
  return BUILTIN_PRESETS.find(p => p.id === id);
}
