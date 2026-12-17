/**
 * UnifiedTable - 统一表格组件（后台列表页唯一真源）
 *
 * 特性：
 * - 完全兼容 antd Table Props，零影响透传
 * - 右上角「设置列」按钮：显示/隐藏列 + 拖拽重排 + 列宽记忆
 * - 统一分页配置
 * - 列状态持久化到 localStorage + 后端（双源）
 * - toolbar（筛选区，左）/ actions（主操作区，右）/ 设置列（最右）
 * - 行选择 + 批量操作条 batchBar（选中行浮出）
 * - 内置统一空态（可 emptyText 覆盖）
 * - 统一列排序：点击表头升/降/取消，状态持久化到 localStorage，刷新后恢复
 * - 统一列宽拖拽：表头右侧悬浮拖拽条，实时调整宽度并持久化（默认开启）
 *
 * ============ 复用铁律（所有后台列表页必须遵守）============
 * 1. 【布局约定】筛选/搜索控件 → 传 toolbar（左）；主操作按钮（新增/注册/刷新等）→ 传 actions（右）；
 *    ⚙设置列永远由组件固定在 actions 右侧，页面禁止再自行添加列设置按钮。
 * 2. 【scroll.x 红线】横向滚动必须传【数值型】scroll.x（如 1190），【禁止传 'max-content'】，
 *    否则固定列（fixed:'right'）会失效、操作列被挤出可视区。组件在开发期会 console.warn。
 * 3. 【固定列】操作列务必声明 fixed:'right' 并显式 width，确保横向滚动后始终可见。
 * 4. 【列宽记忆/拖拽】列定义声明的 width 会随列设置一并持久化，刷新后恢复；resizableColumns 默认开启，
 *    表头右侧会出现蓝色拖拽条，仅在拖拽条 8px 区域内拖动才生效，不影响表头排序点击。
 * 5. 【排序统一】sortable 默认开启，组件自动为带 dataIndex 的列注入 sorter，点击表头升/降/取消；
 *    排序状态持久化到 localStorage，页面通过 onSortChange 回调刷新数据源（字段映射由页面处理）。
 * 6. 已用本组件的样板页：/admin/templates（引擎版本）、/admin/templates/official（官网模板）、
 *    /admin/models、/admin/templates/nav-menus —— 新页面一律照此复用，禁止再写原生 <table>/裸 <Table>。
 *
 * 使用方式：
 *   <UnifiedTable
 *     storageKey="admin_model_list"
 *     columns={columns}
 *     dataSource={data}
 *     rowKey="id"
 *     toolbar={<Input.Search ... />}
 *     actions={<Button type="primary">新增</Button>}
 *     rowSelection={{ ... }}
 *     batchRender={(keys, rows) => <Button onClick={...}>批量删除</Button>}
 *     onSortChange={(field, order) => setQuery(q => ({ ...q, sortField: field, sortOrder: order }))}
 *     ...
 *   />
 *
 * 不影响任何现有的 dataSource、loading、pagination、onChange 等数据流
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Table, Popover, Checkbox, Button, Space, Empty, InputNumber } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import type { TableProps, TableColumnsType, TableColumnType, TableColumnGroupType } from 'antd';
import { axiosInstance } from '@/admin/core/providers';

// ==================== 常量 ====================

const LS_PREFIX = 'unified_table_cols_';
const SORT_LS_PREFIX = 'unified_table_sort_';

const DEFAULT_PAGINATION = {
  pageSize: 10,
  showSizeChanger: true,
  showQuickJumper: true,
  showTotal: (total: number) => `共 ${total} 条`,
};

// 列宽拖拽手柄 CSS（注入一次，避免每个页面重复写）
const RESIZE_HANDLE_CSS = `
  .unified-table-resizable-header {
    position: relative !important;
    overflow: visible !important;
  }
  .unified-table-resizable-header::after {
    content: '';
    position: absolute;
    right: 0;
    top: 0;
    height: 100%;
    width: 3px;
    background: rgba(0, 0, 0, 0.04);
    cursor: col-resize;
    transition: background 0.2s, width 0.2s;
    z-index: 2;
  }
  .unified-table-resizable-header:hover::after {
    background: rgba(22, 119, 255, 0.55);
    width: 5px;
  }
  /* 最后一列（通常是 fixed right 操作列）隐藏拖拽手柄，避免影响美观 */
  .unified-table-resizable-header:last-child::after,
  th.ant-table-cell-fix-right.unified-table-resizable-header::after {
    display: none;
  }
  /* 固定列（fixed: right/left）表头也保持手柄可见，避免操作列无法拖拽 */
  .ant-table-cell-fix-right.unified-table-resizable-header::after,
  .ant-table-cell-fix-left.unified-table-resizable-header::after {
    right: 0;
    z-index: 3;
  }
