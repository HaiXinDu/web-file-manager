# 网页文件管理器

基于 Node.js + Express 的轻量级网页文件管理系统，支持大文件无限制上传。

## 特性

- 拖拽上传 - 支持单个文件、多个文件、整个文件夹
- 大文件无限制 - 无文件大小和数量限制
- 文件预览 - 支持图片、视频、音频、PDF、文本
- 目录树导航 - 侧边栏可展开的目录结构
- 文件筛选 - 按类型快速筛选文件
- 批量管理 - 批量选择、删除、重命名
- 响应式设计 - 支持手机、平板、电脑

## 快速开始

### 安装依赖

```bash
npm install
```

### 启动服务

```bash
npm start
```

### 访问地址

- 本地访问: `http://localhost:3000`
- 局域网访问: `http://你的IP:3000`

## 配置

复制 `.env.example` 为 `.env` 并修改：

```env
# 服务器端口
PORT=3000

# 上传配置（0 = 不限制）
MAX_FILE_SIZE=0
MAX_FILES=0

# 功能开关
ENABLE_LOGGING=true
ENABLE_SANITIZATION=true
```

## 技术栈

- 后端: Node.js + Express + Multer
- 前端: 原生 HTML/CSS/JavaScript
- 部署: 支持 Windows/Linux/macOS

## License

MIT
