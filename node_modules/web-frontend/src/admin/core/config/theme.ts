/**
 * Web3D Admin - Ant Design 主题配置
 * 
 * 基于 Ant Design 5 Token 系统的主题定制
 * （2026-08 升级：对齐 FastAPIAdmin 菜单管理参考图的"干净精致"观感）
 */

import { type ThemeConfig, theme } from 'antd';

// 品牌色
const PRIMARY_COLOR = '#667eea';
const SUCCESS_COLOR = '#52c41a';
const WARNING_COLOR = '#faad14';
const ERROR_COLOR = '#ff4d4f';

/**
 * 亮色主题
 */
export const lightTheme: ThemeConfig = {
  token: {
    // 基础色板
    colorPrimary: PRIMARY_COLOR,
    colorSuccess: SUCCESS_COLOR,
    colorWarning: WARNING_COLOR,
    colorError: ERROR_COLOR,
    colorInfo: PRIMARY_COLOR,

    // 圆角
    borderRadius: 6,
    borderRadiusLG: 8,
    borderRadiusSM: 4,

    // 字体
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSize: 14,
    fontSizeLG: 16,
    fontSizeSM: 12,

    // 行高
    lineHeight: 1.5715,
    lineHeightLG: 1.5,
    lineHeightSM: 1.6667,

    // 间距（加大留白，对齐参考图呼吸感）
    padding: 16,
    paddingXS: 8,
    paddingSM: 12,
    paddingLG: 24,
    margin: 16,
    marginXS: 8,
    marginSM: 12,
    marginLG: 24,

    // 阴影（更柔和）
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.06)',
    boxShadowSecondary: '0 4px 16px rgba(0, 0, 0, 0.08)',
    boxShadowTertiary: '0 1px 4px rgba(0, 0, 0, 0.04)',

    // 动画
    motionDurationSlow: '0.3s',
    motionDurationMid: '0.2s',
    motionDurationFast: '0.1s',

    // 控件尺寸（略大更精致）
    controlHeight: 34,
    controlHeightLG: 40,
    controlHeightSM: 28,
  },
  components: {
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      triggerBg: '#ffffff',
      headerHeight: 56,
      headerPadding: '0 20px',
      bodyBg: '#f5f5f7',
    },
    Menu: {
      itemBg: 'transparent',
      itemHoverBg: 'rgba(102, 126, 234, 0.08)',
      itemSelectedBg: 'rgba(102, 126, 234, 0.12)',
      itemColor: 'rgba(0, 0, 0, 0.65)',
      itemSelectedColor: PRIMARY_COLOR,
      itemHoverColor: PRIMARY_COLOR,
      itemBorderRadius: 6,
      itemMarginInline: 8,
      iconSize: 16,
      itemHeight: 40,
      subMenuItemBg: 'transparent',
    },
    Table: {
      // 参考图：极细边框、清爽单元格、浅灰表头
      headerBg: '#fafafa',
      headerColor: 'rgba(0, 0, 0, 0.65)',
      headerSplitColor: 'transparent',
      rowHoverBg: '#f7f8ff',
      borderColor: '#f0f0f0',
      cellPaddingBlock: 12,
      cellPaddingBlockSM: 8,
      cellPaddingInline: 16,
      fontSize: 13,
    },
    Card: {
      boxShadowTertiary: '0 2px 8px rgba(0, 0, 0, 0.04)',
    },
    Button: {
      primaryShadow: `0 2px 0 rgba(102, 126, 234, 0.2)`,
    },
    Tabs: {
      // 参考图：下划线式，选中态清晰
      cardBg: '#fff',
      horizontalItemPadding: '10px 0',
      horizontalItemGutter: 24,
      inkBarColor: PRIMARY_COLOR,
    },
    Tag: {
      // 统一圆角与字体
      borderRadiusSM: 10,
      defaultBg: '#f0f0f5',
      defaultColor: 'rgba(0,0,0,0.65)',
    },
    Form: {
      // 两列弹窗表单的标签/控件间距
      itemMarginBottom: 18,
      verticalLabelPadding: '0 0 6px',
    },
    Modal: {
      contentBg: '#fff',
      headerBg: '#fff',
      borderRadiusLG: 12,
    },
    Drawer: {},
    Tree: {
      nodeSelectedBg: 'rgba(102, 126, 234, 0.12)',
      nodeHoverBg: 'rgba(102, 126, 234, 0.08)',
      titleHeight: 34,
    },
    Descriptions: {
      labelBg: '#fafafa',
    },
  },
};

/**
 * 暗色主题
 */
export const darkTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: PRIMARY_COLOR,
    colorBgBase: '#141414',
    colorTextBase: 'rgba(255, 255, 255, 0.85)',
  },
  components: {
    Layout: {
      headerBg: '#1f1f1f',
      siderBg: '#1f1f1f',
      triggerBg: '#1f1f1f',
      headerHeight: 56,
      bodyBg: '#141414',
    },
    Menu: {
      itemBg: 'transparent',
      itemHoverBg: 'rgba(102, 126, 234, 0.15)',
      itemSelectedBg: 'rgba(102, 126, 234, 0.2)',
      itemColor: 'rgba(255, 255, 255, 0.65)',
      itemSelectedColor: PRIMARY_COLOR,
      itemHoverColor: PRIMARY_COLOR,
      itemBorderRadius: 6,
      itemMarginInline: 8,
      itemHeight: 40,
    },
    Table: {
      headerBg: '#1f1f1f',
      headerColor: 'rgba(255, 255, 255, 0.65)',
      headerSplitColor: 'transparent',
      rowHoverBg: '#262626',
      borderColor: '#303030',
      cellPaddingBlock: 12,
      cellPaddingInline: 16,
      fontSize: 13,
    },
    Tag: {
      borderRadiusSM: 10,
    },
    Tabs: {
      titleFontSize: 14,
      inkBarColor: PRIMARY_COLOR,
    },
  },
};

/**
 * 获取当前主题
 */
export const getCurrentTheme = (): ThemeConfig => {
  const isDark = localStorage.getItem('theme') === 'dark';
  return isDark ? darkTheme : lightTheme;
};

/**
 * 切换主题
 */
export const toggleTheme = () => {
  const currentTheme = localStorage.getItem('theme');
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', newTheme);
  window.location.reload();
};

export default lightTheme;
