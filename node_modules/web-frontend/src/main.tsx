import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyServerEndpoint } from './utils/apiConfig'

// 启动前先从后端动态拉取 api_base_url（后台设置的访问地址），
// 拉取失败/探活不通过会自动回退同源代理，不影响渲染。
applyServerEndpoint().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
