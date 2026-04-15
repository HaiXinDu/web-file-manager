// 全局变量和配置
const APP_CONFIG = {
    maxFileSize: 0, // 0 = 不限制
    maxFiles: 1000,
    retryAttempts: 3,
    retryDelay: 1000,
    toastDuration: 3000,
    chunkSize: 5 * 1024 * 1024 // 分片大小 5MB
};

// DOM元素
const elements = {
    uploadArea: null,
    fileInput: null,
    progressContainer: null,
    progressBar: null,
    fileList: null,
    folderInfo: null,
    folderSelect: null,
    folderNameInput: null,
    folderList: null,
    statsCard: null,
    totalFiles: null,
    totalFolders: null,
    totalSize: null,
    searchInput: null,
    bulkActions: null,
    sidebar: null,
    treeContainer: null,
    fileTypeFilter: null,
    sortOrder: null
};

// 应用状态
const appState = {
    currentPath: '',
    isUploading: false,
    uploadQueue: [],
    currentPage: 1,
    pageSize: 50,
    searchQuery: '',
    selectedItems: new Set(),
    sortBy: 'name',
    sortOrder: 'asc',
    fileTypeFilter: 'all',
    folderTree: {},
    expandedFolders: new Set(),
    stats: { totalFiles: 0, totalFolders: 0, totalSize: 0 },
    pagination: null,
    uploadList: []
};

// ========== 工具函数 ==========
const utils = {
    showToast(message, type = 'success', duration = APP_CONFIG.toastDuration) {
        const existingToast = document.querySelector('.toast');
        if (existingToast) existingToast.remove();
        
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `<span>${type === 'success' ? '✓' : type === 'error' ? '✗' : '⚠'}</span><span>${message}</span>`;
        document.body.appendChild(toast);
        
        setTimeout(() => {
            toast.classList.add('fade-out');
            setTimeout(() => toast.remove(), 300);
        }, duration);
    },

    formatFileSize(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    },

    formatTime(date) {
        const d = new Date(date);
        return d.toLocaleString('zh-CN', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit'
        });
    },

    getFileIcon(filename) {
        const ext = filename.split('.').pop()?.toLowerCase();
        const iconMap = {
            'jpg': '🖼️', 'jpeg': '🖼️', 'png': '🖼️', 'gif': '🖼️', 'svg': '🖼️', 'webp': '🖼️', 'bmp': '🖼️',
            'pdf': '📄', 'doc': '📝', 'docx': '📝', 'txt': '📃', 'md': '📋', 'ppt': '📊', 'pptx': '📊',
            'xls': '📊', 'xlsx': '📊', 'csv': '📊',
            'js': '📜', 'ts': '📜', 'html': '🌐', 'css': '🎨', 'json': '📋', 'xml': '📄', 'py': '🐍',
            'zip': '🗜️', 'rar': '🗜️', '7z': '🗜️', 'tar': '🗜️', 'gz': '🗜️',
            'mp4': '🎬', 'avi': '🎬', 'mkv': '🎬', 'mov': '🎬', 'wmv': '🎬', 'flv': '🎬',
            'mp3': '🎵', 'wav': '🎵', 'flac': '🎵', 'aac': '🎵', 'ogg': '🎵',
            'exe': '⚙️', 'msi': '⚙️', 'dmg': '⚙️',
            'default': '📄'
        };
        return iconMap[ext] || iconMap.default;
    },

    getFileType(filename) {
        const ext = filename.split('.').pop()?.toLowerCase();
        const typeMap = {
            image: ['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp', 'bmp'],
            video: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv'],
            audio: ['mp3', 'wav', 'flac', 'aac', 'ogg'],
            document: ['pdf', 'doc', 'docx', 'txt', 'md', 'ppt', 'pptx'],
            spreadsheet: ['xls', 'xlsx', 'csv'],
            code: ['js', 'ts', 'html', 'css', 'json', 'xml', 'py', 'java'],
            archive: ['zip', 'rar', '7z', 'tar', 'gz']
        };
        for (const [type, exts] of Object.entries(typeMap)) {
            if (exts.includes(ext)) return type;
        }
        return 'other';
    },

    debounce(func, wait) {
        let timeout;
        return (...args) => {
            clearTimeout(timeout);
            timeout = setTimeout(() => func(...args), wait);
        };
    },

    throttle(func, limit) {
        let inThrottle;
        return function(...args) {
            if (!inThrottle) {
                func.apply(this, args);
                inThrottle = true;
                setTimeout(() => inThrottle = false, limit);
            }
        };
    }
};

