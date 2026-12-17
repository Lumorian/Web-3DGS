import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages 部署需要设置 base 路径
  base: process.env.NODE_ENV === 'production' ? '/web3D/' : '/',
  // 🔴 把 Vite 预构建缓存从默认的 node_modules/.vite 重定向到专属目录。
  //   原因：原路径 src/web-frontend/node_modules/.vite 会被误判为「子目录依赖」，
  //   实际只是 Vite 运行缓存（非 npm 依赖，根 node_modules 已 hoist 全部依赖）。
  //   重定向到 .vite-cache（不在 node_modules 下）后，目录名清晰表达「缓存」语义，
  //   且已在根 .gitignore 忽略，彻底避免再生时被误判为依赖目录。
  cacheDir: '.vite-cache',

  // ★ es2020 确保 WebGL2 / WASM / BigInt 兼容
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // ★ manualChunks 用函数形式（兼容 Vite 6 + rolldown）
        manualChunks(id: string): string {
          if (id.includes('/showcase/')) return 'showcase';
          if (id.includes('/sparkjsdev/spark')) return 'spark-engine';
          if (id.includes('/manycore/aholo-viewer')) return 'aholo-engine';
          return '';
        },
      },
    },
  },
  plugins: [
    react(),
  ],
  // ★ dev 预构建：把巨依赖一次性编译成单 chunk，大幅缩短首屏模块解析时间。
  // 仅影响 dev 启动速度，不改动运行期渲染逻辑（模型/引擎走 getEngineBase 直连 :8000）。
  optimizeDeps: {
    include: [
      'three',
      'threepipe',
      '@react-three/fiber',
      '@react-three/drei',
      'playcanvas',
      '@playcanvas/splat-transform',
    ],
    // 排除本地源码分包（spark/aholo 是 manualChunks 路径分包，非 npm 包，预构建无效）
    exclude: ['@showcase/sparkjsdev/spark', '@manycore/aholo-viewer'],
  },
  resolve: {
    dedupe: ['three'],
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@/showcase': path.resolve(__dirname, './src/showcase'),
      '@/admin': path.resolve(__dirname, './src/admin'),
      '@/admin/core': path.resolve(__dirname, './src/admin/core'),
      '@/admin/shared': path.resolve(__dirname, './src/admin/shared'),
      '@/admin/modules': path.resolve(__dirname, './src/admin/modules'),
      // ★ 优先匹配 three/addons/* 再匹配 three，避免别名覆盖 package.json exports 映射
      // ★ Monorepo: 依赖已 hoist 到根 node_modules，alias 指向根（../.. = web3D/）
      'three/addons': path.resolve(__dirname, '../../node_modules/three/examples/jsm'),
      // ★ 强制所有包解析到同一个 three 实例，防止 threepipe/@react-three/drei 各引入一份
      'three': path.resolve(__dirname, '../../node_modules/three'),
      // threepipe dist 版本自带 three.js 依赖，避免与项目 three@0.180 冲突
      'threepipe': path.resolve(__dirname, '../../node_modules/threepipe/dist/index.mjs'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // ★ host: true 允许同一局域网手机访问开发服务器（如 http://192.168.1.4:5173）
    host: true,
    proxy: {
      // 代理API请求到后端
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      // 代理静态文件到后端
      // ★ 例外：
      //   - /app/streamed-sog/ 由 React 内部路由渲染（SogLabView 网格布局），
      //   - /app/supersplat/ 由 React 内部路由渲染（SplatEditorPage 模型库编辑器），
      //   刷新时都不能被代理到后端独立全屏静态页。bypass 让 Vite SPA fallback 接管。
      //   ★ 注意：仅 bypass 顶层 /app/supersplat（编辑器容器路由），
      //     其余 /app/supersplat/ 下面的子资源仍走代理（后端静态引擎本体）。
      '/app': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        bypass(req) {
          const url = req.url || '';
          // 顶层编辑器容器路由（不带后缀子路径）：交给 React SPA 渲染 SplatEditorPage
          // 例如 /app/supersplat、/app/supersplat/、?load=... 等查询参数
          if (url.startsWith('/app/streamed-sog')) {
            return '/';
          }
          if (url === '/app/supersplat' || url === '/app/supersplat/' ||
              url.startsWith('/app/supersplat?')) {
            return '/';
          }
          // 其余 /app/supersplat/... 子资源（index.html/index.js 等）继续代理到后端
          return undefined;
        },
      },
      // 代理生成模型文件到后端
      '/generation-models': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      // 代理静态模型文件（根目录 models/）到后端
      '/static-models': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      // 代理 SuperSplat 下载模型文件到后端
      '/supersplat-models': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      // ★ 代理 /models/ 到后端的 /static-models/（兼容旧路径 + 兜底）
      '/models': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/models/, '/static-models'),
      },
      // ★ 代理 /static/ 到后端（previews 缩略图等静态资源）
      '/static': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
