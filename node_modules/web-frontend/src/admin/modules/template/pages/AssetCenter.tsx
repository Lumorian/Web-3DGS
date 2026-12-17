/**
 * 阶段 5：统一资产中心（多页签）
 * --------------------------------------------------------------------------
 * 对应方案《OK渲染引擎插件化与后台版本控制-可行性技术方案》§3.11 资产中心。
 *
 * 页签：
 *  - 引擎版本（阶段 5-①）：EngineVersionManagement —— 引擎版本 CRUD + 状态机 + 一键全局稳定
 *    内含「路由绑定」子列表，直接展示每个引擎版本被哪些菜单绑定
 *  - 模板（复用阶段 4）：  TemplateListManagement —— 官网模板库（Gallery/Showcase/Legacy 切换）
 *  - 组件（阶段 5-③）：    ComponentRegistryManagement —— 注册组件清单 + 使用位置子列表
 *
 * 挂载到 /admin/templates（阶段 4 的模板管理入口升级为资产中心）。
 */
import { useState } from 'react';
import { Tabs } from 'antd';
import EngineVersionManagement from './EngineVersionManagement';
import TemplateListManagement from './TemplateListManagement';
import ComponentRegistryManagement from './ComponentRegistryManagement';
import OfficialReposManagement from './OfficialReposManagement';

type TabKey = 'engines' | 'templates' | 'components' | 'official';

export default function AssetCenter() {
  const [tab, setTab] = useState<TabKey>('engines');

  const items = [
    {
      key: 'engines',
      label: '引擎版本',
      children: <EngineVersionManagement />,
    },
    {
      key: 'templates',
      label: '模板',
      children: <TemplateListManagement />,
    },
    {
      key: 'components',
      label: '组件',
      children: <ComponentRegistryManagement />,
    },
    {
      key: 'official',
      label: '官方套件',
      children: <OfficialReposManagement />,
    },
  ];

  return (
    <div style={{ padding: 16 }}>
      {/* ★ 去除「统一资产中心」标题与说明（2026-08-06），直接展示页签，节省空间 */}
      <Tabs activeKey={tab} onChange={(k) => setTab(k as TabKey)} items={items} />
    </div>
  );
}
