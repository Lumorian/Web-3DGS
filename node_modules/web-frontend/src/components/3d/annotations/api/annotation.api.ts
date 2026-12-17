/**
 * 空间标注 API（结构化表，与后端 /api/v1/models/{model_id}/annotations 对接）
 *
 * ★ 2026-08-23 Step1（P0）：标注主真源从 metadata_json blob 升级为 model_annotations 表。
 * ★ 2026-08-24（S1 可移植层）：地址统一走 `getAnnotationApiAdapter()`（默认 buildApiUrl；
 *   独立项目可 `setAnnotationApiAdapter()` 替换，内核零改动）。
 */
import { getAnnotationApiAdapter } from './annotationAdapter';

/** 读取模型标注（表优先，后端已做 blob 兜底；token 可选，私有模型鉴权用） */
export async function fetchAnnotations(modelId: string, token?: string): Promise<Record<string, any>[]> {
  return getAnnotationApiAdapter().listAnnotations(modelId, token);
}

/** 整集保存标注（upsert + 软删缺失项；token 必填=写鉴权） */
export async function saveAnnotations(
  modelId: string,
  items: Record<string, any>[],
  token: string,
): Promise<Record<string, any>[]> {
  return getAnnotationApiAdapter().saveAnnotations(modelId, items, token);
}
