import { create } from 'zustand';
import type { DeviceTier, EngineType, EngineStatus, CameraState, TemplateState, LightingPreset, BackgroundPreset, CameraPreset, LoadingStage } from '../types/showcase';

// ─── Engine Slice ───
interface EngineSlice {
  engineType: EngineType;
  engineStatus: EngineStatus;
  deviceTier: DeviceTier;
  fps: number;
  setEngineType: (t: EngineType) => void;
  setEngineStatus: (s: EngineStatus) => void;
  setDeviceTier: (t: DeviceTier) => void;
  setFps: (v: number) => void;
}

// ─── Template Slice ───
interface TemplateSlice {
  template: TemplateState;
  setLighting: (p: LightingPreset) => void;
  setBackground: (p: BackgroundPreset) => void;
  setCameraPreset: (p: CameraPreset) => void;
  setTemplate: (t: Partial<TemplateState>) => void;
}

// ─── Camera Slice ───
interface CameraSlice {
  camera: CameraState;
  setCamera: (c: CameraState) => void;
  resetCamera: () => void;
}

// ─── Viewer Slice ───
interface ViewerSlice {
  expanded: boolean;
  currentModelId: string | null;
  loadingStage: LoadingStage;
  loadProgress: number;
  setExpanded: (v: boolean) => void;
  setCurrentModelId: (id: string | null) => void;
  setLoadingStage: (s: LoadingStage) => void;
  setLoadProgress: (p: number) => void;
}

export type ShowcaseStore = EngineSlice & TemplateSlice & CameraSlice & ViewerSlice;

const defaultCamera: CameraState = { position: [0, 0, 5], target: [0, 0, 0], zoom: 1 };

const defaultTemplate: TemplateState = {
  lighting: 'studio',
  background: 'gradient-blue',
  camera: 'orbit',
};

export const useShowcaseStore = create<ShowcaseStore>((set) => ({
  // Engine
  engineType: 'spark',
  engineStatus: 'idle',
  deviceTier: 'medium',
  fps: 0,
  setEngineType: (t) => set({ engineType: t }),
  setEngineStatus: (s) => set({ engineStatus: s }),
  setDeviceTier: (t) => set({ deviceTier: t }),
  setFps: (v) => set({ fps: v }),

  // Template
  template: defaultTemplate,
  setLighting: (p) => set((s) => ({ template: { ...s.template, lighting: p } })),
  setBackground: (p) => set((s) => ({ template: { ...s.template, background: p } })),
  setCameraPreset: (p) => set((s) => ({ template: { ...s.template, camera: p } })),
  setTemplate: (t) => set((s) => ({ template: { ...s.template, ...t } })),

  // Camera
  camera: defaultCamera,
  setCamera: (c) => set({ camera: c }),
  resetCamera: () => set({ camera: defaultCamera }),

  // Viewer
  expanded: false,
  currentModelId: null,
  loadingStage: 'idle',
  loadProgress: 0,
  setExpanded: (v) => set({ expanded: v }),
  setCurrentModelId: (id) => set({ currentModelId: id }),
  setLoadingStage: (s) => set({ loadingStage: s }),
  setLoadProgress: (p) => set({ loadProgress: p }),
}));
