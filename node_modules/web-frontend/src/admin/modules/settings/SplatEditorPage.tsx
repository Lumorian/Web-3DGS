/**
 * SplatEditorPage - 官方 SuperSplat 编辑器（官网框架内 iframe 嵌入版）
 *
 * ★ 2026-08-05 最终形态（用户选型 B + 顶部抽屉）：
 *   - 官网框架（顶部 NavBar）保留
 *   - 主区域 = 全屏 iframe 嵌入官方 PlayCanvas SuperSplat 编辑器
 *   - ★ 模型库放顶部显眼按钮（左对齐，避开官方编辑器顶部中央的"中心模式"按钮）
 *     点击 → 顶部 Drawer 抽屉滑出（半透明 mask）→ 两列网格显示所有模型
 *     选中即切换 iframe 的 ?load= 参数
 *
 * 官方编辑器路径：/app/supersplat/index.html（由 Vite proxy /app → 后端静态）
 *
 * iframe src 用官方协议：?load=<meta.json>&filename=<name>.sog
 *   （meta.json 走 SOG webp 分片，~30MB，比 output.ply 455MB 快 15 倍）
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Drawer, Button, Tag, Tooltip, Spin, Empty, Input } from 'antd';
import { AppstoreOutlined, ReloadOutlined } from '@ant-design/icons';

/** 官方 supersplat 编辑器入口（Vite proxy /app → 后端静态，相对路径稳定） */
const EDITOR_URL = '/app/supersplat/index.html';

/**
 * 从模型记录解析 supersplat 可加载的 meta.json URL。
 *
 * ★ 修复(2026-08-05)：只信任 stream_url 里真实存在的 meta.json，
 *   不要把 model_url 的 .ply 盲目替换成 .meta.json（否则 sample-dragon2 这种
 *   "只有 output.ply 没有配套 meta.json" 的模型会被误判可加载 → 前端 404）。
 *
 * 规则：
 *   1. stream_url 以 meta.json/.sog 结尾 → 直接用（接口 has_streaming 已保证存在）
 *   2. model_url 在 supersplat/ 或 converted/ 目录下，且同目录大概率有 meta.json → 替换推断
 *   3. 其他（如裸 sample-dragon2.ply）→ 视为不可加载
 */
function resolveModelLoadUrl(model: { id: string; model_url?: string; stream_url?: string }): { loadUrl: string; filename: string } | null {
  const normalize = (u: string) => u.replace(/\\/g, '/');

  // 1. stream_url 直接是 meta.json（接口 has_streaming=true 保证真实存在）
  const streamUrl = model.stream_url ? normalize(model.stream_url) : '';
  if (streamUrl && (/\.meta\.json(\?|$)/i.test(streamUrl) || /\.sog(\?|$)/i.test(streamUrl))) {
    return { loadUrl: streamUrl, filename: `${model.id}.sog` };
  }

  // 2. 否则看 model_url：必须是 supersplat/ 或 converted/ 目录（这些目录的 ply 配套 meta.json 大概率存在）
  const modelUrl = model.model_url ? normalize(model.model_url) : '';
  if (modelUrl) {
    if (/\.meta\.json(\?|$)/i.test(modelUrl) || /\.sog(\?|$)/i.test(modelUrl) || /\.spz(\?|$)/i.test(modelUrl)) {
      return { loadUrl: modelUrl, filename: `${model.id}.sog` };
    }
    // 只允许 supersplat/ 或 converted/ 目录下的 ply/splat 做替换（避免裸 output.ply 误判）
    if (/\/supersplat\/[^/]+\/output\.(ply|splat)/i.test(modelUrl) ||
        /\/converted\/[^/]+\/output\.(ply|splat)/i.test(modelUrl) ||
        /\/supersplat\/[^/]+\/(ply|splat)/i.test(modelUrl) ||
        /\/converted\/[^/]+\/(ply|splat)/i.test(modelUrl)) {
      const metaUrl = modelUrl.replace(/\.(ply|splat)(\?.*)?$/i, '.meta.json$2');
      return { loadUrl: metaUrl, filename: `${model.id}.sog` };
    }
  }

  return null;
}

interface ModelItem {
  id: string;
  label: string;
  model_url?: string;
  stream_url?: string;
  thumbnail_url?: string;
  format?: string;
}

const SplatEditorPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  // ── 抽屉状态 ──
  const [drawerOpen, setDrawerOpen] = useState(false);
  // ── 模型库 ──
  const [models, setModels] = useState<ModelItem[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');

  // ── iframe 参数 ──
  const loadUrlParam = searchParams.get('load') || '';
  const filenameParam = searchParams.get('filename') || '';

  const activeLoadUrl = useMemo(() => {
    if (selectedId) {
      const m = models.find((x) => x.id === selectedId);
      const r = m ? resolveModelLoadUrl(m) : null;
      if (r) return r.loadUrl;
    }
    return loadUrlParam;
  }, [selectedId, models, loadUrlParam]);
  const activeFilename = useMemo(() => {
    if (selectedId) {
      const m = models.find((x) => x.id === selectedId);
      const r = m ? resolveModelLoadUrl(m) : null;
      if (r) return r.filename;
    }
    return filenameParam;
  }, [selectedId, models, filenameParam]);

  // ★ 规范化：修正历史/手动产生的错误路径 output.meta.json → meta.json
  //   （旧的 resolveModelLoadUrl 分支2 曾把 output.ply 替换成 output.meta.json）
  const normalizedLoadUrl = useMemo(() => {
    if (!activeLoadUrl) return '';
    let u = activeLoadUrl;
    // 1. 反斜杠 → 正斜杠
    u = u.replace(/\\/g, '/');
    // 2. output.meta.json → meta.json（剥离多余的 output. 前缀）
    if (/output\.meta\.json/i.test(u)) {
      u = u.replace(/output\.meta\.json/i, 'meta.json');
    }
    // 3. output.output. 双前缀也清掉（保守清理）
    u = u.replace(/(output\.)+meta\.json/i, 'meta.json');
    return u;
  }, [activeLoadUrl]);

  const editorSrc = useMemo(() => {
    if (!normalizedLoadUrl) return EDITOR_URL;
    return `${EDITOR_URL}?load=${encodeURIComponent(normalizedLoadUrl)}&filename=${encodeURIComponent(activeFilename || 'model.sog')}`;
  }, [normalizedLoadUrl, activeFilename]);

  // ── 初始化：拉模型列表 + 从 URL 恢复选中 ──
  // ★ page_size 上限被后端 Pydantic 限制为 100，传 200 会返回 422 触发静默错误导致列表空
  // ★ 用循环翻页一次性拉完所有 approved（page=1,2,...直到返回空页）
  useEffect(() => {
    setLoadingModels(true);
    const allModels: ModelItem[] = [];
    const PAGE_SIZE = 100;
    const fetchAllPages = async () => {
      let page = 1;
      let total = Infinity;
      while (allModels.length < total && page < 50) {
        const r = await fetch(`/api/v1/models/public?page=${page}&page_size=${PAGE_SIZE}`);
        if (!r.ok) {
          console.warn(`[SplatEditor] 加载第 ${page} 页失败 HTTP ${r.status}`);
          break;
        }
        const data = await r.json();
        total = data?.total ?? 0;
        const batch = Array.isArray(data?.data) ? data.data : [];
        if (batch.length === 0) break;
        for (const m of batch) {
          allModels.push({
            id: m.id,
            label: m.name || m.display_name || m.id,
            model_url: m.model_url,
            stream_url: m.stream_url,
            thumbnail_url: m.thumbnail_url,
            format: m.format,
          });
        }
        if (batch.length < PAGE_SIZE) break;
        page++;
      }
      setModels(allModels);
      // 从 URL ?id= 或 ?load= 推断初始选中
        const idFromUrl = searchParams.get('id');
        let initId: string | null = idFromUrl;
        if (!initId && loadUrlParam) {
          // 兼容 output.meta.json / meta.json 两种结尾（历史/手动 URL 可能带 output. 前缀）
          const m = loadUrlParam.match(/\/([^/?]+)\/(?:output\.)?meta\.json(\?|$)/i);
          if (m) initId = m[1];
        }
      // 反斜杠路径：在 supersplat SOG 模型数据库里 model_url 用的是反斜杠（历史脚本导入）
      // 兼容：initId 也尝试从反斜杠的 meta.json 路径里提取目录
      if (!initId && loadUrlParam) {
        const m = loadUrlParam.match(/[\\/]+([^\\/]+)[\\/]+meta\.json/);
        if (m) initId = m[1];
      }
      if (initId && allModels.some((x) => x.id === initId)) {
        setSelectedId(initId);
      } else if (allModels.length && !loadUrlParam) {
        const first = allModels.find((x) => resolveModelLoadUrl(x));
        if (first) setSelectedId(first.id);
      }
    };
    fetchAllPages()
      .catch((e) => console.warn('[SplatEditor] 加载模型列表失败:', e))
      .finally(() => setLoadingModels(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 切换模型 → 同步 URL ──
  const handleSelect = (id: string) => {
    setSelectedId(id);
    setDrawerOpen(false);
    const m = models.find((x) => x.id === id);
    const r = m ? resolveModelLoadUrl(m) : null;
    if (r) {
      const next = new URLSearchParams(searchParams);
      next.set('load', r.loadUrl);
      next.set('filename', r.filename);
      next.set('id', id);
      setSearchParams(next, { replace: true });
    }
  };

  // ── 强制刷新 ──
  const [iframeKey, setIframeKey] = useState(0);
  const handleReload = () => setIframeKey((k) => k + 1);

  // ── 过滤模型 ──
  // 只保留能被 supersplat 加载的模型（有 meta.json / .sog / .spz 可解析的）
  const loadableModels = useMemo(() => models.filter((m) => !!resolveModelLoadUrl(m)), [models]);

  const filteredModels = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const base = q ? loadableModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        (m.format || '').toLowerCase().includes(q)
    ) : loadableModels;
    return base;
  }, [loadableModels, searchText]);

  return (
    <div style={{ position: 'relative', height: 'calc(100vh - 56px)', background: '#000' }}>
      {/* 全屏 iframe 官方编辑器 */}
      <iframe
        key={iframeKey}
        src={editorSrc}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
        }}
        allow="xr-spatial-tracking; fullscreen; cross-origin-isolated"
        title="SuperSplat Editor"
        // ★ supersplat 的 ServiceWorker 注册到宿主域（localhost:5173），会拦截其
        //   后续 fetch（包括我们传的 meta.json / webp 分片），如果之前缓存了 404
        //   就会一直报 404。onLoad 后等 sw 注册完立刻 unregister，超时可重试一次。
        onLoad={(e) => {
          const iframeEl = e.currentTarget as HTMLIFrameElement;
          const tryUnregister = () => {
            try {
              const win = iframeEl.contentWindow;
              if (!win?.navigator?.serviceWorker) return;
              // iframe 内 SW 注册列表（iframe 内部 SW 都属于当前域）
              win.navigator.serviceWorker.getRegistrations().then((regs) => {
                regs.forEach((r) => r.unregister().catch(() => {}));
                if (regs.length) {
                  console.log('[SplatEditor] 已注销 supersplat SW 缓存，禁用缓存后走实际网络');
                }
              }).catch(() => {});
              // 父页面自己的 SW 也一并清（supersplat 的 SW 可能注册到主域）
              if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
                navigator.serviceWorker.getRegistrations().then((regs) => {
                  regs.forEach((r) => {
                    const s = r.active?.scriptURL || '';
                    // 只清除 supersplat 域的 SW（路径在 /app/supersplat/）
                    if (s.includes('/supersplat/')) {
                      r.unregister().catch(() => {});
                    }
                  });
                }).catch(() => {});
              }
            } catch (err) {
              /* iframe 跨域时无法访问 contentWindow.security */
            }
          };
          // 立即尝试 + 1.5s 后再尝试（覆盖 SW 注册完成时）
          tryUnregister();
          setTimeout(tryUnregister, 1500);
        }}
      />

      {/* ★ 顶部中央按钮组：紧贴官方 supersplat 顶栏「中心模式」按钮右侧
           —— 用 flex 容器+ transform 实现与官方 UI 无缝对齐，避开顶部间隙 */}
      <div
        style={{
          position: 'absolute',
          top: 8,                              // 与 supersplat 顶栏 y 位置对齐
          left: '50%',                          // 锚点：屏幕水平中线
          // translateX 偏移量：supersplat 中央按钮(中心模式)宽度约 90-100px，
          // 再 + 内边距 14px（紧贴中心模式右侧按钮框边缘）
          transform: 'translateX(112px)',
          zIndex: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Button
          type="primary"
          icon={<AppstoreOutlined />}
          onClick={() => setDrawerOpen(true)}
          style={{
            boxShadow: '0 4px 20px rgba(102,126,234,0.5)',
            fontWeight: 500,
            borderRadius: 8,
          }}
        >
          模型库
          {loadableModels.length > 0 && (
            <Tag color="blue" style={{ marginLeft: 6, marginRight: 0 }}>
              {loadableModels.length}
            </Tag>
          )}
        </Button>
        <Tooltip title="强制重新加载编辑器">
          <Button
            icon={<ReloadOutlined />}
            onClick={handleReload}
            style={{ boxShadow: '0 2px 12px rgba(0,0,0,0.4)', borderRadius: 8 }}
          />
        </Tooltip>
      </div>

      {/* ★ 顶部抽屉：滑出方向 top，半透明 mask（不挡视野） */}
      <Drawer
        title={
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AppstoreOutlined style={{ color: '#667eea', fontSize: 18 }} />
            <span style={{ fontSize: 16, fontWeight: 600 }}>模型库</span>
            <Tag color="blue">{loadableModels.length} 个可加载</Tag>
          </span>
        }
        placement="right"
        width={420}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        // ★ mask 半透明：抽屉打开时仍能模糊看到 iframe 编辑器
        maskStyle={{ backgroundColor: 'rgba(0,0,0,0.3)', backdropFilter: 'blur(2px)' }}
        styles={{
          body: { padding: 0, display: 'flex', flexDirection: 'column', background: 'rgba(15,23,42,0.92)', backdropFilter: 'blur(12px)' },
          header: { background: 'rgba(15,23,42,0.95)', borderBottom: '1px solid rgba(102,126,234,0.3)' },
        }}
      >
        <div style={{ padding: '12px 20px 0' }}>
          <Input.Search
            placeholder="搜索模型 id / 名称 / 格式"
            allowClear
            size="middle"
            onChange={(e) => setSearchText(e.target.value)}
            value={searchText}
          />
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
          {loadingModels ? (
            <div style={{ textAlign: 'center', padding: 64 }}>
              <Spin size="large" />
              <div style={{ marginTop: 12, color: '#888' }}>模型库加载中…</div>
            </div>
          ) : filteredModels.length === 0 ? (
            <Empty description={models.length === 0 ? '模型库为空' : '无匹配结果'} />
          ) : loadableModels.length === 0 ? (
            <Empty description="暂无可加载的模型（无 SOG meta.json）" />
          ) : (
            // ★ 两列网格
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 12,
              }}
            >
              {filteredModels.map((m) => {
                const isActive = m.id === selectedId;
                return (
                  <div
                    key={m.id}
                    onClick={() => handleSelect(m.id)}
                    style={{
                      cursor: 'pointer',
                      padding: 12,
                      borderRadius: 8,
                      background: isActive ? 'rgba(102,126,234,0.22)' : 'rgba(255,255,255,0.05)',
                      border: isActive ? '1px solid #667eea' : '1px solid rgba(255,255,255,0.08)',
                      transition: 'all 0.15s',
                      display: 'flex',
                      gap: 12,
                      alignItems: 'center',
                    }}
                  >
                    {m.thumbnail_url ? (
                      <img
                        src={m.thumbnail_url}
                        alt=""
                        style={{
                          width: 64,
                          height: 64,
                          objectFit: 'cover',
                          borderRadius: 6,
                          flexShrink: 0,
                          background: '#000',
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 64,
                          height: 64,
                          borderRadius: 6,
                          background: '#222',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          fontSize: 24,
                        }}
                      >
                        🎬
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: isActive ? 600 : 400,
                          color: isActive ? '#7c9eff' : '#ddd',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={m.label}
                      >
                        {m.label}
                      </div>
                      <div style={{ display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap' }}>
                        <Tag style={{ fontSize: 11, margin: 0, padding: '0 5px' }}>{m.format || 'ply'}</Tag>
                        <Tag color="success" style={{ fontSize: 11, margin: 0, padding: '0 5px' }}>
                          SOG ✓
                        </Tag>
                      </div>
                      <div style={{ fontSize: 11, color: '#666', marginTop: 4 }}>{m.id}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Drawer>
    </div>
  );
};

export default SplatEditorPage;
