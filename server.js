const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const compression = require('compression');

// 加载 .env 环境变量
require('fs').existsSync('.env') && require('fs')
    .readFileSync('.env', 'utf8')
    .split('\n')
    .forEach(line => {
        const [key, ...valueParts] = line.split('=');
        if (key && valueParts.length) {
            process.env[key.trim()] = valueParts.join('=').trim();
        }
    });

const app = express();
const PORT = process.env.PORT || 3000;

// 启用压缩中间件
app.use(compression());

// CORS 支持（局域网环境可以禁用）
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    // 安全响应头
    res.header('X-Content-Type-Options', 'nosniff');
    res.header('X-Frame-Options', 'SAMEORIGIN');
    res.header('X-XSS-Protection', '1; mode=block');
    res.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// 请求 ID 中间件
app.use((req, res, next) => {
    req.id = crypto.randomBytes(8).toString('hex');
    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        logger.info('请求完成', {
            id: req.id,
            method: req.method,
            path: req.path,
            status: res.statusCode,
            duration: `${duration}ms`
        });
    });
    next();
});

// 请求体大小限制（防止内存溢出）
app.use(express.json({ limit: '1gb' }));
app.use(express.urlencoded({ limit: '1gb', extended: true }));
app.use(express.static('public'));
const UPLOAD_DIR = path.join(__dirname, 'uploads');
// 0 表示不限制文件大小（局域网优化）
const MAX_FILE_SIZE = process.env.MAX_FILE_SIZE ? parseInt(process.env.MAX_FILE_SIZE) : 0;
const MAX_FILES = process.env.MAX_FILES ? parseInt(process.env.MAX_FILES) : 0;