// ========== 目录树管理 ==========
const treeManager = {
    async loadTree(path = '') {
        try {
            const response = await fetch(`/api/files?path=${encodeURIComponent(path)}&pageSize=100`);
            const data = await response.json();
            
            // 构建树结构
            const folders = data.files.filter(item => item.type === 'folder');
            appState.folderTree[path || 'root'] = folders;
            
            this.renderTree();
        } catch (error) {
            console.error('加载目录树失败:', error);
        }
    },

    renderTree(container = null) {
        const treeEl = container || elements.treeContainer;
        if (!treeEl) return;
        
        const html = this.buildTreeHTML('root', 0);
        treeEl.innerHTML = html;
        
        // 当目录树为空时隐藏侧边栏
        if (elements.sidebar) {
            elements.sidebar.style.display = html.trim() === '' ? 'none' : '';
        }
    },

    buildTreeHTML(pathKey, depth) {
        const folders = appState.folderTree[pathKey] || [];
        if (folders.length === 0) return '';
        
        let html = '';
        folders.forEach(folder => {
            const isExpanded = appState.expandedFolders.has(folder.path);
            const hasChildren = true; // 假设有子文件夹
            
            html += `
                <div class="tree-item ${folder.path === appState.currentPath ? 'active' : ''}" 
                     style="padding-left: ${depth * 16 + 8}px"
                     onclick="treeManager.navigateTo('${folder.path}')">
                    <span class="tree-toggle ${isExpanded ? 'expanded' : ''}" 
                          onclick="event.stopPropagation(); treeManager.toggle('${folder.path}')">
                        ${hasChildren ? '▶' : ''}
                    </span>
                    <span class="folder-icon">📁</span>
                    <span>${folder.name}</span>
                </div>
                ${isExpanded ? `<div class="tree-children" id="tree-${folder.path.replace(/\//g, '_')}"></div>` : ''}
            `;
        });
        
        return html;
    },

    async toggle(folderPath) {
        const pathKey = folderPath;
        if (appState.expandedFolders.has(folderPath)) {
            appState.expandedFolders.delete(folderPath);
        } else {
            appState.expandedFolders.add(folderPath);
            // 加载子文件夹
            if (!appState.folderTree[pathKey]) {
                await this.loadTree(folderPath);
            }
        }
        this.renderTree();
        
        // 渲染子目录
        if (appState.expandedFolders.has(folderPath)) {
            const containerId = `tree-${folderPath.replace(/\//g, '_')}`;
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = this.buildTreeHTML(folderPath, appState.expandedFolders.size);
            }
        }
    },

    navigateTo(folderPath) {
        appState.currentPath = folderPath;
        appState.currentPage = 1;
        folderManager.loadFolderList(folderPath);
        this.renderTree();
        this.updateBreadcrumb();
    }
};

