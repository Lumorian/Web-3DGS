/**
 * 服务器 Viewer 路径选择器
 * 用于后台「自定义 Viewer 路径（高级兜底）」输入框，支持浏览 Windows 盘符、Linux 根目录及子目录，
 * 并过滤出 .html/.htm 文件，方便管理员选择本地 viewer 入口。
 */
import React, { useEffect, useState, useCallback } from 'react';
import { Modal, Button, List, Breadcrumb, Spin, Empty, Alert } from 'antd';
import { FolderOutlined, FileOutlined, ReloadOutlined, HomeOutlined, HddOutlined } from '@ant-design/icons';
import { message } from '@/shared/message';

const API_BASE = '/api/v1';

interface DirEntry {
  name: string;
  path: string;
}

interface ListDirectoryResponse {
  path: string;
  parent: string | null;
  drives: DirEntry[];
  directories: DirEntry[];
  files: DirEntry[];
}

interface ViewerPathPickerProps {
  open: boolean;
  initialPath?: string;
  onCancel: () => void;
  onSelect: (path: string) => void;
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const fullUrl = `${API_BASE}${url}`;
  const res = await fetch(fullUrl, { ...options, headers: { ...headers, ...((options?.headers as Record<string, string>) || {}) } });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { const body = await res.json(); if (body?.detail) detail = body.detail; } catch {}
    throw new Error(detail);
  }
  return res.json();
}

export const ViewerPathPicker: React.FC<ViewerPathPickerProps> = ({ open, initialPath, onCancel, onSelect }) => {
  const [loading, setLoading] = useState(false);
  const [currentPath, setCurrentPath] = useState('');
  const [drives, setDrives] = useState<DirEntry[]>([]);
  const [directories, setDirectories] = useState<DirEntry[]>([]);
  const [files, setFiles] = useState<DirEntry[]>([]);
  const [parent, setParent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPath = useCallback(async (path: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<ListDirectoryResponse>(`/system/list-directory?path=${encodeURIComponent(path)}`);
      setCurrentPath(data.path);
      setDrives(data.drives);
      setDirectories(data.directories);
      setFiles(data.files);
      setParent(data.parent);
    } catch (e: any) {
      setError(e?.message || '加载目录失败');
      message.error(e?.message || '加载目录失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      loadPath(initialPath || '');
    }
  }, [open, initialPath, loadPath]);

  const toWebPath = (fsPath: string): string => {
    // 把 Windows 反斜杠统一为正斜杠
    const normalized = fsPath.replace(/\\/g, '/');
    // 若文件落在 backend/static/ 下，按 main.py 的挂载规则映射为 /app/... 的 Web 路径
    const staticMarker = 'backend/static/';
    const idx = normalized.indexOf(staticMarker);
    if (idx !== -1) {
      return '/app/' + normalized.slice(idx + staticMarker.length);
    }
    // 其它情况保留原路径，由管理员自行确保 Web 可访问
    return fsPath;
  };

  const handleSelectFile = (path: string) => {
    onSelect(toWebPath(path));
  };

  const handleSelectDirectory = (path: string) => {
    loadPath(path);
  };

  const breadcrumbItems = currentPath
    ? currentPath.split(/[\\/]/).filter(Boolean).map((segment, idx, arr) => ({
        title: idx === arr.length - 1 ? segment : segment,
        onClick: () => {
          const prefix = currentPath.startsWith('/') ? '/' : '';
          const parts = currentPath.split(/[\\/]/).filter(Boolean);
          const target = prefix + parts.slice(0, idx + 1).join('/');
          loadPath(target);
        },
      }))
    : [{ title: '根目录', onClick: () => loadPath('') }];

  return (
    <Modal
      title="选择服务器上的 Viewer HTML 入口"
      open={open}
      width={720}
      onCancel={onCancel}
      footer={[
        <Button key="refresh" icon={<ReloadOutlined />} onClick={() => loadPath(currentPath)} loading={loading}>
          刷新
        </Button>,
        <Button key="cancel" onClick={onCancel}>
          取消
        </Button>,
      ]}
    >
      {error && <Alert type="error" message={error} style={{ marginBottom: 12 }} showIcon />}

      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Button size="small" icon={<HomeOutlined />} onClick={() => loadPath('')}>
          根目录/盘符
        </Button>
        {parent && (
          <Button size="small" onClick={() => loadPath(parent)}>
            返回上级
          </Button>
        )}
        <Breadcrumb items={breadcrumbItems} style={{ flex: 1, minWidth: 200 }} />
      </div>

      <Spin spinning={loading}>
        {drives.length > 0 && (
          <List
            size="small"
            header={<div style={{ fontWeight: 600 }}>系统盘符</div>}
            bordered
            dataSource={drives}
            renderItem={(drive) => (
              <List.Item
                actions={[
                  <Button size="small" type="primary" icon={<HddOutlined />} onClick={() => handleSelectDirectory(drive.path)}>
                    打开
                  </Button>,
                ]}
              >
                <FolderOutlined style={{ marginRight: 8, color: '#1890ff' }} />
                {drive.name}
              </List.Item>
            )}
            style={{ marginBottom: 12 }}
          />
        )}

        {directories.length === 0 && files.length === 0 && drives.length === 0 && !loading && (
          <Empty description="该目录为空或不可访问" />
        )}

        {directories.length > 0 && (
          <List
            size="small"
            header={<div style={{ fontWeight: 600 }}>目录</div>}
            bordered
            dataSource={directories}
            renderItem={(dir) => (
              <List.Item
                actions={[
                  <Button size="small" onClick={() => handleSelectDirectory(dir.path)}>
                    进入
                  </Button>,
                ]}
              >
                <FolderOutlined style={{ marginRight: 8, color: '#1890ff' }} />
                {dir.name}
              </List.Item>
            )}
            style={{ marginBottom: 12 }}
          />
        )}

        {files.length > 0 && (
          <List
            size="small"
            header={<div style={{ fontWeight: 600 }}>HTML 文件（点击选择）</div>}
            bordered
            dataSource={files}
            renderItem={(file) => (
              <List.Item
                actions={[
                  <Button size="small" type="primary" onClick={() => handleSelectFile(file.path)}>
                    选择
                  </Button>,
                ]}
              >
                <FileOutlined style={{ marginRight: 8, color: '#52c41a' }} />
                {file.name}
                <span style={{ marginLeft: 8, color: '#888', fontSize: 12, wordBreak: 'break-all' }}>{file.path}</span>
              </List.Item>
            )}
          />
        )}
      </Spin>

      <div style={{ marginTop: 12, fontSize: 12, color: '#888' }}>
        提示：选择后会将服务器绝对路径填入输入框。若该文件已挂载到 /app/ 或 /static/ 等静态路由，请把路径改成对应的 Web 可访问相对路径。
      </div>
    </Modal>
  );
};

export default ViewerPathPicker;
