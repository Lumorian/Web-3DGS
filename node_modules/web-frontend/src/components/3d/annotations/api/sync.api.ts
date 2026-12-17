/**
 * sync.api.ts — web 标注编辑器 ↔ 后端 /sync/* 的同步转换层
 *
 * ★ 职责：把编辑器内部的 ExtendedAnnotation[] 与后端 sync 通道的 changes 格式互转。
 * ★ 零侵入：不修改现有 saveAnnotations / fetchAnnotations（老 REST 保留为本地主存）。
 *   sync 是"增量同步出口"，与老 REST 并存（阶段1 设计：web 走老 REST，手机走 /sync）。
 *
 * ⚠️ 字段契约（与 backend/app/api/v1/sync.py §4/§5 对齐）：
 *   - 后端按 sync_key（= model_annotations.sync_uuid，UUID String(36)）匹配 annotation。
 *   - CAS 比较 sync_version：incoming == existing → 接受并 +1；否则 conflict。
 *   - web 端 annotation 用独立 syncUuid 字段承载后端 sync_uuid（与本地 id 解耦，符合 UUID 约定）。
 *
 * @date 2026-08-24（阶段2-web 同步按钮）
 */
import { getAnnotationApiAdapter } from './annotationAdapter';
import type { ExtendedAnnotation } from '../editor/editorTypes';