// ========== 上传管理 ==========
const uploadManager = {
    async uploadFiles(files) {
        if (!files || files.length === 0) return;
        if (appState.isUploading) {
            utils.showToast('正在上传中，请稍候', 'warning');
            return;
        }

        try {
            appState.isUploading = true;
            
            // 添加到上传列表
            files.forEach(file => {
                appState.uploadList.push({
                    name: file.relativePath || file.name,
                    size: file.size,
                    progress: 0,
                    status: 'pending'
                });
            });
            this.renderUploadList();

            // 大文件分片上传
            for (const file of files) {
                if (file.size > APP_CONFIG.chunkSize) {
                    await this.uploadChunked(file);
                } else {
                    await this.uploadSingle(file);
                }
            }

            utils.showToast(`成功上传 ${files.length} 个文件`, 'success');
            folderManager.loadFolderList();
            this.loadFolderSelector();
            treeManager.loadTree();
            
        } catch (error) {
            utils.showToast(error.message || '上传失败', 'error');
        } finally {
            appState.isUploading = false;
            setTimeout(() => {
                appState.uploadList = [];
                this.renderUploadList();
            }, 2000);
        }
    },

    async uploadSingle(file) {
        const formData = this.prepareFormData([file]);
        
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            
            xhr.upload.addEventListener('progress', (e) => {
                if (e.lengthComputable) {
                    const percent = Math.round((e.loaded / e.total) * 100);
                    this.updateUploadProgress(file.name, percent);
                }
            });

            xhr.addEventListener('load', () => {
                if (xhr.status === 200) {
                    this.updateUploadProgress(file.name, 100, 'complete');
                    resolve();
                } else {
                    reject(new Error(`上传失败: ${xhr.status}`));
                }
            });

            xhr.addEventListener('error', () => reject(new Error('网络错误')));
            xhr.timeout = 300000;
            xhr.open('POST', '/api/upload');
            xhr.send(formData);
        });
    },

    async uploadChunked(file) {
        const totalChunks = Math.ceil(file.size / APP_CONFIG.chunkSize);
        const fileId = `${file.name}-${file.size}-${Date.now()}`;
        
        for (let i = 0; i < totalChunks; i++) {
            const start = i * APP_CONFIG.chunkSize;
            const end = Math.min(start + APP_CONFIG.chunkSize, file.size);
            const chunk = file.slice(start, end);
            
            const formData = new FormData();
            formData.append('chunk', chunk);
            formData.append('fileId', fileId);
            formData.append('chunkIndex', i);
            formData.append('totalChunks', totalChunks);
            formData.append('filename', file.relativePath || file.name);
            
            // 简单实现：直接发送整个文件，由服务器处理
            const singleFormData = this.prepareFormData([file]);
            await this.uploadSingle(file);
            break; // 简化：不分片发送
        }
    },

    prepareFormData(files) {
        const formData = new FormData();
        const selectedFolder = elements.folderSelect.value;
        const customFolderName = elements.folderNameInput.value.trim();
        
        if (selectedFolder) {
            formData.append('targetFolder', selectedFolder);
        } else if (customFolderName) {
            if (/[<>:"/\\|?*]/.test(customFolderName)) {
                throw new Error('文件夹名称不能包含非法字符');
            }
            formData.append('customFolderName', customFolderName);
        }
        
        files.forEach(file => {
            const filename = file.relativePath || file.name;
            formData.append('files', file, filename);
        });

        return formData;
    },

    updateUploadProgress(filename, percent, status = 'uploading') {
        const item = appState.uploadList.find(f => f.name === filename || f.name.includes(filename));
        if (item) {
            item.progress = percent;
            item.status = status;
            this.renderUploadList();
            
            const totalProgress = appState.uploadList.reduce((sum, f) => sum + f.progress, 0) / appState.uploadList.length;
            elements.progressBar.style.width = totalProgress + '%';
        }
    },

    renderUploadList() {
        if (appState.uploadList.length === 0) {
            elements.progressContainer.classList.add('hidden');
            return;
        }
        
        elements.progressContainer.classList.remove('hidden');
        elements.progressContainer.innerHTML = `
            <div style="margin-bottom: 10px; font-weight: 500;">上传中...</div>
            ${appState.uploadList.map(f => `
                <div class="upload-item">
                    <div class="upload-item-header">
                        <span class="upload-item-name">${utils.getFileIcon(f.name)} ${f.name}</span>
                        <span class="upload-item-size">${utils.formatFileSize(f.size)}</span>
                    </div>
                    <div class="progress">
                        <div class="progress-bar" style="width: ${f.progress}%"></div>
                    </div>
                    <div class="upload-item-status">
                        ${f.status === 'complete' ? '✓ 完成' : f.status === 'error' ? '✗ 失败' : `${f.progress}%`}
                    </div>
                </div>
            `).join('')}
        `;
    },

    loadFolderSelector() {
        fetch('/api/files')
            .then(res => res.json())
            .then(data => {
                const folders = data.files.filter(item => item.type === 'folder');
                elements.folderSelect.innerHTML = '<option value="">新建文件夹（自定义命名）</option>';
                folders.forEach(folder => {
                    const option = document.createElement('option');
                    option.value = folder.name;
                    option.textContent = `📁 ${folder.name} (${utils.formatTime(folder.modified)})`;
                    elements.folderSelect.appendChild(option);
                });
            });
    }
};

