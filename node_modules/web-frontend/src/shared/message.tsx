import { message as staticMessage } from 'antd';
import type { MessageInstance } from 'antd/es/message/interface';

/**
 * 全局 message 实例
 * 默认使用 antd 静态 message（兼容旧代码，无 context 消费）
 * 在 App 根组件内调用 setGlobalMessage(App.useApp().message) 升级为支持 context 的实例
 */
let globalMessage: MessageInstance = staticMessage;

export function setGlobalMessage(instance: MessageInstance) {
  globalMessage = instance;
}

export const message: MessageInstance = new Proxy({} as MessageInstance, {
  get(_target, prop) {
    return (globalMessage as any)[prop];
  },
});
