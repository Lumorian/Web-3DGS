import { message } from 'antd';
import { getApiBase, buildApiUrl } from '../../../utils/apiConfig';
import { sleep, mapFrameItem, buildZipUrl, parseTimeToSec } from './extractUtils';
import type { VideoSession, FrameItem } from '@/admin/modules/media/types';

/** 编排 hook 所需的参数与状态接口 */
export interface ExtractOrchestrationArgs {
  // 输入源
  videoFile: File | null;
  videoUrl: string;
  videoInfo: any;
  activeVideoId: string | null;

  // 抽帧参数
  extractMode: 'time' | 'angle';
  angleStep: number;
  rotationPeriod: number;
  autoPeriod: boolean;
  frameRate: number;
  outputFormat: string;
  timeStart: string;
  timeEnd: string;
  maxFrames: number;
  namePrefix: string;
  nameSuffixMode: string;
  blurThreshold: number;
  ssimThreshold: number;
  minFrames: number;
  minOverlap: number;
  autoMatting: boolean;
  mattingModel: string;
  keepVideoLocal: boolean;

  // 状态 setter（由主文件传入）
  setProcessing: React.Dispatch<React.SetStateAction<boolean>>;
  setEtaLeft: React.Dispatch<React.SetStateAction<string>>;
  setProgressSteps: React.Dispatch<React.SetStateAction<any[]>>;
  setVideoSessions: React.Dispatch<React.SetStateAction<VideoSession[]>>;
  setResultTab: React.Dispatch<React.SetStateAction<'raw' | 'matted'>>;
  setCacheSavedAt: (savedAt: string | null) => void;
  progressStartTimeRef: React.MutableRefObject<number>;
  pollEndedRef: React.MutableRefObject<boolean>;

  // 缓存
  CACHE_KEY: string;
  // 缓存写入所需的额外参数（用于 localStorage 持久化）
  cachePayloadExtra: Record<string, any>;
}

/** 抽帧编排 Hook
 * 负责：提交任务 → 轮询进度 → 原图即时显示 → 抠图异步补全 → 写入缓存
 * 抽离自 VideoToImgsPage 的 handleStartExtract（原 ~460 行），降低主文件体积。
 */
