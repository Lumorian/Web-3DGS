/**
 * Web3D Admin - Axios 实例配置
 * 
 * 提供统一的 HTTP 客户端，包含拦截器、自动 token 刷新、错误处理等
 */

import axios, { type AxiosInstance, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { message } from '@/shared/message';

// ===== snake_case → camelCase 转换 =====
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

// 这些 key 对应的值是「后端约定的结构化 JSON」——内部 key 名（如 products[].nameZh、
// renderConfig.cameraPos）是前后端约定的具体字段，不能被自动 snake→camel 转换。
// 否则前端读 m.metadata_json 拿到的是 m.metadataJson，而 metadataJson.products[].name_zh
// 会被进一步转成 metadataJson.products[].nameZh，导致后续字段访问全错位。
const PASSTHROUGH_KEYS = new Set([
  'metadata_json', 'metadataJson',
  'render_config', 'renderConfig',
  'product_tags', 'productTags',
  'transform_json', 'transformJson',
]);

function transformKeys(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(transformKeys);
  if (typeof obj === 'object' && !(obj instanceof Date)) {
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(obj)) {
      const camel = snakeToCamel(key);
      // ★ v1.7 关键修复：白名单内的 key 原样保留，内部结构不递归转换 key 名
      //   但**仍要同步生成 camelCase key**，让 axios 消费端按约定读到 metadataJson
      //   等 camel 字段；否则前端 (fullModel as any).metadataJson 会是 undefined。
      if (PASSTHROUGH_KEYS.has(key)) {
        result[key] = value;
        if (camel !== key) {
          result[camel] = value;
        }
        continue;
      }
      const v = transformKeys(value);
      // ★ 同时保留原 key 与 camelCase key，前端两种写法都能读到
      //   这样避免逐个改前端组件的字段名（项目已有大量代码用 snake_case）
      result[camel] = v;
      if (camel !== key) result[key] = v;
    }
    return result;
  }
  return obj;
}

// 扩展 AxiosRequestConfig 以支持 metadata 和重试标记
declare module 'axios' {
  interface InternalAxiosRequestConfig {
    metadata?: {
      startTime: Date;
    };
    _retry?: boolean;
  }
}

// API 基础 URL（从环境变量读取，默认走 Vite 代理）
// 注：使用相对路径 /api/v1 避免跨域请求，Vite 开发服务器会自动代理到后端
const API_BASE_URL = '/api/v1';
console.log('[Axios] baseURL:', API_BASE_URL, '(from:', import.meta.env.VITE_API_BASE_URL || 'default', ')');

// 创建 Axios 实例
const axiosInstance: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30秒超时
  headers: {
    'Content-Type': 'application/json',
  },
});

// ===== Token 刷新队列（防止并发刷新） =====
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (token: string) => void;
  reject: (error: any) => void;
}> = [];

/**
 * 处理刷新队列：刷新成功时重新发送所有挂起请求，失败时全部拒绝
 */
function processQueue(error: any, token: string | null = null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
    } else {
      resolve(token as string);
    }
  });
  failedQueue = [];
}

/**
 * 执行 token 刷新
 * 返回新的 access_token，失败抛出异常
 */
async function refreshAccessToken(): Promise<string> {
  const refreshToken = localStorage.getItem('refresh_token');
  if (!refreshToken) {
    throw new Error('No refresh token available');
  }

  // 使用原生 axios（绕过拦截器，避免循环）
  const response = await axios.post(`${API_BASE_URL}/auth/refresh`, {
    refresh_token: refreshToken,
  });

  const resData = response.data;
  const tokenData = resData.data || resData;
  const newAccessToken = tokenData.access_token;
  const newRefreshToken = tokenData.refresh_token;

  if (!newAccessToken) {
    throw new Error('Refresh response missing access_token');
  }

  // 更新本地存储
  localStorage.setItem('access_token', newAccessToken);
  if (newRefreshToken) {
    localStorage.setItem('refresh_token', newRefreshToken);
  }

  console.log('[Token] Access token refreshed successfully');
  return newAccessToken;
}

/**
 * 执行登出并跳转登录页
 */