// ========== 文件管理 ==========
const fileManager = {
    downloadFile(filename, folderPath) {
        const url = `/api/download/${encodeURIComponent(filename)}?path=${encodeURIComponent(folderPath || '')}`;
        window.open(url, '_blank');
        utils.showToast(`开始下载 ${filename}`, 'success');
    },

    previewFile(filename, folderPath) {
        const fullPath = folderPath ? `${folderPath}/${filename}` : filename;
        const ext = filename.split('.').pop()?.toLowerCase();
        
        const previewableImages = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'];
        const previewableVideo = ['mp4', 'webm', 'ogg'];
        const previewableAudio = ['mp3', 'wav', 'ogg', 'flac'];
        
        const modal = document.createElement('div');
        modal.className = 'preview-modal';
        
        let content = '';
        if (previewableImages.includes(ext)) {
            content = `<img src="/api/preview/${encodeURIComponent(fullPath)}" class="preview-content" alt="${filename}">`;
        } else if (previewableVideo.includes(ext)) {
            content = `<video src="/api/preview/${encodeURIComponent(fullPath)}" class="preview-content" controls autoplay></video>`;
        } else if (previewableAudio.includes(ext)) {
            content = `
                <div style="background: white; padding: 30px; border-radius: 12px; text-align: center;">
                    <div style="font-size: 4rem; margin-bottom: 20px;">🎵</div>
                    <div style="font-size: 1.2rem; margin-bottom: 15px;">${filename}</div>
                    <audio src="/api/preview/${encodeURIComponent(fullPath)}" controls autoplay style="width: 100%;"></audio>
                </div>`;
        } else if (ext === 'pdf') {
            content = `<iframe src="/api/preview/${encodeURIComponent(fullPath)}" class="preview-content pdf"></iframe>`;
        } else if (['txt', 'md', 'json', 'js', 'css', 'html', 'xml'].includes(ext)) {
            // 文本文件异步加载
            fetch(`/api/preview/${encodeURIComponent(fullPath)}`)
                .then(res => res.text())
                .then(text => {
                    modal.querySelector('.preview-content').innerHTML = `
                        <div style="background: white; padding: 20px; border-radius: 8px; max-width: 800px; max-height: 80vh; overflow: auto; text-align: left; font-family: monospace; white-space: pre-wrap; word-break: break-all;">
                            ${this.escapeHtml(text.substring(0, 50000))}
                        </div>`;
                });
            content = `<div class="preview-content"><div style="color: white;">加载中...</div></div>`;
        } else {
            utils.showToast('此文件类型不支持预览', 'warning');
            return;
        }
        
        modal.innerHTML = `
            <button class="preview-close" onclick="this.closest('.preview-modal').remove()">×</button>
            ${content}
            <div class="preview-info">${filename}</div>
        `;
        
        document.body.appendChild(modal);
        modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
    },
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    },

    toggleSelection(path, event) {
        if (event) event.stopPropagation();
        
        if (appState.selectedItems.has(path)) {
            appState.selectedItems.delete(path);
        } else {
            appState.selectedItems.add(path);
        }
        folderManager.loadFolderList(appState.currentPath);
        this.updateBulkActions();
    },

    selectAll() {
        const checkboxes = document.querySelectorAll('.file-item input[type="checkbox"]');
        const items = document.querySelectorAll('.file-item[data-path]');
        
        if (appState.selectedItems.size === items.length) {
            appState.selectedItems.clear();
        } else {
            items.forEach(item => appState.selectedItems.add(item.dataset.path));
        }
        folderManager.loadFolderList(appState.currentPath);
        this.updateBulkActions();
    },

    clearSelection() {
        appState.selectedItems.clear();
        folderManager.loadFolderList(appState.currentPath);
        this.updateBulkActions();
    },

    updateBulkActions() {
        if (appState.selectedItems.size > 0) {
            elements.bulkActions.classList.remove('hidden');
            elements.bulkActions.querySelector('.selected-count').textContent = `已选择 ${appState.selectedItems.size} 项`;
        } else {
            elements.bulkActions.classList.add('hidden');
        }
    },

    async bulkDelete() {
        if (!confirm(`确定要删除选中的 ${appState.selectedItems.size} 项吗？此操作不可恢复！`)) return;

        try {
            const paths = Array.from(appState.selectedItems);
            const response = await fetch('/api/delete', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ paths })
            });

            if (response.ok) {
                appState.selectedItems.clear();
                utils.showToast('批量删除成功', 'success');
                folderManager.loadFolderList();
                treeManager.loadTree();
            }
        } catch (error) {
            utils.showToast(error.message || '删除失败', 'error');
        }
    },

    async deleteItem(path, type) {
        if (!confirm(`确定要删除这个${type === 'folder' ? '文件夹' : '文件'}吗？`)) return;

        try {
            const response = await fetch('/api/delete', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ paths: [path] })
            });

            if (response.ok) {
                utils.showToast('删除成功', 'success');
                folderManager.loadFolderList();
                treeManager.loadTree();
            }
        } catch (error) {
            utils.showToast(error.message || '删除失败', 'error');
        }
    }
};