`;

// ==================== 类型 ====================

/** 扩展列类型：支持默认隐藏 */
export type UnifiedTableColumn<T> = (TableColumnType<T> | TableColumnGroupType<T>) & {
  defaultHidden?: boolean;
};

export interface UnifiedTableProps<T> extends Omit<TableProps<T>, 'columns'> {
  /** 唯一标识，用于 localStorage 持久化列设置 */
  storageKey: string;
  /** 列定义，额外支持 defaultHidden 默认隐藏 */
  columns?: UnifiedTableColumn<T>[];
  /** 顶部工具条（表格上方）：传入后「设置列」按钮上移至该工具条右侧，
   *  与页面筛选/操作按钮同排，避免占据表格标题区。不改变任何数据流。 */
  toolbar?: React.ReactNode;
  /** 工具条右侧主操作区（⚙设置列左侧），语义化主操作按钮，与筛选分离 */
  actions?: React.ReactNode;
  /** 行选择配置（antd rowSelection 透传）。传入即启用行选择功能 */
  rowSelection?: TableProps<T>['rowSelection'];
  /** 选中行浮出批量操作条渲染函数：接收已选中 rowKey 数组，返回批量操作 UI。
   *  配合 rowSelection 使用，选中行数 > 0 时自动在表格底部浮出。 */
  batchRender?: (selectedKeys: React.Key[], selectedRows: T[]) => React.ReactNode;
  /** 自定义空态文案；不传时组件内置统一空态（插图 + 文案） */
  emptyText?: React.ReactNode;
  /** 允许运行时拖拽列宽（拖拽后列宽随列设置一并持久化）。默认 true。开启需配合各列声明 width */
  resizableColumns?: boolean;
  /** 是否统一启用列排序（点击表头升/降序，状态持久化到 localStorage）。默认 true。
   *  启用后组件会自动为带 dataIndex 且未显式关闭 sorter 的列注入 sorter，并通过 onSortChange 回调通知外部。 */
  sortable?: boolean;
  /** 排序变化回调：field 为列 key，order 为 asc/desc/null（取消排序）。
   *  页面据此刷新数据源；字段映射（如 fileSize → file_size）由页面自行处理。 */
  onSortChange?: (field: string, order: 'asc' | 'desc' | null) => void;
}

interface ColumnSetting {
  key: string;
  title: string;
  visible: boolean;
  width?: number;
}

interface SortState {
  field: string | null;
  order: 'asc' | 'desc' | null;
}

// ==================== 工具函数 ====================

/** 获取列标题的显示文本 */
function getColumnDisplayTitle(col: any): string {
  if (typeof col.title === 'string') return col.title || String(col.key) || '列';
  // ReactNode 类型无法直接转字符串，使用 key 作为回退
  return String(col.key) || '列';
}

/** 列设置精简结构（持久化用，含列宽） */
type ColumnSettingLite = { key: string; visible: boolean; width?: number };

/** 从 localStorage 读取列设置（含持久化的列宽） */
function loadColumnSettings(storageKey: string): ColumnSettingLite[] | null {
  try {
    const raw = localStorage.getItem(LS_PREFIX + storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((s: any) => ({
      key: String(s.key),
      visible: !!s.visible,
      ...(typeof s.width === 'number' ? { width: s.width } : {}),
    }));
  } catch {
    return null;
  }
}

/** 保存列设置到 localStorage */
function saveToLocalStorage(storageKey: string, settings: ColumnSettingLite[]) {
  try {
    localStorage.setItem(LS_PREFIX + storageKey, JSON.stringify(settings));
  } catch {
    // localStorage 不可用时忽略
  }
}

/** 从 localStorage 读取排序状态 */
function loadSortState(storageKey: string): SortState | null {
  try {
    const raw = localStorage.getItem(SORT_LS_PREFIX + storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        field: typeof parsed.field === 'string' ? parsed.field : null,
        order: parsed.order === 'asc' || parsed.order === 'desc' ? parsed.order : null,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

/** 保存排序状态到 localStorage */
function saveSortState(storageKey: string, state: SortState) {
  try {
    localStorage.setItem(SORT_LS_PREFIX + storageKey, JSON.stringify(state));
  } catch {
    // localStorage 不可用时忽略
  }
}

/** 从数据库加载列设置（含列宽） */
async function loadColumnSettingsFromAPI(storageKey: string): Promise<ColumnSettingLite[] | null> {
  try {
    const res = await axiosInstance.get(`/users/me/column-settings/${storageKey}`);
    const value = res.data?.value;
    if (value && Array.isArray(value) && value.length > 0) {
      return value.map((s: any) => ({
        key: String(s.key),
        visible: !!s.visible,
        ...(typeof s.width === 'number' ? { width: s.width } : {}),
      }));
    }
    return null;
  } catch {
    return null;
  }
}

/** 保存列设置到数据库（fire-and-forget，含列宽） */
async function saveColumnSettingsToAPI(storageKey: string, settings: ColumnSettingLite[]) {
  try {
    await axiosInstance.put(`/users/me/column-settings/${storageKey}`, { value: settings });
  } catch {
    // API 不可用时静默降级
  }
}

/** 合并列设置：以 saved 顺序为准，追加新列；saved 含持久化列宽则优先 */
function mergeColumnSettings(
  defaultSettings: ColumnSetting[],
  saved: ColumnSettingLite[],
): ColumnSetting[] {
  const savedKeySet = new Set(saved.map(s => s.key));
  const merged: ColumnSetting[] = [];
  // 第一步：按 saved 顺序添加仍在 columns 中的列
  for (const savedItem of saved) {
    const def = defaultSettings.find(d => d.key === savedItem.key);
    if (def) {
      merged.push({
        ...def,
        visible: savedItem.visible,
        ...(savedItem.width != null ? { width: savedItem.width } : {}),
      });
    }
  }
  // 第二步：追加新增的列（saved 中没有的）到末尾
  for (const def of defaultSettings) {
    if (!savedKeySet.has(def.key)) {
      merged.push(def);
    }
  }
  return merged;
}

// ==================== 组件 ====================

function UnifiedTable<T extends object>(props: UnifiedTableProps<T>) {
  const {
    storageKey, columns, pagination, title: userTitle, toolbar, actions,
    rowSelection, batchRender, emptyText, rowKey,
    resizableColumns = true,
    sortable = true,
    onSortChange,
    onChange,
    bordered = true,
    ...rest
  } = props;

  // 行键默认值：页面未显式传 rowKey 时回退到 'id'（后台列表主键普遍为 id），
  // 避免 antd Table 因找不到默认 'key' 字段而刷「Each child in a list should have a unique "key" prop」警告。
  const resolvedRowKey: TableProps<T>['rowKey'] = rowKey ?? 'id';

  // ===== scroll.x 数值红线（开发期警告，防固定列失效）=====
  useEffect(() => {
    const sx = (rest.scroll as any)?.x;
    if (sx !== undefined && typeof sx !== 'number') {
      console.warn(
        `[UnifiedTable] storageKey="${storageKey}" 的 scroll.x 必须是【数值型】(如 1190)，` +
        `当前为 ${JSON.stringify(sx)}（'max-content' 会导致 fixed 固定列失效）。请改为数值。`,
      );
    }
  }, [rest.scroll, storageKey]);

  // ===== 行选择状态（选中 key + rows，用于批量条）=====
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [selectedRowsCache, setSelectedRowsCache] = useState<T[]>([]);
  const mergedRowSelection = rowSelection
    ? {
        ...rowSelection,
        selectedRowKeys: rowSelection.selectedRowKeys ?? selectedRowKeys,
        onChange: (keys: React.Key[], rows: T[], info: any) => {
          setSelectedRowKeys(keys);
          setSelectedRowsCache(rows);
          rowSelection.onChange?.(keys, rows, info);
        },
      }
    : undefined;

  // ===== 统一空态 =====
  const unifiedEmpty = useMemo(() => (
    emptyText ?? (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="暂无数据"
        style={{ padding: '32px 0' }}
      />
    )
  ), [emptyText]);

  // ===== 批量操作条 =====
  const batchBar = useMemo(() => {
    if (!batchRender || !mergedRowSelection) return null;
    // 选中行数 > 0 才浮出
    if (selectedRowKeys.length === 0) return null;
    return (
      <div style={{
        marginTop: 12, padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 12,
        background: '#e6f4ff', border: '1px solid #91caff', borderRadius: 8,
      }}>
        <span style={{ fontSize: 13, color: '#1677ff' }}>已选 {selectedRowKeys.length} 项</span>
        <div style={{ flex: 1 }}>{batchRender(selectedRowKeys, selectedRowsCache)}</div>
        <Button size="small" type="text" onClick={() => setSelectedRowKeys([])}>
          取消选择
        </Button>
      </div>
    );
  }, [batchRender, mergedRowSelection, selectedRowKeys, selectedRowsCache]);

  // 列设置状态
  const [columnSettings, setColumnSettings] = useState<ColumnSetting[]>([]);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const dragItemRef = React.useRef<number | null>(null);

  // 排序状态（持久化到 localStorage，刷新后恢复）
  const [sortState, setSortState] = useState<SortState>(() => loadSortState(storageKey) || { field: null, order: null });

  // storageKey 变化时恢复排序状态
  useEffect(() => {
    setSortState(loadSortState(storageKey) || { field: null, order: null });
  }, [storageKey]);

  // 稳定初始化：仅当 columns 结构真正变化时才重新初始化
  const initRef = useRef<string>('init');
  useEffect(() => {
    if (!columns || !Array.isArray(columns)) return;

    // 计算列的稳定标识（基于 key），避免引用变化导致重复初始化
    const colsKey = (columns as any[]).map((c: any) => String(c.key ?? '')).join('|');
    if (initRef.current === colsKey) return; // columns 结构未变，跳过
    initRef.current = colsKey;

    const defaultSettings: ColumnSetting[] = (columns as any[])
      .filter((col: any) => col.key != null)
      .map((col: any) => ({
        key: String(col.key),
        title: getColumnDisplayTitle(col),
        visible: col.defaultHidden === true ? false : true,
        width: typeof col.width === 'number' ? col.width : undefined,
      }));

    // === 双源加载：localStorage（即时） + 数据库（权威） ===
    const applySettings = (source: { key: string; visible: boolean }[] | null) => {
      if (source && source.length > 0) {
        setColumnSettings(mergeColumnSettings(defaultSettings, source));
      } else {
        setColumnSettings(defaultSettings);
      }
    };

    // Step 1: 从 localStorage 同步加载（即时显示，避免白屏等待）
    applySettings(loadColumnSettings(storageKey));

    // Step 2: 从数据库异步加载（后台覆盖，保证跨设备一致性）
    loadColumnSettingsFromAPI(storageKey).then(apiData => {
      if (apiData && apiData.length > 0) {
        setColumnSettings(mergeColumnSettings(defaultSettings, apiData));
        // 同步到 localStorage 作为缓存
        saveToLocalStorage(storageKey, apiData);
      }
    });
  }, [columns, storageKey]);

  // 持久化列设置（localStorage + 数据库双重写入）
  const saveSettings = useCallback((settings: ColumnSetting[]) => {
    // 持久化需包含列宽，否则刷新后列宽回退（列宽拖拽保存的核心）
    const data: ColumnSettingLite[] = settings.map(s => ({
      key: s.key,
      visible: s.visible,
      ...(typeof s.width === 'number' ? { width: s.width } : {}),
    }));
    // localStorage 同步写入（本地缓存，即时响应）
    saveToLocalStorage(storageKey, data);
    // 数据库异步持久化（fire-and-forget，跨设备同步）
    saveColumnSettingsToAPI(storageKey, data);
  }, [storageKey]);

  // 切换列显隐
  const toggleColumn = useCallback((key: string) => {
    setColumnSettings(prev => {
      const next = prev.map(c => c.key === key ? { ...c, visible: !c.visible } : c);
      saveSettings(next);
      return next;
    });
  }, [saveSettings]);

  // 拖拽重排
  const handleDragStart = useCallback((index: number) => {
    dragItemRef.current = index;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    const dragIdx = dragItemRef.current;
    if (dragIdx === null || dragIdx === index) return;

    setColumnSettings(prev => {
      const next = [...prev];
      const [removed] = next.splice(dragIdx, 1);
      next.splice(index, 0, removed);
      saveSettings(next);
      return next;
    });
    dragItemRef.current = index;
  }, [saveSettings]);

  const handleDragEnd = useCallback(() => {
    dragItemRef.current = null;
  }, []);

  // 处理 columns：过滤 + 排序
  const processedColumns: TableColumnsType<T> | undefined = useMemo(() => {
    if (!columns) return undefined;

    // 过滤并排序
    const result: any[] = [];
    const existingKeys = new Set<string>();
    const hiddenKeys = new Set<string>();

    // 列宽拖拽：原生 col-resize 实现（零依赖），仅 resizableColumns 开启时注入
    const attachResize = (colKey: string, colDef: any) => {
      if (!resizableColumns) return colDef;
      const baseOnHeaderCell = typeof colDef.onHeaderCell === 'function' ? colDef.onHeaderCell() : {};
      return {
        ...colDef,
        onHeaderCell: () => ({
          ...baseOnHeaderCell,
          className: [baseOnHeaderCell.className, 'unified-table-resizable-header'].filter(Boolean).join(' '),
          onMouseDown: (e: React.MouseEvent) => {
            const target = e.currentTarget as HTMLElement;
            const rect = target.getBoundingClientRect();
            // 仅在最右侧 8px 拖拽手柄区域触发，避免和表头排序点击冲突
            if (e.clientX < rect.right - 8) {
              baseOnHeaderCell.onMouseDown?.(e);
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startW = (columnSettings.find(s => s.key === colKey)?.width)
              ?? (typeof colDef.width === 'number' ? colDef.width : 120);
            // move 只更新内存宽度（不持久化，避免疯狂写）；up 时落盘一次
            const onMove = (ev: MouseEvent) => {
              const next = Math.max(60, startW + (ev.clientX - startX));
              setColumnSettings(prev => prev.map(s => s.key === colKey ? { ...s, width: next } : s));
            };
            const onUp = () => {
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
              document.body.style.cursor = '';
              // 拖拽结束再持久化（含列宽）
              setColumnSettings(prev => {
                saveSettings(prev);
                return prev;
              });
            };
            document.body.style.cursor = 'col-resize';
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          },
        }),
      };
    };

    // 统一排序：为带 dataIndex 且未显式关闭 sorter 的列注入 sorter，并回写持久化排序状态
    const applySortState = (colDef: any, colKey: string) => {
      if (!sortable) return colDef;
      if (colDef.dataIndex == null || colDef.sorter === false) return colDef;
      const next = { ...colDef };
      if (next.sorter == null) next.sorter = true;
      if (sortState.field === colKey && !('sortOrder' in next)) {
        next.sortOrder = sortState.order === 'asc' ? 'ascend' : 'descend';
      }
      return next;
    };

    // 第一步：按 settings 顺序，添加可见列；记录隐藏列
    for (const setting of columnSettings) {
      if (!setting.visible) {
        hiddenKeys.add(setting.key);
        continue;
      }
      const col = (columns as any[]).find((c: any) => String(c.key) === setting.key);
      if (col) {
        // 去除内部属性 defaultHidden，避免传给 antd Table 触发 TS 校验
        const colWithoutDefault = { ...col };
        delete colWithoutDefault.defaultHidden;
        // 列宽记忆：持久化的 width 优先于声明 width
        if (setting.width != null) colWithoutDefault.width = setting.width;
        result.push(attachResize(setting.key, applySortState(colWithoutDefault, setting.key)));
        existingKeys.add(setting.key);
      }
    }

    // 第二步：添加在原始 columns 中有但在 settings 中没有的新列（追加到末尾）
    // 排除已被用户隐藏的列
    for (const col of columns as any[]) {
      if (col.key != null && !existingKeys.has(String(col.key)) && !hiddenKeys.has(String(col.key))) {
        const colWithoutDefault = { ...col };
        delete colWithoutDefault.defaultHidden;
        result.push(attachResize(String(col.key), applySortState(colWithoutDefault, String(col.key))));
        existingKeys.add(String(col.key));
      }
    }

    return result as TableColumnsType<T>;
  }, [columns, columnSettings, resizableColumns, saveSettings, sortable, sortState]);

  // 列设置面板内容
  const settingsContent = useMemo(() => (
    <div style={{ width: 280, maxHeight: 360, overflowY: 'auto' }}>
      <div style={{ marginBottom: 8, fontSize: 12, color: '#999' }}>
        勾选显示/隐藏，拖拽调整顺序，右侧输入精确列宽
      </div>
      {columnSettings.map((col, index) => (
        <div
          key={col.key}
          draggable
          onDragStart={() => handleDragStart(index)}
          onDragOver={(e) => handleDragOver(e, index)}
          onDragEnd={handleDragEnd}
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '4px 0',
            cursor: 'grab',
            borderBottom: index < columnSettings.length - 1 ? '1px solid #f0f0f0' : 'none',
            userSelect: 'none',
            gap: 8,
          }}
        >
          <span style={{ color: '#bbb', fontSize: 14, cursor: 'grab', flexShrink: 0 }}>
            ⠿
          </span>
          <Checkbox
            checked={col.visible}
            onChange={() => toggleColumn(col.key)}
            style={{ flexShrink: 0 }}
          />
          <span
            style={{
              fontSize: 13,
              color: col.visible ? '#333' : '#bbb',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              flex: 1,
              minWidth: 0,
            }}
          >
            {col.title}
          </span>
          <InputNumber
            size="small"
            min={40}
            max={800}
            value={col.width}
            disabled={!col.visible}
            onChange={(v) => {
              const nextWidth = typeof v === 'number' ? v : undefined;
              setColumnSettings(prev => {
                const next = prev.map(s => s.key === col.key ? { ...s, width: nextWidth } : s);
                saveSettings(next);
                return next;
              });
            }}
            style={{ width: 60, flexShrink: 0 }}
            controls={false}
          />
        </div>
      ))}
    </div>
  ), [columnSettings, handleDragStart, handleDragOver, handleDragEnd, toggleColumn, saveSettings]);

  // 设置按钮（独立于 title render，避免闭包问题）
  const settingsButton = useMemo(() => (
    <Popover
      content={settingsContent}
      title="列设置"
      trigger="click"
      open={popoverOpen}
      onOpenChange={setPopoverOpen}
      placement="bottomRight"
    >
      <Button type="text" size="small" icon={<SettingOutlined />}>
        设置列
      </Button>
    </Popover>
  ), [settingsContent, popoverOpen]);

  // title 渲染函数：包装用户自定义 title + 设置按钮
  const titleRender = useCallback((data: readonly T[]) => {
    const userNode = userTitle ? userTitle(data) : null;
    // toolbar 模式：设置列按钮上移到顶部工具条，标题区只保留用户自定义标题
    if (toolbar) {
      return userNode || undefined;
    }
    if (userNode) {
      return (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <div style={{ flex: 1 }}>{userNode}</div>
          {settingsButton}
        </div>
      );
    }
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
        {settingsButton}
      </div>
    );
  }, [userTitle, settingsButton, toolbar]);

  // 统一排序 onChange：持久化排序状态并回调外部
  const handleTableChange: TableProps<T>['onChange'] = (paginationConfig, filters, sorter, extra) => {
    let nextField: string | null = null;
    let nextOrder: 'asc' | 'desc' | null = null;
    if (sorter && !Array.isArray(sorter) && sorter.field) {
      nextField = String(sorter.field);
      nextOrder = sorter.order === 'ascend' ? 'asc' : sorter.order === 'descend' ? 'desc' : null;
    }
    if (nextField !== sortState.field || nextOrder !== sortState.order) {
      const nextState = { field: nextField, order: nextOrder };
      setSortState(nextState);
      saveSortState(storageKey, nextState);
      onSortChange?.(nextField || '', nextOrder);
    }
    onChange?.(paginationConfig, filters, sorter, extra);
  };

  // 分页：用户传入的优先，否则用统一默认值
  const mergedPagination = pagination !== undefined
    ? pagination === false
      ? false
      : { ...DEFAULT_PAGINATION, ...(typeof pagination === 'object' ? pagination : {}) }
    : DEFAULT_PAGINATION;

  return (
    <>
      {toolbar && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 0 }}>{toolbar}</div>
          <Space size={8} style={{ flexShrink: 0 }}>
            {actions}
            {settingsButton}
          </Space>
        </div>
      )}
      <Table<T>
        columns={processedColumns}
        pagination={mergedPagination}
        title={titleRender}
        rowSelection={mergedRowSelection}
        locale={{ emptyText: unifiedEmpty }}
        onChange={handleTableChange}
        bordered={bordered}
        rowKey={resolvedRowKey}
        {...rest}
      />
      {batchBar}
      {resizableColumns && <style>{RESIZE_HANDLE_CSS}</style>}
    </>
  );
}

export default UnifiedTable;