/** 标准 UUID v4（无依赖） */
function uuidv4(): string {
  if (typeof crypto !== 'undefined' && (crypto as any).randomUUID) return (crypto as any).randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** 本地标注扩展：携带同步身份（syncUuid / syncVersion / deleted 软删标记） */
export interface SyncableAnnotation extends ExtendedAnnotation {
  syncUuid?: string;
  syncVersion?: number;
  /** 软删标记：true 表示本地已删，push 时需传 DELETE */
  _deleted?: boolean;
}

/** 把单个本地标注转为后端 push change（annotation 维度） */
function toPushChange(ann: SyncableAnnotation, modelId: string): Record<string, any> | null {
  // 确保 syncUuid 存在（缺失则生成，调用方负责回写本地）
  const syncUuid = ann.syncUuid || uuidv4();
  const baseVersion = ann.syncVersion ?? 1;
  const operation = ann._deleted ? 'DELETE' : 'UPDATE';
  // 把整个 annotation 作为 data blob 透传给后端（后端 _apply_annotation 存 Annotation.data）
  const dataBlob: Record<string, any> = {
    ...ann,
    sync_uuid: syncUuid,
    sync_version: baseVersion,
    model_id: modelId,
    // 后端需要的标量字段（从 blob 提取，避免依赖嵌套解析）
    annotation_id: ann.id,
    level: ann.level ?? 0,
    kind: ann.type ?? 'pin',
    min_dist: ann.minDist,
    max_dist: ann.maxDist,
    sort_order: ann.sortOrder ?? 0,
    parent_id: ann.parentId,
    data: ann,
  };
  if (ann._deleted) {
    dataBlob.deleted_at = new Date().toISOString();
  }
  return {
    table: 'annotation',
    sync_key: syncUuid,
    operation,
    data: dataBlob,
  };
}

/**
 * 上行：把本地标注推给后端（CAS）。
 * @returns { applied, conflicts, newVersions: Record<syncUuid, newVersion>, generatedUuids: Record<localId, syncUuid> }
 */
export async function pushAnnotations(
  modelId: string,
  annotations: SyncableAnnotation[],
  token: string,
): Promise<{
  applied: number;
  conflicts: Record<string, any>[];
  newVersions: Record<string, number>;
  generatedUuids: Record<string, string>;
}> {
  const generatedUuids: Record<string, string> = {};
  const changes: Record<string, any>[] = [];
  annotations.forEach((ann) => {
    const before = ann.syncUuid;
    const ch = toPushChange(ann, modelId);
    if (!ch) return;
    if (!before) generatedUuids[ann.id] = (ch.data as any).sync_uuid;
    changes.push(ch);
  });

  if (!changes.length) {
    return { applied: 0, conflicts: [], newVersions: {}, generatedUuids };
  }

  const resp = await getAnnotationApiAdapter().syncPush(modelId, changes, token);
  const appliedList: Record<string, any>[] = (resp && resp.applied) || [];
  const conflicts: Record<string, any>[] = (resp && resp.conflicts) || [];
  const newVersions: Record<string, number> = {};
  appliedList.forEach((r) => {
    if (r && r.sync_key && typeof r.new_sync_version === 'number') {
      newVersions[r.sync_key] = r.new_sync_version;
    }
  });
  return { applied: appliedList.length, conflicts, newVersions, generatedUuids };
}

/**
 * 下行：从后端拉取增量并合并到本地标注列表。
 * @param since 上次 server_time（ISO8601）；首次传 undefined 拉全量。
 * @returns { merged: SyncableAnnotation[], serverTime, pulled }
 */
export async function pullAnnotations(
  modelId: string,
  token: string,
  localList: SyncableAnnotation[],
  since?: string,
): Promise<{ merged: SyncableAnnotation[]; serverTime?: string; pulled: number }> {
  const resp = await getAnnotationApiAdapter().syncPull(modelId, token, since);
  const changes: Record<string, any>[] = (resp && resp.changes) || [];
  const serverTime: string | undefined = resp && resp.server_time;

  // 以 syncUuid 为键建立本地索引
  const byUuid = new Map<string, SyncableAnnotation>();
  localList.forEach((a) => { if (a.syncUuid) byUuid.set(a.syncUuid, a); });

  let pulled = 0;
  changes.forEach((ch) => {
    const key = ch.sync_key;
    if (!key) return;
    const d = (ch.data || {}) as Record<string, any>;
    const isDelete = ch.operation === 'DELETE' || d.deleted_at;
    if (isDelete) {
      // 软删：本地若存在则标记移除
      if (byUuid.has(key)) {
        const existing = byUuid.get(key)!;
        existing._deleted = true;
        existing.syncVersion = d.sync_version ?? existing.syncVersion;
        pulled++;
      }
      return;
    }
    // UPDATE/INSERT：取后端 data blob 中的完整 annotation
    const incoming: SyncableAnnotation = {
      ...(d.data && typeof d.data === 'object' ? (d.data as SyncableAnnotation) : (d as SyncableAnnotation)),
      syncUuid: key,
      syncVersion: d.sync_version ?? 1,
    };
    // 防止覆盖本地未同步的编辑：若本地存在且 syncVersion 更高（本地更新过），保留本地
    const local = byUuid.get(key);
    if (local && (local.syncVersion ?? 1) > (incoming.syncVersion ?? 1)) {
      return; // 本地更新更新，跳过远端旧版本
    }
    byUuid.set(key, incoming);
    pulled++;
  });

  // 输出：保留未删除的本地项（含未参与本次 pull 的） + 合入的远端项
  const merged: SyncableAnnotation[] = [];
  localList.forEach((a) => {
    if (a.syncUuid && byUuid.has(a.syncUuid)) {
      const m = byUuid.get(a.syncUuid)!;
      if (!m._deleted) merged.push(m);
      byUuid.delete(a.syncUuid);
    } else if (!a._deleted) {
      merged.push(a); // 本地独有（未同步过）保留
    }
  });
  // 剩余 byUuid 中是纯远端新增
  byUuid.forEach((m) => { if (!m._deleted) merged.push(m); });

  return { merged, serverTime, pulled };
}

/** 生成本地同步身份（供新建标注时调用，确保 push 前已有 syncUuid） */
export function ensureSyncIdentity(ann: SyncableAnnotation): { syncUuid: string; syncVersion: number } {
  return { syncUuid: ann.syncUuid || uuidv4(), syncVersion: ann.syncVersion ?? 1 };
}