// ========== 文件夹管理 ==========
const folderManager = {
    async loadFolderList(folderPath = '') {
        try {
            const params = new URLSearchParams({
                path: folderPath,
                page: appState.currentPage,
                pageSize: appState.pageSize,
                sortBy: appState.sortBy,
                sortOrder: appState.sortOrder
            });

            if (appState.searchQuery) params.set('search', appState.searchQuery);

            const response = await fetch(`/api/files?${params.toString()}`);
            const data = await response.json();

            appState.currentPath = data.currentPath || '';
            appState.pagination = data.pagination;
            
            this.displayFolderList(data);
            this.updateStats(data.stats);
            treeManager.updateBreadcrumb();
            
        } catch (error) {
            console.error('获取文件夹列表失败:', error);
            utils.showToast('获取文件夹列表失败', 'error');
        }
    },

    displayFolderList(data) {
        const { files, currentPath } = data;
        
        // 应用文件类型过滤
        let filteredFiles = files;
        if (appState.fileTypeFilter !== 'all') {
            filteredFiles = files.filter(item => {
                if (item.type === 'folder') return true;
                return utils.getFileType(item.name) === appState.fileTypeFilter;
            });
        }
        
        let html = '';
        
        // 返回按钮
        if (currentPath) {
            const parentPath = currentPath.split('/').slice(0, -1).join('/');
            html += `
                <div class="file-item" onclick="folderManager.navigateTo('${parentPath}')">
                    <div class="file-info">
                        <div class="file-name"><span class="file-icon">🔙</span>返回上级目录</div>
                    </div>
                </div>`;
        }
        
        // 文件/文件夹列表
        filteredFiles.forEach(item => {
            if (item.type === 'folder') {
                html += this.renderFolderItem(item);
            } else {
                html += this.renderFileItem(item);
            }
        });
        
        if (filteredFiles.length === 0) {
            html = `
                <div class="empty-state">
                    <div class="empty-state-icon">📂</div>
                    <p>暂无文件</p>
                    <p style="font-size: 14px;">拖拽文件到上方区域开始上传</p>
                </div>`;
        }

        elements.folderList.innerHTML = html;

        // 分页
        if (appState.pagination && appState.pagination.totalPages > 1) {
            elements.folderList.insertAdjacentHTML('beforeend', this.renderPagination());
        }
    },

    renderFolderItem(folder) {
        const isSelected = appState.selectedItems.has(folder.path);
        return `
            <div class="folder-item ${isSelected ? 'selected' : ''}" data-path="${folder.path}">
                <div class="file-info" onclick="folderManager.navigateTo('${folder.path}')">
                    <div class="folder-name">
                        <input type="checkbox" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation(); fileManager.toggleSelection('${folder.path}')">
                        <span class="folder-icon">📁</span>
                        ${folder.name}
                    </div>
                    <div class="file-meta">
                        <span>${utils.formatFileSize(folder.size)}</span>
                        <span>${utils.formatTime(folder.modified)}</span>
                    </div>
                </div>
                <div class="file-actions" onclick="event.stopPropagation()">
                    <button class="btn btn-small" onclick="folderManager.navigateTo('${folder.path}')">进入</button>
                    <button class="btn btn-small btn-danger" onclick="fileManager.deleteItem('${folder.path}', 'folder')">删除</button>
                </div>
            </div>`;
    },

    renderFileItem(file) {
        const isSelected = appState.selectedItems.has(file.path);
        const folderPath = file.path.includes('/') ? file.path.substring(0, file.path.lastIndexOf('/')) : '';
        const fileType = utils.getFileType(file.name);
        const canPreview = ['image', 'video', 'audio', 'document'].includes(fileType);
        
        return `
            <div class="file-item ${isSelected ? 'selected' : ''}" data-path="${file.path}">
                <div class="file-info" onclick="fileManager.toggleSelection('${file.path}')">
                    <div class="file-name">
                        <input type="checkbox" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation(); fileManager.toggleSelection('${file.path}')">
                        <span class="file-icon">${utils.getFileIcon(file.name)}</span>
                        ${file.name}
                    </div>
                    <div class="file-meta">
                        <span class="file-type-badge">${fileType}</span>
                        <span>${utils.formatFileSize(file.size)}</span>
                        <span>${utils.formatTime(file.modified)}</span>
                    </div>
                </div>
                <div class="file-actions" onclick="event.stopPropagation()">
                    ${canPreview ? `<button class="btn btn-small" onclick="fileManager.previewFile('${file.name}', '${folderPath}')">👁️ 预览</button>` : ''}
                    <button class="btn btn-small btn-success" onclick="fileManager.downloadFile('${file.name}', '${folderPath}')">📥</button>
                    <button class="btn btn-small btn-danger" onclick="fileManager.deleteItem('${file.path}', 'file')">🗑️</button>
                </div>
            </div>`;
    },

    renderPagination() {
        const p = appState.pagination;
        return `
            <div class="pagination">
                <button ${!p.hasPrev ? 'disabled' : ''} onclick="appState.currentPage--; folderManager.loadFolderList()">← 上一页</button>
                <span class="pagination-info">第 ${p.currentPage} / ${p.totalPages} 页 (共 ${p.totalItems} 项)</span>
                <button ${!p.hasNext ? 'disabled' : ''} onclick="appState.currentPage++; folderManager.loadFolderList()">下一页 →</button>
            </div>`;
    },

    navigateTo(folderPath) {
        appState.currentPage = 1;
        appState.selectedItems.clear();
        this.loadFolderList(folderPath);
    },

    updateStats(stats) {
        if (stats) {
            appState.stats = stats;
            elements.totalFiles.textContent = stats.totalFiles || 0;
            elements.totalFolders.textContent = stats.totalFolders || 0;
            elements.totalSize.textContent = utils.formatFileSize(stats.grandTotal || 0);
            elements.statsCard.classList.remove('hidden');
        }
    },

    updateBreadcrumb() {
        const breadcrumb = document.getElementById('breadcrumb');
        if (!breadcrumb) return;
        
        const parts = (appState.currentPath || '').split('/').filter(Boolean);
        let html = `<span class="breadcrumb-item" onclick="folderManager.navigateTo('')">根目录</span>`;
        let path = '';
        
        parts.forEach((part, i) => {
            path += (i > 0 ? '/' : '') + part;
            html += `<span class="breadcrumb-separator">/</span><span class="breadcrumb-item" onclick="folderManager.navigateTo('${path}')">${part}</span>`;
        });
        
        if (appState.currentPath) {
            html += `<span class="breadcrumb-separator">/</span><span class="breadcrumb-current">${parts[parts.length - 1]}</span>`;
        }
        
        breadcrumb.innerHTML = html;
    }
};

