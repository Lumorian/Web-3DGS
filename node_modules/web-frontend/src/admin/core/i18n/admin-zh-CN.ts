// Admin 后台中文语言包
// 与 src/i18n/zh-CN.ts 结构隔离，便于独立维护后台文案
import type { AdminTranslations } from './admin-translations.types';

export const adminZhCN: AdminTranslations = {
  admin: {
    app: {
      name: 'Web3D8',
      tagline: '智能 3D 建模平台',
    },
    common: {
      collapse: '收起菜单',
      expand: '展开菜单',
      menuLoadFailed: '菜单加载失败',
      notification: '通知',
      profile: '个人中心',
      settings: '系统设置',
      logout: '退出登录',
      admin: '管理员',
      light: '浅色',
      dark: '深色',
      theme: '主题',
      language: '语言',
      search: '搜索',
      confirm: '确认',
      cancel: '取消',
      save: '保存',
      submit: '提交',
      close: '关闭',
      refresh: '刷新',
      loading: '加载中...',
      empty: '暂无数据',
      error: '出错了',
      retry: '重试',
    },
    nav: {
      dashboard: '仪表盘',
      models: '模型管理',
      engines: '引擎管理',
      aiGeneration: 'AI 生成实验',
      gaussian: '3D 高斯生成',
      modelTools: '模型工具',
      mobile: '手机端',
      system: '系统管理',
      templates: '模板管理',
      experimental: '实验功能',
      professional: '专业生成',
      media: '媒体工具',
      account: '账户',
    },
  },
};