function doLogout() {
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
  localStorage.removeItem('user_info');
  // 避免重复跳转
  if (!window.location.pathname.includes('/admin/login')) {
    message.warning('登录已过期，请重新登录');
    window.location.href = '/admin/login';
  }
}

// ===== 请求拦截器 =====
axiosInstance.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // 从 localStorage 获取 token
    const token = localStorage.getItem('access_token');
    
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
      console.log('[Axios Request]', {
        url: (config.baseURL ?? '') + (config.url ?? ''),
        hasToken: true,
        tokenPreview: token.slice(0, 20) + '...',
      });
    } else {
      console.warn('[Axios Request] NO TOKEN - url:', (config.baseURL ?? '') + (config.url ?? ''));
    }

    // 添加请求时间戳（用于调试）
    config.metadata = { startTime: new Date() };

    return config;
  },
  (error: AxiosError) => {
    console.error('[Request Error]', error);
    return Promise.reject(error);
  }
);

// ===== 响应拦截器 =====
axiosInstance.interceptors.response.use(
  (response) => {
    // 计算请求耗时
    const endTime = new Date();
    const startTime = response.config.metadata?.startTime || endTime;
    const duration = endTime.getTime() - startTime.getTime();
    // 全局转换 snake_case → camelCase（后端返回 snake_case，前端 IModel 等用 camelCase）
    if (response.data && typeof response.data === 'object') {
      response.data = transformKeys(response.data);
    }
    console.log(`[API Success] ${response.config.method?.toUpperCase()} ${response.config.url} - ${duration}ms`);
    return response;
  },
  async (error: AxiosError<any>) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    console.error('[Response Error]', {
      url: error.config?.url,
      method: error.config?.method,
      status: error.response?.status,
      hasToken: !!localStorage.getItem('access_token'),
      message: error.message,
    });

    // ===== 401 处理：自动刷新 token =====
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      // 标记该请求已尝试重试，防止死循环
      originalRequest._retry = true;

      // 如果当前已在刷新中，将请求加入队列等待
      if (isRefreshing) {
        return new Promise<string>((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          originalRequest.headers!.Authorization = `Bearer ${token}`;
          return axiosInstance(originalRequest);
        }).catch((err) => {
          return Promise.reject(err);
        });
      }

      isRefreshing = true;

      try {
        const newToken = await refreshAccessToken();
        processQueue(null, newToken);

        // 用新 token 重试原请求
        originalRequest.headers!.Authorization = `Bearer ${newToken}`;
        return axiosInstance(originalRequest);

      } catch (refreshError) {
        // 刷新失败，通知队列并执行登出
        processQueue(refreshError, null);
        console.warn('[Token] Refresh failed, logging out:', refreshError);
        doLogout();
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    // ===== 其他错误统一处理 =====
    if (error.response) {
      const { status, data } = error.response;

      switch (status) {
        case 400:
          message.error(data?.message || data?.detail || '请求参数错误');
          break;
        case 401:
          // 二次 401（已重试过）直接登出
          console.warn('[401] Token still invalid after refresh, logging out');
          doLogout();
          break;
        case 403:
          message.error('权限不足，无法访问该资源');
          break;
        case 404:
          message.error('请求的资源不存在');
          break;
        case 409:
          message.error(data?.message || data?.detail || '资源冲突');
          break;
        case 422:
          // FastAPI 422 的 detail 可能是数组: [{"type","loc","msg","input"}]
          if (Array.isArray(data?.detail)) {
            message.error(data.detail.map((d: any) => d.msg || JSON.stringify(d)).join('; '));
          } else if (typeof data?.detail === 'string') {
            message.error(data.detail);
          } else {
            message.error(data?.message || '数据验证失败');
          }
          break;
        case 500:
          message.error('服务器内部错误，请稍后重试');
          break;
        case 502:
        case 503:
        case 504:
          message.error('服务暂时不可用，请稍后重试');
          break;
        default:
          message.error(data?.message || data?.detail || `请求失败 (${status})`);
      }
    } else if (error.request) {
      // 请求已发送但没有收到响应
      message.error('网络错误，请检查网络连接或服务是否启动');
    } else {
      // 其他错误
      message.error(error.message || '未知错误');
    }

    return Promise.reject(error);
  }
);

export { axiosInstance };
export default axiosInstance;