export function useExtractOrchestration(args: ExtractOrchestrationArgs) {
  const startExtract = async () => {
    const {
      videoFile, videoUrl, videoInfo, activeVideoId,
      extractMode, angleStep, rotationPeriod, autoPeriod,
      frameRate, outputFormat, timeStart, timeEnd, maxFrames,
      namePrefix, nameSuffixMode, blurThreshold, ssimThreshold,
      minFrames, minOverlap, autoMatting, mattingModel, keepVideoLocal,
      setProcessing, setEtaLeft, setProgressSteps, setVideoSessions,
      setResultTab, setCacheSavedAt, progressStartTimeRef, pollEndedRef,
      CACHE_KEY, cachePayloadExtra,
    } = args;

    if (!videoFile && !videoUrl) {
      message.warning('请先上传视频或输入 URL');
      return;
    }

    progressStartTimeRef.current = Date.now();
    setProcessing(true);
    pollEndedRef.current = false;

    // ★ 统一缓存写入函数（P0 修复：避免多处重复 + 主流程漏写缓存）
    const saveToCache = (frames: FrameItem[], task: any, rawZipUrl: string, mattedZipUrl: string | null, baseUrl: string) => {
      try {
        const payload = {
          ...cachePayloadExtra,
          savedAt: new Date().toLocaleString(),
          videoName: videoFile?.name || '',
          results: frames,
          taskMeta: task,
          zipUrl: buildZipUrl(rawZipUrl, `${baseUrl || ''}`),
          zipMattedUrl: mattedZipUrl || null,
        };
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
        localStorage.setItem(`${CACHE_KEY}_meta`, JSON.stringify({ savedAt: payload.savedAt, count: frames.length }));
        setCacheSavedAt(payload.savedAt);
      } catch (cacheErr) {
        console.warn('[VideoToImgs] 缓存写入失败（不影响主流程）:', cacheErr);
      }
    };
    if (activeVideoId) {
      setVideoSessions((prev) => prev.map((s) => (s.id === activeVideoId ? { ...s, frames: [], meta: null } : s)));
    } else {
      setVideoSessions([]);
    }
    setEtaLeft('0:01');

    // 根据前端参数预估总帧数（与后端 _extract_core 对齐）
    let estimatedTotal: number;
    if (extractMode === 'angle') {
      const startSec = parseTimeToSec(timeStart);
      const endSec = parseTimeToSec(timeEnd || (videoInfo ? videoInfo.duration : '55.98'));
      const rangeSec = Math.max(0.1, endSec - startSec);
      const intervalSec = (angleStep / 360.0) * rotationPeriod;
      estimatedTotal = Math.max(1, Math.floor(rangeSec / Math.max(1e-6, intervalSec)));
    } else {
      const startSec = parseTimeToSec(timeStart);
      const endSec = parseTimeToSec(timeEnd || (videoInfo ? videoInfo.duration : '55.98'));
      const rangeSec = Math.max(0.1, endSec - startSec);
      estimatedTotal = Math.max(1, Math.floor(frameRate * rangeSec));
    }

    setProgressSteps([
      { label: '提取帧', percent: 0, status: 'active', current: 0, total: estimatedTotal },
      { label: '分析清晰度', percent: 0, status: 'waiting', current: 0, total: estimatedTotal },
    ]);

    try {
      const apiBase = getApiBase() || '';
      const formData = new FormData();
      if (videoFile) formData.append('files', videoFile);
      if (videoUrl) formData.append('url', videoUrl);
      formData.append('output_format', outputFormat);
      formData.append('frame_rate', String(frameRate));
      formData.append('time_start', timeStart);
      formData.append('time_end', timeEnd || '');
      formData.append('max_frames', String(maxFrames));
      formData.append('name_prefix', namePrefix);
      formData.append('name_suffix_mode', nameSuffixMode);
      formData.append('mode', extractMode);
      formData.append('angle_step', String(angleStep));
      formData.append('rotation_period', String(rotationPeriod));
      formData.append('auto_period', String(autoPeriod));
      formData.append('blur_threshold', String(blurThreshold));
      formData.append('ssim_threshold', String(ssimThreshold));
      formData.append('min_frames', String(minFrames));
      formData.append('min_overlap', String(minOverlap));
      formData.append('auto_matting', String(autoMatting));
      formData.append('matting_model', mattingModel);
      formData.append('matting_only_object', 'true');
      formData.append('matting_fallback', 'true');
      formData.append('naming', extractMode === 'angle' ? 'angle' : 'seq');
      formData.append('keep_video_local', String(keepVideoLocal));

      // 提前声明 rawZip（供两个 poll 分支共享，避免作用域问题）
      let rawZip = '';

      // Step 1: 提交任务
      const submitResp = await fetch(buildApiUrl('/api/v1/media/extract-frames'), {
        method: 'POST',
        body: formData,
      });
      if (!submitResp.ok) {
        const err = await submitResp.json().catch(() => ({ detail: submitResp.statusText }));
        throw new Error(err.detail || `HTTP ${submitResp.status}`);
      }
      const { task_id } = await submitResp.json();

      // Step 2: 轮询任务状态
      const pollInterval = setInterval(async () => {
        try {
          const pollResp = await fetch(buildApiUrl(`/api/v1/media/tasks/${task_id}`));
          if (!pollResp.ok) return;
          const task = await pollResp.json();

          const currentFrame = task.current_frame ?? 0;
          const isDone = task.status === 'done';
          const percent = task.percent ?? 0;

          const elapsed = (Date.now() - progressStartTimeRef.current) / 1000;
          let leftStr = '0:01 left';
          if (percent > 5 && elapsed > 2) {
            const remaining = (elapsed / percent) * (100 - percent);
            const sec = Math.max(1, Math.ceil(remaining));
            const m = Math.floor(sec / 60);
            const s = sec % 60;
            leftStr = `${m}:${s.toString().padStart(2, '0')} left`;
            setEtaLeft(leftStr);
          }

          const isPhaseDone = task.phase === 'done';
          const isPhasePastExtract = task.phase === 'filter' || task.phase === 'matting' || isPhaseDone;
          if (isPhasePastExtract) {
            setProgressSteps([
              { label: '提取帧', percent: 100, status: 'done', current: isDone ? currentFrame : estimatedTotal, total: estimatedTotal },
              {
                label: task.phase === 'matting' ? '抠图中...' : '分析清晰度',
                percent: isPhaseDone ? 100 : task.phase === 'matting' ? task.percent || 50 : 100,
                status: isPhaseDone ? 'done' : 'active',
                current: estimatedTotal,
                total: estimatedTotal,
              },
            ]);

            const hasFramesInTask = Array.isArray(task.frames) && task.frames.length > 0;
            const shouldLoadNow = hasFramesInTask || task_id;

            if (shouldLoadNow && !pollEndedRef.current) {
              pollEndedRef.current = true;
              clearInterval(pollInterval);
              console.log('[VideoToImgs] 抽帧完成，立即加载原图列表 phase=', task.phase, 'status=', task.status);

              try {
                const base = apiBase;
                let frames: FrameItem[] = [];

                if (hasFramesInTask) {
                  frames = task.frames.map((f: any) => mapFrameItem(f, base));
                }

                if (frames.length === 0 && task_id) {
                  console.log('[VideoToImgs] task.frames 为空，fallback 到 /frames/list API');
                  const maxRetries = 3;
                  for (let retry = 0; retry < maxRetries && frames.length === 0; retry++) {
                    if (retry > 0) {
                      await sleep(1500);
                      console.log(`[VideoToImgs] Fallback 重试 ${retry}/3`);
                    }
                    try {
                      const listRes = await fetch(buildApiUrl(`/api/v1/media/frames/${task_id}/list`));
                      if (listRes.ok) {
                        const listData = await listRes.json();
                        const frameList = listData.frames || listData.files || [];
                        if (frameList.length > 0) {
                          frames = frameList.map((f: any) => mapFrameItem(f, base));
                          if (listData.total_matted) task.total_matted = listData.total_matted;
                          if (listData.total_raw) task.total_raw = listData.total_raw;
                        }
                      }
                    } catch (e) {
                      console.warn('[VideoToImgs] Fallback 失败:', e);
                    }
                  }
                }

                const actualSaved = task.count ?? frames.length;
                rawZip = task.zip_url || '';
                setProcessing(false);
                const hasMattedResult = isPhaseDone && task.total_matted > 0;
                setResultTab(autoMatting && hasMattedResult ? 'matted' : 'raw');

                setVideoSessions((prev) => {
                  const sess: VideoSession = {
                    id: activeVideoId || task_id,
                    videoName: videoFile?.name || '未命名视频',
                    frames: frames.map((f) => ({ ...f, selected: false })),
                    meta: task,
                    zipUrl: buildZipUrl(rawZip, `${apiBase}`),
                    zipMattedUrl: task.zip_matted_url || null,
                    savedAt: new Date().toLocaleString(),
                    createdAt: Date.now(),
                  };
                  const idx = prev.findIndex((s) => s.id === sess.id);
                  if (idx >= 0) {
                    const copy = [...prev];
                    copy[idx] = sess;
                    return copy;
                  }
                  return [...prev, sess];
                });

                setProgressSteps([
                  { label: '提取帧', percent: 100, status: 'done', current: actualSaved, total: estimatedTotal },
                  {
                    label: isPhaseDone ? '分析清晰度' : task.phase === 'matting' ? '抠图中...' : '分析清晰度',
                    percent: isPhaseDone ? 100 : task.phase === 'matting' ? task.percent || 50 : 100,
                    status: isPhaseDone ? 'done' : 'active',
                    current: actualSaved,
                    total: estimatedTotal,
                  },
                ]);

                if (frames.length > 0) {
                  message.success(`成功抽取 ${actualSaved} 帧${task.phase === 'matting' ? '，抠图进行中...' : ''}`);
                  // P0 修复：主流程也必须写缓存（原逻辑漏了）
                  saveToCache(frames, task, rawZip, task.zip_matted_url || null, apiBase || '');
                } else {
                  console.warn('[VideoToImgs] Fallback 全部重试失败', { task_id });
                  message.warning({ content: '抽帧完成但未获取到图片列表', duration: 6 });
                  setTimeout(() => {
                    message.info({ content: '提示：可点击「查看结果」Tab 中的刷新按钮重新加载，或检查后端服务是否已更新', duration: 8 });
                  }, 1000);
                }

                // 抠图进行中 → 启动轻量轮询补全
                if (task.phase === 'matting' && !isPhaseDone) {
                  let mattingCheckCount = 0;
                  const maxMattingChecks = 60;
                  const mattingInterval = setInterval(async () => {
                    mattingCheckCount++;
                    try {
                      const matRes = await fetch(buildApiUrl(`/api/v1/media/tasks/${task_id}`));
                      if (matRes.ok) {
                        const matTask = await matRes.json();
                        setProgressSteps((prev) => [
                          prev[0],
                          { ...prev[1], percent: matTask.percent || 50, label: `抠图中... ${matTask.percent || '?'}%` },
                        ]);
                        if (matTask.status === 'done' || matTask.phase === 'done') {
                          clearInterval(mattingInterval);
                          const finalRes = await fetch(buildApiUrl(`/api/v1/media/tasks/${task_id}`));
                          if (finalRes.ok) {
                            const finalTask = await finalRes.json();
                            let finalFrames: FrameItem[] = [];
                            if (Array.isArray(finalTask.frames) && finalTask.frames.length > 0) {
                              finalFrames = finalTask.frames.map((f: any) => mapFrameItem(f, base));
                            }
                            if (finalFrames.length === 0) {
                              try {
                                const listRes2 = await fetch(buildApiUrl(`/api/v1/media/frames/${task_id}/list`));
                                if (listRes2.ok) {
                                  const listData2 = await listRes2.json();
                                  const frameList2 = listData2.frames || listData2.files || [];
                                  if (frameList2.length > 0) {
                                    finalFrames = frameList2.map((f: any) => mapFrameItem(f, base));
                                    if (listData2.total_matted) finalTask.total_matted = listData2.total_matted;
                                    if (listData2.total_raw) finalTask.total_raw = listData2.total_raw;
                                  }
                                }
                              } catch (e2) {
                                console.warn('[VideoToImgs] 抠图完成 list fallback 失败:', e2);
                              }
                            }
                            if (finalFrames.length > 0) {
                              setVideoSessions((prev) => {
                                const idx = prev.findIndex((s) => s.id === (activeVideoId || task_id));
                                if (idx < 0) return prev;
                                const copy = [...prev];
                                copy[idx] = { ...copy[idx], frames: finalFrames.map((f) => ({ ...f, selected: false })), meta: finalTask, zipMattedUrl: finalTask.zip_matted_url || null };
                                return copy;
                              });
                              setProgressSteps([
                                { label: '提取帧', percent: 100, status: 'done', current: finalTask.count || finalFrames.length, total: estimatedTotal },
                                { label: '分析清晰度', percent: 100, status: 'done', current: finalTask.count || finalFrames.length, total: estimatedTotal },
                              ]);
                              message.success(`抠图完成！共 ${finalTask.total_matted || 0} 张`);
                            }
                          }
                        }
                      }
                    } catch { /* ignore */ }
                    if (mattingCheckCount >= maxMattingChecks) clearInterval(mattingInterval);
                  }, 5000);
                }
              } catch (err: any) {
                console.warn('[VideoToImgs] 加载原图失败:', err);
                setProcessing(false);
              }
            }
          } else {
            setProgressSteps((prev) => [
              { label: '提取帧', percent: percent || 0, status: 'active', current: currentFrame, total: estimatedTotal },
              prev[1],
            ]);
          }

          // P0 死锁防护：status=done 或 percent>=100 即视为完成，强制清理轮询
          const isFinishable = task.status === 'done' || (task.percent ?? 0) >= 100;
          if (isFinishable && !isPhaseDone && task.phase !== 'filter' && task.phase !== 'matting') {
            clearInterval(pollInterval);
            const base = apiBase;
            let frames: FrameItem[] = [];
            if (Array.isArray(task.frames) && task.frames.length > 0) {
              frames = task.frames.map((f: any) => mapFrameItem(f, base));
            }
            if (frames.length === 0 && task_id) {
              try {
                const listRes = await fetch(buildApiUrl(`/api/v1/media/frames/${task_id}/list`));
                if (listRes.ok) {
                  const listData = await listRes.json();
                  if (listData.files && listData.files.length > 0) {
                    frames = listData.files.map((f: any) => ({
                      name: f.name,
                      url: f.url?.startsWith('/api/') || f.url?.startsWith('http') ? f.url : `${base}${f.url}`,
                      sharpest: false,
                      angle_deg: undefined,
                      sharpness: undefined,
                      dropped: false,
                      matted_url: f.matted_url ? (f.matted_url.startsWith('/api/') || f.matted_url.startsWith('http') ? f.matted_url : `${base.split('/api/v1')[0] || ''}${f.matted_url}`) : undefined,
                    }));
                  }
                }
              } catch { /* ignore */ }
            }
            const actualSaved = task.count ?? frames.length;
            setProcessing(false);
            setResultTab(autoMatting && task.total_matted > 0 ? 'matted' : 'raw');
            const finalZip = buildZipUrl(task.zip_url || '', `${base}`);
            setVideoSessions((prev) => {
              const idx = prev.findIndex((s) => s.id === (activeVideoId || task_id));
              const sess: VideoSession = {
                id: activeVideoId || task_id,
                videoName: videoFile?.name || '未命名视频',
                frames: frames.map((f) => ({ ...f, selected: false })),
                meta: task,
                zipUrl: finalZip,
                zipMattedUrl: task.zip_matted_url || null,
                savedAt: new Date().toLocaleString(),
                createdAt: Date.now(),
              };
              const copy = [...prev];
              if (idx >= 0) copy[idx] = sess;
              else copy.push(sess);
              return copy;
            });
            setProgressSteps([
              { label: '提取帧', percent: 100, status: 'done', current: actualSaved, total: estimatedTotal },
              { label: '分析清晰度', percent: 100, status: 'done', current: actualSaved, total: estimatedTotal },
            ]);
            const m = task.total_matted || 0;
            message.success(`成功抽取 ${actualSaved} 帧${m > 0 ? `，抠图 ${m} 张` : ''}`);
            if (frames.length > 0) {
              saveToCache(frames, task, rawZip, task.zip_matted_url || null, apiBase || '');
            }
          } else if (task.status === 'error') {
            clearInterval(pollInterval);
            throw new Error(task.error || '抽帧失败');
          }
        } catch (e) {
          console.warn('[VideoToImgs] 轮询异常（已忽略）:', e);
        }
      }, 500);
    } catch (err: any) {
      const apiBaseVal = getApiBase() || '(空/走Vite代理)';
      const isNetworkErr = err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError') || err.message?.includes('Load failed');
      let errMsg = err.message || '未知错误';
      if (isNetworkErr) {
        errMsg = `网络请求失败（后端未启动或API地址配置有误）\n当前API地址: ${apiBaseVal}\n提示: 请确认后端8000端口已启动，或到"系统设置"检查API地址配置`;
        console.error('[VideoToImgs] 抽帧网络失败详情:', { apiBase: apiBaseVal, err });
      }
      message.error('抽帧失败: ' + errMsg, isNetworkErr ? 8 : 5);
      setProgressSteps([
        { label: '提取帧', percent: 0, status: 'waiting', current: 0, total: 0 },
        { label: '分析清晰度', percent: 0, status: 'waiting', current: 0, total: 0 },
      ]);
      setProcessing(false);
    }
  };

  return { startExtract };
}