// 配置
const config = {
    maxFileSize: MAX_FILE_SIZE,
    maxFiles: MAX_FILES,
    noFileSizeLimit: MAX_FILE_SIZE === 0,
    allowedExtensions: [], // 空表示允许所有类型
    blockedExtensions: ['.exe', '.bat', '.cmd', '.scr', '.pif', '.com', '.sh', '.ps1'],
    allowedMimeTypes: [
        'image/*',
        'video/*',
        'audio/*',
        'application/pdf',
        'application/zip',
        'application/x-rar-compressed',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/*'
    ],
    enableLogging: true,
    enableSanitization: true,
    cacheFolderSize: true, // 是否缓存文件夹大小
    cacheTTL: 60000, // 缓存有效期（毫秒）
    // 局域网大文件优化配置
    highPerformanceMode: true
};

// 文件夹大小缓存
const folderSizeCache = new Map();

// 访问统计
const accessStats = new Map();

// 清理过期缓存
setInterval(() => {
    const now = Date.now();
    for (const [key, value] of folderSizeCache.entries()) {
        if (now - value.timestamp > config.cacheTTL) {
            folderSizeCache.delete(key);
        }
    }
}, config.cacheTTL);

// 日志工具
const logger = {
    info: (message, data = null) => {
        if (config.enableLogging) {
            console.log(`[INFO] ${new Date().toISOString()} - ${message}`, data || '');
        }
    },
    error: (message, error = null) => {
        if (config.enableLogging) {
            console.error(`[ERROR] ${new Date().toISOString()} - ${message}`, error || '');
        }
    },
    debug: (message, data = null) => {
        if (config.enableLogging) {
            console.log(`[DEBUG] ${new Date().toISOString()} - ${message}`, data || '');
        }
    }
};

// 确保上传目录存在
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    logger.info('创建上传目录', { path: UPLOAD_DIR });
}

// 获取本机IP
function getLocalIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const interface of interfaces[name]) {
            if (interface.family === 'IPv4' && !interface.internal) {
                return interface.address;
            }
        }
    }
    return 'localhost';
}

// 文件名清理
function sanitizeFilename(filename) {
    if (!config.enableSanitization) return filename;

    const ext = path.extname(filename);
    const name = path.basename(filename, ext);

    // 移除或替换危险字符
    const cleanName = name
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') // 移除控制字符和危险符号
        .replace(/\s+/g, '_')
        .replace(/^\.+/, '_') // 移除开头的点
        .substring(0, 50); // 限制长度

    // 防止文件名为空
    if (!cleanName) {
        return 'unnamed' + ext;
    }

    return cleanName + ext;
}

// 验证文件
function validateFile(file) {
    const ext = path.extname(file.originalname).toLowerCase();
    
    // 检查是否为禁止的文件类型
    if (config.blockedExtensions.includes(ext)) {
        throw new Error(`文件类型 ${ext} 不被允许上传`);
    }
    
    // 检查文件大小（仅在设置了限制时检查）
    if (!config.noFileSizeLimit && config.maxFileSize > 0 && file.size > config.maxFileSize) {
        throw new Error(`文件 ${file.originalname} 太大，最大允许 ${config.maxFileSize / 1024 / 1024}MB`);
    }
    
    return true;
}

// 生成唯一文件夹名
function generateUniqueFolderName(customName = null) {
    if (customName && customName.trim()) {
        return sanitizeFilename(customName.trim());
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const hash = crypto.randomBytes(4).toString('hex');
    return `upload-${timestamp}-${hash}`;
}

// 配置multer存储
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        try {
            // 只在第一个文件时设置会话目录
            if (!req.sessionDir) {
                const { targetFolder, customFolderName } = req.body;
                let sessionDir, folderType, timestamp;
                
                if (targetFolder && fs.existsSync(path.join(UPLOAD_DIR, targetFolder))) {
                    // 上传到现有文件夹
                    sessionDir = path.join(UPLOAD_DIR, targetFolder);
                    timestamp = targetFolder;
                    folderType = 'existing';
                    logger.info('使用现有文件夹', { folder: targetFolder });
                } else {
                    // 创建新文件夹
                    timestamp = generateUniqueFolderName(customFolderName);
                    sessionDir = path.join(UPLOAD_DIR, timestamp);
                    folderType = customFolderName ? 'custom' : 'auto';
                    logger.info('创建新文件夹', { 
                        name: timestamp, 
                        type: folderType,
                        custom: customFolderName 
                    });
                }
                
                // 确保会话目录存在
                if (!fs.existsSync(sessionDir)) {
                    fs.mkdirSync(sessionDir, { recursive: true });
                }
                
                req.sessionDir = sessionDir;
                req.timestamp = timestamp;
                req.folderType = folderType;
            }
            
            // 处理文件的目标目录
            const originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
            let targetDir = req.sessionDir;
            
            // 优先使用 webkitRelativePath
            if (file.webkitRelativePath && file.webkitRelativePath !== '') {
                const relativePath = file.webkitRelativePath.replace(/\\/g, '/');
                if (relativePath.includes('/')) {
                    const pathOnly = relativePath.substring(0, relativePath.lastIndexOf('/'));
                    targetDir = path.join(req.sessionDir, pathOnly);
                }
                logger.debug('使用 webkitRelativePath', { 
                    original: file.webkitRelativePath,
                    target: targetDir 
                });
            } else if (originalname.includes('/') || originalname.includes('\\')) {
                const normalizedPath = originalname.replace(/\\/g, '/');
                if (normalizedPath.includes('/')) {
                    const pathOnly = normalizedPath.substring(0, normalizedPath.lastIndexOf('/'));
                    targetDir = path.join(req.sessionDir, pathOnly);
                }
                logger.debug('使用原始文件名路径', { 
                    original: originalname,
                    target: targetDir 
                });
            }
            
            // 确保目标目录存在
            if (!fs.existsSync(targetDir)) {
                fs.mkdirSync(targetDir, { recursive: true });
                logger.debug('创建目录', { path: targetDir });
            }
            
            cb(null, targetDir);
        } catch (error) {
            logger.error('设置目标目录失败', error);
            cb(error);
        }
    },
    filename: function (req, file, cb) {
        try {
            let originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
            
            // 提取文件名
            if (file.webkitRelativePath && file.webkitRelativePath !== '') {
                const filePath = file.webkitRelativePath.replace(/\\/g, '/');
                originalname = path.basename(filePath);
            } else if (originalname.includes('/') || originalname.includes('\\')) {
                const normalizedPath = originalname.replace(/\\/g, '/');
                originalname = path.basename(normalizedPath);
            }
            
            // 清理文件名
            const cleanName = sanitizeFilename(originalname);
            logger.debug('保存文件', { original: originalname, cleaned: cleanName });
            
            cb(null, cleanName);
        } catch (error) {
            logger.error('设置文件名失败', error);
            cb(error);
        }
    }
});

// 文件过滤器
const fileFilter = (req, file, cb) => {
    try {
        validateFile(file);
        cb(null, true);
    } catch (error) {
        logger.error('文件验证失败', { filename: file.originalname, error: error.message });
        cb(error, false);
    }
};

const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: config.noFileSizeLimit ? undefined : config.maxFileSize,
        files: config.noFileSizeLimit ? undefined : config.maxFiles
    }
});

// 错误处理中间件
const errorHandler = (err, req, res, next) => {
    logger.error('请求处理错误', err);
    
    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: '文件太大' });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(413).json({ error: '文件数量太多' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ error: '意外的文件字段' });
    }
    
    res.status(500).json({ error: '服务器内部错误' });
};

// 路由
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'), {
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7天缓存
    });
});

// 静态文件服务带缓存
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '7d',
    etag: true,
    lastModified: true
}));

// 上传文件
app.post('/api/upload', upload.array('files'), (req, res) => {
    try {
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: '没有选择文件' });
        }

        const uploadedFiles = req.files.map(file => ({
            originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
            savedName: file.filename,
            size: file.size,
            mimetype: file.mimetype,
            relativePath: file.originalname.includes('/') ? 
                file.originalname.substring(0, file.originalname.lastIndexOf('/')) : null
        }));

        // 记录每个文件的上传大小
        uploadedFiles.forEach(file => {
            logger.info('文件上传详情', { 
                name: file.originalName, 
                size: file.size, 
                mimetype: file.mimetype 
            });
        });

        const totalSize = uploadedFiles.reduce((sum, file) => sum + file.size, 0);
        const actionMap = {
            'existing': '上传到现有文件夹',
            'custom': '创建自定义文件夹并上传',
            'auto': '创建自动文件夹并上传'
        };
        
        const response = {
            success: true, 
            uploaded: uploadedFiles,
            folder: {
                name: req.timestamp,
                path: req.timestamp,
                timestamp: req.timestamp,
                created: new Date().toISOString(),
                type: req.folderType
            },
            message: `${actionMap[req.folderType] || '上传'} ${uploadedFiles.length} 个文件到 "${req.timestamp}"`,
            action: actionMap[req.folderType] || '上传',
            totalSize,
            stats: {
                fileCount: uploadedFiles.length,
                totalSize,
                averageSize: Math.round(totalSize / uploadedFiles.length)
            }
        };
        
        logger.info('文件上传成功', {
            folder: req.timestamp,
            fileCount: uploadedFiles.length,
            totalSize,
            type: req.folderType
        });
        
        res.json(response);
    } catch (error) {
        logger.error('上传错误', error);
        res.status(500).json({ error: '上传失败: ' + error.message });
    }
});

// 获取文件列表（支持分页和搜索）
app.get('/api/files', (req, res) => {
    try {
        const { path: queryPath = '', sortBy = 'name', sortOrder = 'asc', page = 1, pageSize = 50, search = '' } = req.query;
        const currentPage = parseInt(page) || 1;
        const size = parseInt(pageSize) || 50;
        const offset = (currentPage - 1) * size;

        const currentPath = queryPath ? path.join(UPLOAD_DIR, queryPath) : UPLOAD_DIR;
        
        if (!fs.existsSync(currentPath)) {
            return res.json({ 
                files: [], 
                currentPath: queryPath,
                error: '路径不存在'
            });
        }

        const items = fs.readdirSync(currentPath);
        const files = [];
        const folders = [];

        items.forEach(item => {
            // 搜索过滤
            if (search && !item.toLowerCase().includes(search.toLowerCase())) {
                return;
            }

            try {
                const itemPath = path.join(currentPath, item);
                const stats = fs.statSync(itemPath);
                
                const itemData = {
                    name: item,
                    size: 0,
                    modified: stats.mtime,
                    created: stats.birthtime,
                    path: queryPath ? `${queryPath}/${item}` : item
                };
                
                if (stats.isDirectory()) {
                    itemData.type = 'folder';
                    // 计算文件夹大小（带缓存）
                    try {
                        const cacheKey = itemData.path;
                        let folderSize;
                        if (config.cacheFolderSize && folderSizeCache.has(cacheKey)) {
                            const cached = folderSizeCache.get(cacheKey);
                            folderSize = cached.size;
                        } else {
                            folderSize = calculateFolderSize(itemPath);
                            if (config.cacheFolderSize) {
                                folderSizeCache.set(cacheKey, {
                                    size: folderSize,
                                    timestamp: Date.now()
                                });
                            }
                        }
                        itemData.size = folderSize;
                    } catch (e) {
                        logger.debug('计算文件夹大小失败', { folder: item });
                    }
                    folders.push(itemData);
                } else {
                    itemData.type = 'file';
                    itemData.size = stats.size;
                    itemData.extension = path.extname(item).toLowerCase();
                    itemData.mime = getMimeType(item);
                    files.push(itemData);
                }
            } catch (error) {
                logger.error('处理文件项失败', { item, error: error.message });
            }
        });

        // 排序
        const sortFunctions = {
            'name': (a, b) => a.name.localeCompare(b.name),
            'size': (a, b) => a.size - b.size,
            'modified': (a, b) => new Date(a.modified) - new Date(b.modified),
            'type': (a, b) => a.type.localeCompare(b.type)
        };
        
        const sortFn = sortFunctions[sortBy] || sortFunctions.name;
        const isAsc = sortOrder === 'asc';

        folders.sort((a, b) => isAsc ? sortFn(a, b) : sortFn(b, a));
        files.sort((a, b) => isAsc ? sortFn(a, b) : sortFn(b, a));

        const allItems = [...folders, ...files];
        const totalItems = allItems.length;
        const totalPages = Math.ceil(totalItems / size);

        // 分页
        const paginatedItems = allItems.slice(offset, offset + size);

        const totalSize = files.reduce((sum, file) => sum + file.size, 0);
        const folderSize = folders.reduce((sum, folder) => sum + folder.size, 0);

        res.json({
            files: paginatedItems,
            currentPath: queryPath,
            parentPath: queryPath ? queryPath.split('/').slice(0, -1).join('/') : null,
            stats: {
                totalFiles: files.length,
                totalFolders: folders.length,
                totalSize,
                folderSize,
                grandTotal: totalSize + folderSize
            },
            pagination: {
                currentPage,
                pageSize: size,
                totalItems,
                totalPages,
                hasNext: currentPage < totalPages,
                hasPrev: currentPage > 1
            },
            sorting: { sortBy, sortOrder },
            search: search || null
        });
    } catch (error) {
        logger.error('获取文件列表错误', error);
        res.status(500).json({ error: '获取文件列表失败: ' + error.message });
    }
});

// 下载文件
app.get('/api/download/:filename', (req, res) => {
    try {
        const filename = decodeURIComponent(req.params.filename);
        const { path: filePath = '' } = req.query;
        const fullPath = filePath ? path.join(UPLOAD_DIR, filePath, filename) : path.join(UPLOAD_DIR, filename);
        
        // 安全检查：确保路径在上传目录内
        if (!fullPath.startsWith(UPLOAD_DIR)) {
            return res.status(403).json({ error: '非法路径' });
        }
        
        if (!fs.existsSync(fullPath)) {
            return res.status(404).json({ error: '文件不存在' });
        }

        const stats = fs.statSync(fullPath);
        if (stats.isDirectory()) {
            return res.status(400).json({ error: '不能下载目录' });
        }

        // 获取文件的 MIME 类型
        const ext = path.extname(filename).toLowerCase();
        const mimeType = getMimeType(filename);

        logger.info('文件下载', { file: filename, path: filePath, size: stats.size, mime: mimeType });

        // 更新访问统计
        const accessKey = filePath ? `${filePath}/${filename}` : filename;
        if (accessStats.has(accessKey)) {
            accessStats.get(accessKey).downloadCount++;
            accessStats.get(accessKey).lastAccess = new Date().toISOString();
        } else {
            accessStats.set(accessKey, {
                path: accessKey,
                type: 'file',
                downloadCount: 1,
                previewCount: 0,
                lastAccess: new Date().toISOString()
            });
        }
        
        // 使用正确的 MIME 类型，确保图片不会被浏览器处理
        // 对于图片类型，使用对应的 MIME 类型
        // 对于其他文件，使用 application/octet-stream 强制下载
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', stats.size);
        // 禁用浏览器缓存，确保下载的是最新文件
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        
        const fileStream = fs.createReadStream(fullPath);
        
        fileStream.on('data', (chunk) => {
            // 记录传输的数据块大小（用于调试）
            if (!res._downloadBytes) {
                res._downloadBytes = 0;
            }
            res._downloadBytes += chunk.length;
        });
        
        fileStream.on('end', () => {
            logger.info('文件下载完成', { file: filename, bytesTransferred: res._downloadBytes || stats.size });
        });
        
        fileStream.pipe(res);
        
        fileStream.on('error', (err) => {
            logger.error('文件流错误', err);
            if (!res.headersSent) {
                res.status(500).json({ error: '下载失败' });
            }
        });
        
        res.on('close', () => {
            fileStream.destroy();
        });
    } catch (error) {
        logger.error('下载异常', error);
        if (!res.headersSent) {
            res.status(500).json({ error: '下载异常: ' + error.message });
        }
    }
});

// 批量删除文件/文件夹
app.delete('/api/delete', (req, res) => {
    try {
        const { paths } = req.body; // 支持批量删除

        if (!paths || paths.length === 0) {
            return res.status(400).json({ error: '路径不能为空' });
        }

        const deletedItems = [];
        const failedItems = [];

        for (const deletePath of paths) {
            const fullPath = path.join(UPLOAD_DIR, deletePath);

            // 安全检查
            if (!fullPath.startsWith(UPLOAD_DIR)) {
                failedItems.push({ path: deletePath, error: '非法路径' });
                continue;
            }

            if (!fs.existsSync(fullPath)) {
                failedItems.push({ path: deletePath, error: '文件或文件夹不存在' });
                continue;
            }

            try {
                const stats = fs.statSync(fullPath);
                if (stats.isDirectory()) {
                    fs.rmSync(fullPath, { recursive: true, force: true });
                    deletedItems.push({ path: deletePath, type: 'folder' });
                } else {
                    fs.unlinkSync(fullPath);
                    deletedItems.push({ path: deletePath, type: 'file' });
                }
            } catch (error) {
                failedItems.push({ path: deletePath, error: error.message });
            }
        }

        logger.info('批量删除完成', {
            deleted: deletedItems.length,
            failed: failedItems.length
        });

        res.json({
            success: true,
            message: `删除了 ${deletedItems.length} 项${failedItems.length > 0 ? `，失败 ${failedItems.length} 项` : ''}`,
            deleted: deletedItems,
            failed: failedItems
        });
    } catch (error) {
        logger.error('批量删除失败', error);
        res.status(500).json({ error: '删除失败: ' + error.message });
    }
});

// 文件预览接口
app.get('/api/preview/:filename(*)', (req, res) => {
    try {
        const filePath = req.params[0] || '';
        const fullPath = path.join(UPLOAD_DIR, filePath);

        // 安全检查
        if (!fullPath.startsWith(UPLOAD_DIR)) {
            return res.status(403).json({ error: '非法路径' });
        }

        if (!fs.existsSync(fullPath)) {
            return res.status(404).json({ error: '文件不存在' });
        }

        const stats = fs.statSync(fullPath);
        if (stats.isDirectory()) {
            return res.status(400).json({ error: '不能预览目录' });
        }

        const mimeType = getMimeType(path.basename(filePath));

        logger.info('文件预览', { path: filePath, mime: mimeType });

        // 更新访问统计
        if (accessStats.has(filePath)) {
            accessStats.get(filePath).previewCount++;
            accessStats.get(filePath).lastAccess = new Date().toISOString();
        } else {
            accessStats.set(filePath, {
                path: filePath,
                type: 'file',
                downloadCount: 0,
                previewCount: 1,
                lastAccess: new Date().toISOString()
            });
        }

        // 设置响应头（允许内联显示）
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'public, max-age=3600');

        const fileStream = fs.createReadStream(fullPath);
        fileStream.pipe(res);

        fileStream.on('error', (err) => {
            logger.error('文件流错误', err);
            if (!res.headersSent) {
                res.status(500).json({ error: '预览失败' });
            }
        });

        res.on('close', () => {
            fileStream.destroy();
        });
    } catch (error) {
        logger.error('文件预览异常', error);
        if (!res.headersSent) {
            res.status(500).json({ error: '预览失败: ' + error.message });
        }
    }
});

// 原始下载接口（绕过所有处理，直接传输二进制）
app.get('/api/raw/:filename(*)', (req, res) => {
    try {
        const filePath = req.params[0] || '';
        const fullPath = path.join(UPLOAD_DIR, filePath);
        
        // 安全检查
        if (!fullPath.startsWith(UPLOAD_DIR)) {
            return res.status(403).json({ error: '非法路径' });
        }
        
        if (!fs.existsSync(fullPath)) {
            return res.status(404).json({ error: '文件不存在' });
        }

        const stats = fs.statSync(fullPath);
        if (stats.isDirectory()) {
            return res.status(400).json({ error: '不能下载目录' });
        }

        logger.info('原始文件下载', { path: filePath, size: stats.size });

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(path.basename(filePath))}"`);
        res.setHeader('Content-Length', stats.size);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');

        const fileStream = fs.createReadStream(fullPath);
        fileStream.pipe(res);

        fileStream.on('error', (err) => {
            logger.error('原始文件流错误', err);
            if (!res.headersSent) {
                res.status(500).json({ error: '下载失败' });
            }
        });

        res.on('close', () => {
            fileStream.destroy();
        });

        logger.info('原始文件下载完成', { size: stats.size });
    } catch (error) {
        logger.error('原始文件下载异常', error);
        if (!res.headersSent) {
            res.status(500).json({ error: '下载失败: ' + error.message });
        }
    }
});

// 获取文件详细信息（用于调试）
app.get('/api/fileinfo', (req, res) => {
    try {
        const { path: filePath = '' } = req.query;
        const currentPath = filePath ? path.join(UPLOAD_DIR, filePath) : UPLOAD_DIR;
        
        if (!fs.existsSync(currentPath)) {
            return res.status(404).json({ error: '路径不存在' });
        }

        const stats = fs.statSync(currentPath);
        
        res.json({
            path: filePath || '/',
            fullPath: currentPath,
            size: stats.size,
            isDirectory: stats.isDirectory(),
            created: stats.birthtime,
            modified: stats.mtime,
            serverSize: stats.size
        });
    } catch (error) {
        logger.error('获取文件信息失败', error);
        res.status(500).json({ error: '获取文件信息失败: ' + error.message });
    }
});

// 访问统计接口
app.get('/api/stats', (req, res) => {
    try {
        const stats = Array.from(accessStats.values())
            .sort((a, b) => b.downloadCount + b.previewCount - (a.downloadCount + a.previewCount))
            .slice(0, 100); // 只返回前100个最常访问的文件

        const totalAccess = Array.from(accessStats.values())
            .reduce((sum, item) => sum + item.downloadCount + item.previewCount, 0);

        res.json({
            totalAccess,
            topFiles: stats,
            totalFiles: accessStats.size
        });
    } catch (error) {
        logger.error('获取访问统计失败', error);
        res.status(500).json({ error: '获取统计失败: ' + error.message });
    }
});

// 健康检查接口
app.get('/api/health', (req, res) => {
    const uptime = process.uptime();
    const memUsage = process.memoryUsage();
    const storageStats = getStorageStats();

    res.json({
        status: 'healthy',
        uptime: Math.floor(uptime),
            memory: {
                heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024) + ' MB',
                heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024) + ' MB',
                rss: Math.round(memUsage.rss / 1024 / 1024) + ' MB'
            },
            storage: {
                totalSize: formatBytes(storageStats.totalSize),
                uploadDir: storageStats.path
            }
    });
});

// 服务器信息
app.get('/api/info', (req, res) => {
    try {
        const stats = getStorageStats();
        res.json({
            version: '2.0.0',
            nodeVersion: process.version,
            platform: os.platform(),
            arch: os.arch(),
            uptime: process.uptime(),
            memory: process.memoryUsage(),
            uploadDir: UPLOAD_DIR,
            storage: stats,
            config: {
                maxFileSize: config.maxFileSize,
                maxFiles: config.maxFiles,
                blockedExtensions: config.blockedExtensions
            }
        });
    } catch (error) {
        logger.error('获取服务器信息失败', error);
        res.status(500).json({ error: '获取服务器信息失败' });
    }
});

// 辅助函数
function calculateFolderSize(folderPath, maxDepth = 10, currentDepth = 0) {
    if (currentDepth >= maxDepth) {
        return 0;
    }

    let totalSize = 0;
    try {
        const items = fs.readdirSync(folderPath);
        for (const item of items) {
            const itemPath = path.join(folderPath, item);
            try {
                const stats = fs.statSync(itemPath);
                if (stats.isDirectory()) {
                    totalSize += calculateFolderSize(itemPath, maxDepth, currentDepth + 1);
                } else {
                    totalSize += stats.size;
                }
            } catch (e) {
                continue;
            }
        }
    } catch (error) {
        logger.debug('计算文件夹大小时出错', { path: folderPath, error: error.message });
    }
    return totalSize;
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
}

function getMimeType(filename) {
    const ext = path.extname(filename).toLowerCase();
    const mimeTypes = {
        '.txt': 'text/plain',
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'application/javascript',
        '.json': 'application/json',
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.mp4': 'video/mp4',
        '.mp3': 'audio/mpeg',
        '.zip': 'application/zip',
        '.rar': 'application/x-rar-compressed'
    };
    return mimeTypes[ext] || 'application/octet-stream';
}

function getStorageStats() {
    try {
        const stats = fs.statSync(UPLOAD_DIR);
        const totalSize = calculateFolderSize(UPLOAD_DIR);
        return {
            path: UPLOAD_DIR,
            totalSize,
            created: stats.birthtime,
            modified: stats.mtime
        };
    } catch (error) {
        logger.error('获取存储统计失败', error);
        return {
            path: UPLOAD_DIR,
            totalSize: 0,
            error: error.message
        };
    }
}

// 错误处理中间件（必须在所有路由之后注册）
app.use(errorHandler);

// 启动服务器
app.listen(PORT, '0.0.0.0', () => {
    const localIP = getLocalIP();
    logger.info('服务器启动成功', {
        port: PORT,
        localIP,
        uploadDir: UPLOAD_DIR,
        nodeVersion: process.version
    });
    
    console.log('='.repeat(60));
    console.log('🚀 局域网网盘 v2.0.0');
    console.log('='.repeat(60));
    console.log(`📱 本地访问: http://localhost:${PORT}`);
    console.log(`🌐 局域网访问: http://${localIP}:${PORT}`);
    console.log(`📁 上传目录: ${UPLOAD_DIR}`);
    console.log(`💾 最大文件大小: ${config.noFileSizeLimit ? '无限制' : config.maxFileSize / 1024 / 1024 + 'MB'}`);
    console.log(`📊 最大文件数量: ${config.maxFiles || '无限制'}`);
    console.log('='.repeat(60));
});

// 优雅关闭
process.on('SIGTERM', () => {
    logger.info('收到 SIGTERM 信号，正在关闭服务器');
    process.exit(0);
});

process.on('SIGINT', () => {
    logger.info('收到 SIGINT 信号，正在关闭服务器');
    process.exit(0);
});

// 未捕获异常处理
process.on('uncaughtException', (err) => {
    logger.error('未捕获的异常', err);
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('未处理的 Promise 拒绝', { reason, promise });
});