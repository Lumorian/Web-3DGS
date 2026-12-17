/**
 * Web3D Admin - 认证提供者
 * 
 * 实现 Refine 的 AuthProvider 接口，处理登录、登出、权限检查等
 */

import { type AuthProvider } from '@refinedev/core';
import axiosInstance from './axios';
import type { IUser } from '../types';

/**
 * 解析 JWT payload（不验证签名，仅读取 exp 字段）
 */
function parseJwtPayload(token: string): Record<string, any> | null {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

/**
 * 判断 access_token 是否已过期（提前 60 秒判为过期，为刷新留余量）
 */
function isTokenExpired(token: string): boolean {
  const payload = parseJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') return true;
  const nowSec = Math.floor(Date.now() / 1000);
  return payload.exp - nowSec < 60; // 60 秒缓冲
}

/**
 * 尝试用 refresh_token 刷新 access_token（无副作用版，供 check 调用）
 */
async function tryRefreshToken(): Promise<boolean> {
  const refreshToken = localStorage.getItem('refresh_token');
  if (!refreshToken) return false;
  // 检查 refresh_token 是否过期
  if (isTokenExpired(refreshToken)) return false;
  try {
    const res = await axiosInstance.post('/auth/refresh', { refresh_token: refreshToken });
    const resData = res.data;
    const tokenData = resData.data || resData;
    // 兼容 snake_case（后端原始）和 camelCase（axios 转换后）
    const at = tokenData.accessToken || tokenData.access_token;
    const rt = tokenData.refreshToken || tokenData.refresh_token;
    if (!at) return false;
    localStorage.setItem('access_token', at);
    if (rt) {
      localStorage.setItem('refresh_token', rt);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 认证提供者
 */
export const authProvider: AuthProvider = {
  // 登录
  login: async ({ username, password }) => {
    try {
      const response = await axiosInstance.post('/auth/login', {
        username,
        password,
      });

      // 后端返回格式: { code: 200, message: '...', data: { user, access_token, ... } }
      const responseData = response.data;
      const loginData = responseData.data || responseData;

      // 兼容 snake_case（后端原始）和 camelCase（axios 转换后）
      const access_token = loginData.accessToken || loginData.access_token;
      const user = loginData.user;
      const refresh_token = loginData.refreshToken || loginData.refresh_token;

      if (!access_token || !user) {
        throw new Error('登录响应数据格式错误');
      }

      // 存储 token 和用户信息
      localStorage.setItem('access_token', access_token);
      localStorage.setItem('user_info', JSON.stringify(user));
      // 保存 refresh_token（用于自动续期）
      if (refresh_token) {
        localStorage.setItem('refresh_token', refresh_token);
      }

      return {
        success: true,
        redirectTo: '/admin',
      };
    } catch (error: any) {
      console.error('Login error:', error);
      return {
        success: false,
        error: {
          message: error.response?.data?.message || error.message || '登录失败，请检查用户名和密码',
          name: error.response?.data?.error || 'LoginError',
        },
      };
    }
  },

  // 登出
  logout: async () => {
    try {
      // 调用后端登出接口（可选）
      await axiosInstance.post('/auth/logout').catch(() => {
        // 忽略错误，确保本地清理
      });
    } finally {
      // 清除本地存储
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      localStorage.removeItem('user_info');
    }

    return {
      success: true,
      redirectTo: '/admin/login',
    };
  },

  // 检查用户是否已认证
  check: async () => {
    const token = localStorage.getItem('access_token');
    
    if (!token) {
      return {
        authenticated: false,
        error: { message: '未登录', name: 'NotAuthenticated' },
        logout: true,
        redirectTo: '/admin/login',
      };
    }

    try {
      const userInfo = localStorage.getItem('user_info');
      if (!userInfo) {
        throw new Error('User info not found');
      }

      // 如果 access_token 已接近过期，提前刷新
      if (isTokenExpired(token)) {
        const refreshed = await tryRefreshToken();
        if (!refreshed) {
          // 刷新失败，清除并跳转登录
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          localStorage.removeItem('user_info');
          return {
            authenticated: false,
            error: { message: '登录已过期，请重新登录', name: 'TokenExpired' },
            logout: true,
            redirectTo: '/admin/login',
          };
        }
      }
      
      return { authenticated: true };
    } catch {
      return {
        authenticated: false,
        error: { message: 'Token 无效或已过期', name: 'InvalidToken' },
        logout: true,
        redirectTo: '/admin/login',
      };
    }
  },

  // 获取用户信息
  getIdentity: async () => {
    const userInfo = localStorage.getItem('user_info');
    
    if (!userInfo) {
      return null;
    }

    try {
      const user: IUser = JSON.parse(userInfo);
      return {
        ...user,
        name: user.username,
        avatar: user.avatar,
      };
    } catch {
      return null;
    }
  },

  // 获取权限
  getPermissions: async () => {
    const userInfo = localStorage.getItem('user_info');
    
    if (!userInfo) {
      return null;
    }

    try {
      const user: IUser = JSON.parse(userInfo);
      return user.role;
    } catch {
      return null;
    }
  },

  // 注册（可选）
  register: async ({ username, email, password }) => {
    try {
      await axiosInstance.post('/auth/register', {
        username,
        email,
        password,
      });

      return {
        success: true,
        redirectTo: '/admin/login',
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.response?.data?.message || '注册失败',
          name: error.response?.data?.error || 'RegisterError',
        },
      };
    }
  },

  // 忘记密码（可选）
  forgotPassword: async ({ email }) => {
    try {
      await axiosInstance.post('/auth/forgot-password', { email });

      return {
        success: true,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.response?.data?.message || '发送重置邮件失败',
          name: error.response?.data?.error || 'ForgotPasswordError',
        },
      };
    }
  },

  // 更新密码（可选）
  updatePassword: async ({ password }) => {
    try {
      await axiosInstance.post('/auth/update-password', { password });

      return {
        success: true,
        redirectTo: '/admin',
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.response?.data?.message || '密码更新失败',
          name: error.response?.data?.error || 'UpdatePasswordError',
        },
      };
    }
  },

  // 错误处理（axios 层已处理 401 刷新，这里仅作最终兜底）
  onError: async (error) => {
    // 403 权限不足时提示，但不强制登出
    if (error.status === 403) {
      return { error };
    }
    // 401 已由 axios 拦截器处理（自动刷新），这里不再重复处理
    return {};
  },
};

export default authProvider;
