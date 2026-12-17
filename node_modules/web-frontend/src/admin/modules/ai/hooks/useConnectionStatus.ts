/**
 * useConnectionStatus —— 连接状态探活 hook
 * ------------------------------------------------------------------
 * 探测后端可达性：GET /api/v1/llm/models（走 axiosInstance 带 token，
 * 已登录 200 = 可达，无 401 噪音；网络异常才判「未连接」）。
 * 独立 hook，便于复用与测试。
 */
import { useEffect, useState } from 'react';
import axiosInstance from '../../../core/providers/axios';

export interface ConnectionStatus {
  connected: boolean;
  checking: boolean;
}

export function useConnectionStatus(): ConnectionStatus {
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await axiosInstance.get('/llm/models');
        if (alive) setConnected(true);
      } catch {
        // 401 由全局拦截器处理（会跳登录）；此处仅网络/服务异常判未连接
        if (alive) setConnected(false);
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return { connected, checking };
}
