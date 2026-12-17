// 上传服务 (Mock API)
import { type UploadRequest, type UploadResponse } from './upload.types';
import { getT } from '../../i18n';

// 模拟上传延迟
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// 上传图片到服务器
export async function uploadImages(_request: UploadRequest): Promise<UploadResponse> {
  // 模拟 API 调用
  await delay(2000);

  // 模拟随机成功/失败
  const success = Math.random() > 0.1; // 90% 成功率

  if (success) {
    return {
      success: true,
      modelId: `model_${Date.now()}`,
      message: getT().upload.successProcessing,
    };
  } else {
    return {
      success: false,
      message: getT().upload.errorUploadFailed,
    };
  }
}

// 验证图片格式
export function validateImage(file: File): { valid: boolean; error?: string } {
  const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  
  if (!validTypes.includes(file.type)) {
    return { valid: false, error: getT().upload.imageFormatError };
  }
  
  if (file.size > 50 * 1024 * 1024) { // 50MB
    return { valid: false, error: getT().upload.imageTooLarge };
  }
  
  if (file.size < 100 * 1024) { // 100KB
    return { valid: false, error: getT().upload.imageTooSmall };
  }
  
  return { valid: true };
}

// 生成唯一 ID
export function generateId(): string {
  return `img_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}
