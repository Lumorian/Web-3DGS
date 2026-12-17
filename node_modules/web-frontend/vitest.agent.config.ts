import { defineConfig } from 'vitest/config';

/**
 * 仅用于 agent 核心层（命令总线 / LLM / Agent）的纯 Node 单测，
 * 不加载 jsdom 与 @testing-library/jest-dom，避免无关节目依赖。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/agent/**/*.test.ts'],
  },
});
