# Web3D 模型格式转换微服务（splat-transform）
# 基础镜像与离线交付包中的 node-current-alpine.tar 对应
FROM node:current-alpine

WORKDIR /app

# alpine 基础镜像默认无 curl，健康检查的 curl 需要它
RUN apk add --no-cache curl

# 先拷贝依赖清单，利用层缓存
COPY package.json package-lock.json ./
RUN npm install --omit=dev --registry https://registry.npmmirror.com

# 拷贝源码
COPY src ./src

# 与后端共享的工作目录（转换的临时/中间文件都落在 /app/uploads、/app/models）
# 这些路径通过 compose 的 bind mount 与 web3d-backend 容器保持一致
ENV PORT=3001
EXPOSE 3001

CMD ["node", "src/index.js"]
