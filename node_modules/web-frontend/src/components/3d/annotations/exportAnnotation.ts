/**
 * exportAnnotation - 标注导出为 JSON 文件（共享工具）
 *
 * @param ann 标注对象（任意含 id/title 字段的对象）
 */
export function exportAnnotation(ann: any): void {
  try {
    const data = JSON.stringify(ann, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(ann.title || 'annotation').replace(/[\\/:*?"<>|]/g, '_')}-${ann.id}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch { /* 静默失败 */ }
}
