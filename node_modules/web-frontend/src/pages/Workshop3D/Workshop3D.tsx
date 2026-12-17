/**
 * 3D车间监测系统 - 360°全景背景版
 * 智能车间3D可视化展示，支持360°全景图背景
 */

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import './Workshop3D.css';

// 3D车间Props
interface Workshop3DProps {
  panoramaUrl?: string; // 全景图URL（可选，默认使用本地workshop.png）
}

function Workshop3D({ panoramaUrl }: Workshop3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const panoramaUrlRef = useRef(panoramaUrl); // 保存panoramaUrl的引用

  useEffect(() => {
    // 更新ref
    panoramaUrlRef.current = panoramaUrl;
    
    // 防止重复初始化
    if (containerRef.current?.dataset.initialized === 'true') {
      console.log('⚠️ 3D车间场景已初始化，跳过重复创建');
      return;
    }
    
    // 动态加载Three.js和相关库
    const loadThreeJS = async () => {
      // 先加载TWEEN脚本到全局
      if (!(window as any).TWEEN) {
        const tweenScript = document.createElement('script');
        tweenScript.src = 'https://unpkg.com/@tweenjs/tween.js@23.1.1/dist/tween.umd.js';
        document.head.appendChild(tweenScript);
        await new Promise(resolve => {
          tweenScript.onload = resolve;
        });
      }

      // ★ [fix] 不再创建 import map（Vite dev server 会自动管理模块解析）
      // 使用项目的 three.js 模块直接动态导入
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      // 不再使用CSS2DRenderer，改用CanvasTexture Sprite
      
      // 使用全局TWEEN
      const TWEEN = (window as any).TWEEN;

      if (!containerRef.current) return;

      // 获取容器实际尺寸
      const containerWidth = containerRef.current.clientWidth || window.innerWidth;
      const containerHeight = containerRef.current.clientHeight || window.innerHeight;

      // --- 初始化场景、相机、渲染器 ---
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0a1a2e); // fallback背景色
      scene.fog = new THREE.FogExp2(0x1a2a3a, 0.003); // 雾效调淡

      const camera = new THREE.PerspectiveCamera(45, containerWidth / containerHeight, 0.1, 1000);
      camera.position.set(7, 4, 9);

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(containerWidth, containerHeight);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setPixelRatio(window.devicePixelRatio);
      containerRef.current.appendChild(renderer.domElement);

      // ==================== 360°全景天空球 ====================
      const skySphereRadius = 35;
      const skySphereGeo = new THREE.SphereGeometry(skySphereRadius, 64, 64);
      const skySphereMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      });
      const skySphere = new THREE.Mesh(skySphereGeo, skySphereMat);
      skySphere.renderOrder = -10;
      skySphere.name = 'PanoramaSkySphere';
      scene.add(skySphere);

      // 加载全景图纹理
      function loadPanoramaTexture(url: string): Promise<THREE.Texture> {
        const loader = new THREE.TextureLoader();
        loader.crossOrigin = 'anonymous';

        return new Promise((resolve, reject) => {
          loader.load(
            url,
            (texture) => {
              // ★ [fix] 全景图必须使用 EquirectangularReflectionMapping 才能正确显示
              texture.mapping = THREE.EquirectangularReflectionMapping;
              texture.wrapS = THREE.RepeatWrapping;  // 全景图水平方向需要环绕
              texture.wrapT = THREE.ClampToEdgeWrapping;
              texture.minFilter = THREE.LinearMipmapLinearFilter;
              texture.magFilter = THREE.LinearFilter;
              console.log('✅ 全景图加载成功:', url);
              resolve(texture);
            },
            undefined,
            (error) => {
              console.warn('⚠️ 全景图加载失败，将使用占位背景:', url, error);
              reject(error);
            }
          );
        });
      }

      // 生成占位全景图（使用Canvas）
      function generatePlaceholderPanorama(): HTMLCanvasElement {
        const width = 1024;
        const height = 512;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d')!;

        // 天空渐变
        const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
        skyGrad.addColorStop(0, '#1a3a5c');
        skyGrad.addColorStop(0.5, '#2d5a87');
        skyGrad.addColorStop(1, '#1a4a6e');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, width, height);

        // 太阳光晕
        const sunGrad = ctx.createRadialGradient(width * 0.2, height * 0.2, 0, width * 0.2, height * 0.2, width * 0.4);
        sunGrad.addColorStop(0, 'rgba(255,240,220,0.9)');
        sunGrad.addColorStop(0.3, 'rgba(255,200,150,0.4)');
        sunGrad.addColorStop(0.7, 'rgba(255,150,100,0.05)');
        sunGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sunGrad;
        ctx.fillRect(0, 0, width * 0.4, height * 0.5);

        // 云朵
        ctx.fillStyle = 'rgba(255,255,255,0.15)';
        for (let cx = 0; cx < width; cx += 150) {
          const cloudY = height * 0.12 + Math.sin(cx * 0.005) * height * 0.15;
          ctx.beginPath();
          ctx.ellipse(cx, cloudY, 60 + Math.random() * 40, 15 + Math.random() * 12, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        return canvas;
      }

      // 应用全景纹理
      function applyPanoramaTexture(texture: THREE.Texture) {
        skySphereMat.map = texture;
        skySphereMat.color.set(0xffffff);
        skySphereMat.needsUpdate = true;
      }

      // 初始化全景图
      async function initPanorama() {
        // 默认使用本地全景图 workshop.png
        const imageUrl = panoramaUrlRef.current || '/models/panoramas/workshop.png';
        
        if (imageUrl && imageUrl.trim() !== '') {
          // 用户提供了全景图URL或使用默认本地全景图
          try {
            const texture = await loadPanoramaTexture(imageUrl);
            applyPanoramaTexture(texture);
            console.log('✅ 全景图已加载:', imageUrl);
          } catch (e) {
            // 加载失败，使用占位图
            const placeholderCanvas = generatePlaceholderPanorama();
            const texture = new THREE.CanvasTexture(placeholderCanvas);
            texture.mapping = THREE.EquirectangularReflectionMapping;
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = THREE.ClampToEdgeWrapping;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.magFilter = THREE.LinearFilter;
            texture.needsUpdate = true;
            applyPanoramaTexture(texture);
            console.log('ℹ️ 全景图加载失败，使用占位全景图');
          }
        } else {
          // 使用占位全景图
          const placeholderCanvas = generatePlaceholderPanorama();
          const texture = new THREE.CanvasTexture(placeholderCanvas);
          texture.mapping = THREE.EquirectangularReflectionMapping;
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.ClampToEdgeWrapping;
          texture.minFilter = THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          texture.needsUpdate = true;
          applyPanoramaTexture(texture);
          console.log('ℹ️ 使用占位全景图');
        }
      }

      initPanorama();
      // ==================== 全景图配置结束 ====================

      // 轨道控制
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.rotateSpeed = 1.2;
      controls.zoomSpeed = 1.2;
      controls.panSpeed = 0.8;
      controls.enableZoom = true;
      controls.enablePan = true;
      controls.target.set(0, 0.8, 0);
      controls.maxDistance = skySphereRadius * 0.7;
      controls.minDistance = 2;

      // 不再使用CSS2DRenderer，改用CanvasTexture Sprite标签
      // const labelRenderer = new CSS2DRenderer();
      // labelRenderer.setSize(containerWidth, containerHeight);
      // labelRenderer.domElement.style.position = 'absolute';
      // labelRenderer.domElement.style.top = '0px';
      // labelRenderer.domElement.style.left = '0px';
      // labelRenderer.domElement.style.pointerEvents = 'none';
      // labelRenderer.domElement.style.zIndex = '1';
      // labelRenderer.domElement.className = 'css2d-label-container';
      // containerRef.current.appendChild(labelRenderer.domElement);

      // --- 灯光系统 ---
      const ambientLight = new THREE.AmbientLight(0x404060);
      scene.add(ambientLight);

      const dirLight = new THREE.DirectionalLight(0xffffff, 1);
      dirLight.position.set(5, 10, 7);
      dirLight.castShadow = true;
      dirLight.receiveShadow = true;
      dirLight.shadow.mapSize.width = 2048;
      dirLight.shadow.mapSize.height = 2048;
      dirLight.shadow.camera.near = 0.5;
      dirLight.shadow.camera.far = 100;
      dirLight.shadow.camera.left = -20;
      dirLight.shadow.camera.right = 20;
      dirLight.shadow.camera.top = 20;
      dirLight.shadow.camera.bottom = -20;
      scene.add(dirLight);

      // --- 地面网格 ---
      const gridHelper = new THREE.GridHelper(50, 50, 0x444444, 0x222222);
      gridHelper.position.y = 0.01;
      scene.add(gridHelper);

      // --- 加载车间GLB模型 ---
      let workshopModel: THREE.Object3D | null = null;
      const gltfLoader = new GLTFLoader();
      
      try {
        const gltf = await gltfLoader.loadAsync('/models/workshop/workshop.glb');
        workshopModel = gltf.scene;
        workshopModel.scale.set(1, 1, 1);
        workshopModel.position.y = 0;
        workshopModel.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            (child as THREE.Mesh).castShadow = true;
            (child as THREE.Mesh).receiveShadow = true;
          }
        });
        scene.add(workshopModel);
        console.log('✅ 车间模型加载成功');
      } catch (error) {
        console.warn('⚠️ 车间模型加载失败:', error);
      }

      // --- 设备状态点 ---
      const statusPoints: THREE.Mesh[] = [];
      const devicePositions = [
        { x: -5, y: 2, z: -3, status: 'running' },
        { x: 3, y: 2.5, z: -2, status: 'warning' },
        { x: -2, y: 1.8, z: 4, status: 'running' },
        { x: 5, y: 2, z: 3, status: 'error' },
        { x: -4, y: 2.2, z: 2, status: 'running' },
        { x: 2, y: 1.5, z: -4, status: 'running' },
      ];

      devicePositions.forEach((pos, index) => {
        const geometry = new THREE.SphereGeometry(0.15, 16, 16);
        const color = pos.status === 'error' ? 0xff4444 : pos.status === 'warning' ? 0xffaa00 : 0x44ff44;
        const material = new THREE.MeshBasicMaterial({ color });
        const sphere = new THREE.Mesh(geometry, material);
        sphere.position.set(pos.x, pos.y, pos.z);
        sphere.name = `status-point-${index}`;
        scene.add(sphere);
        statusPoints.push(sphere);
      });

      // --- 动画循环 ---
      let animationId: number;
      let time = 0;

      function animate() {
        animationId = requestAnimationFrame(animate);
        time += 0.016;

        // 更新状态点闪烁
        statusPoints.forEach((point, i) => {
          const scale = 1 + Math.sin(time * 3 + i) * 0.2;
          point.scale.set(scale, scale, scale);
        });

        // 更新TWEEN动画
        TWEEN?.update();

        // 更新控制器
        controls.update();

        // 渲染场景
        renderer.render(scene, camera);
      }

      animate();

      // --- 窗口大小调整 ---
      function handleResize() {
        if (!containerRef.current) return;
        const newWidth = containerRef.current.clientWidth || window.innerWidth;
        const newHeight = containerRef.current.clientHeight || window.innerHeight;
        
        camera.aspect = newWidth / newHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(newWidth, newHeight);
      }

      window.addEventListener('resize', handleResize);

      // --- 标记已初始化 ---
      containerRef.current.dataset.initialized = 'true';

      // --- 清理函数 ---
      return () => {
        window.removeEventListener('resize', handleResize);
        cancelAnimationFrame(animationId);
        
        // 清理场景
        if (containerRef.current && renderer.domElement) {
          containerRef.current.removeChild(renderer.domElement);
        }
        
        // 清理Three.js资源
        renderer.dispose();
        skySphereGeo.dispose();
        skySphereMat.dispose();
        
        // 清理模型
        if (workshopModel) {
          workshopModel.traverse((child) => {
            if ((child as THREE.Mesh).geometry) {
              (child as THREE.Mesh).geometry.dispose();
            }
            // ★ [fix] 处理material可能是数组的情况
            const materials = (child as THREE.Mesh).material;
            if (Array.isArray(materials)) {
              materials.forEach(m => m.dispose?.());
            } else if (materials instanceof THREE.Material) {
              materials.dispose?.();
            }
          });
        }
        
        // 清理状态点
        statusPoints.forEach(point => {
          point.geometry.dispose();
          const mat = point.material as THREE.Material;
          mat.dispose?.();
        });
        
        console.log('🗑️ 3D车间场景已清理');
      };
    };

    loadThreeJS().catch(console.error);
  }, []);

  return (
    <div
      ref={containerRef}
      className="workshop-3d-container"
      style={{
        width: '100%',
        height: '100%',
        minHeight: '500px',
        position: 'relative',
      }}
    >
      {/* 加载提示 */}
      <div className="workshop-loading-overlay">
        <div className="loading-spinner"></div>
        <span>加载3D场景中...</span>
      </div>
      
      {/* 操作提示 */}
      <div className="workshop-controls-hint">
        <span>🖱️ 左键旋转 | 滚轮缩放 | 右键平移</span>
      </div>
    </div>
  );
}

export { Workshop3D };
export default Workshop3D;