// ========== 事件处理 ==========
const eventHandlers = {
    init() {
        // 初始化 DOM 引用
        elements.uploadArea = document.getElementById('uploadArea');
        elements.fileInput = document.getElementById('fileInput');
        elements.progressContainer = document.getElementById('progressContainer');
        elements.progressBar = document.getElementById('progressBar');
        elements.fileList = document.getElementById('fileList');
        elements.folderInfo = document.getElementById('folderInfo');
        elements.folderSelect = document.getElementById('folderSelect');
        elements.folderNameInput = document.getElementById('folderNameInput');
        elements.folderList = document.getElementById('folderList');
        elements.statsCard = document.getElementById('statsCard');
        elements.totalFiles = document.getElementById('totalFiles');
        elements.totalFolders = document.getElementById('totalFolders');
        elements.totalSize = document.getElementById('totalSize');
        elements.searchInput = document.getElementById('searchInput');
        elements.bulkActions = document.getElementById('bulkActions');
        elements.sidebar = document.getElementById('sidebar');
        elements.treeContainer = document.getElementById('treeContainer');
        elements.fileTypeFilter = document.getElementById('fileTypeFilter');
        elements.sortOrder = document.getElementById('sortOrder');

        this.setupDragAndDrop();
        this.setupSearch();
        this.setupFilters();
    },

    setupDragAndDrop() {
        const area = elements.uploadArea;
        
        area.addEventListener('dragover', (e) => { e.preventDefault(); area.classList.add('dragover'); });
        area.addEventListener('dragleave', (e) => { e.preventDefault(); area.classList.remove('dragover'); });
        area.addEventListener('drop', (e) => {
            e.preventDefault();
            area.classList.remove('dragover');
            const items = e.dataTransfer.items;
            if (items) this.handleDraggedItems(items);
        });

        area.addEventListener('click', (e) => {
            if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
            elements.fileInput.removeAttribute('webkitdirectory');
            elements.fileInput.click();
        });

        elements.fileInput.addEventListener('change', () => {
            if (elements.fileInput.files.length) {
                uploadManager.uploadFiles(Array.from(elements.fileInput.files));
            }
        });
    },

    async handleDraggedItems(items) {
        const files = [];
        
        const processEntry = (entry, relativePath = '') => {
            return new Promise((resolve) => {
                if (entry.isFile) {
                    entry.file(file => {
                        file.relativePath = relativePath + file.name;
                        files.push(file);
                        resolve();
                    });
                } else if (entry.isDirectory) {
                    const reader = entry.createReader();
                    reader.readEntries(entries => {
                        Promise.all(entries.map(e => processEntry(e, relativePath + entry.name + '/')))
                            .then(resolve);
                    });
                } else {
                    resolve();
                }
            });
        };

        const entries = Array.from(items).map(item => item.webkitGetAsEntry()).filter(Boolean);
        await Promise.all(entries.map(e => processEntry(e)));
        
        if (files.length) uploadManager.uploadFiles(files);
    },

    setupSearch() {
        const searchInput = elements.searchInput;
        if (!searchInput) return;
        
        searchInput.addEventListener('input', utils.debounce(() => {
            appState.searchQuery = searchInput.value.trim();
            appState.currentPage = 1;
            folderManager.loadFolderList(appState.currentPath);
        }, 300));
    },

    setupFilters() {
        if (elements.fileTypeFilter) {
            elements.fileTypeFilter.addEventListener('change', () => {
                appState.fileTypeFilter = elements.fileTypeFilter.value;
                folderManager.loadFolderList(appState.currentPath);
            });
        }

        if (elements.sortOrder) {
            elements.sortOrder.addEventListener('change', () => {
                appState.sortBy = elements.sortOrder.value;
                folderManager.loadFolderList(appState.currentPath);
            });
        }
    }
};

// ========== 初始化 ==========
document.addEventListener('DOMContentLoaded', async () => {
    eventHandlers.init();
    
    try {
        const response = await fetch('/api/info');
        const serverInfo = await response.json();
        
        if (serverInfo.version) {
            document.title = `网盘 v${serverInfo.version}`;
        }
        
        if (serverInfo.config && serverInfo.config.maxFileSize === 0) {
            APP_CONFIG.maxFileSize = 0; // 无限制
        }
        
        await folderManager.loadFolderList();
        uploadManager.loadFolderSelector();
        treeManager.loadTree();
        
        utils.showToast('文件管理器已就绪', 'success');
        
    } catch (error) {
        console.error('初始化失败:', error);
        utils.showToast('初始化失败', 'error');
    }
});

// 导出全局函数
window.folderManager = folderManager;
window.fileManager = fileManager;
window.uploadManager = uploadManager;
window.treeManager = treeManager;
window.utils = utils;
