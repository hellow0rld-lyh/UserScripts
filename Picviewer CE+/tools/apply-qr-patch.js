'use strict';

const fs = require('fs');
const path = require('path');

const targetPath = path.resolve(__dirname, '..', 'Picviewer CE+.user.js');
let source = fs.readFileSync(targetPath, 'utf8');
const marker = '// Picviewer QR integration start';

if (source.includes(marker)) {
    console.log('Picviewer QR patch is already applied.');
    process.exit(0);
}

function replaceOnce(searchValue, replacement, description) {
    const matches = typeof searchValue === 'string'
        ? source.split(searchValue).length - 1
        : (source.match(new RegExp(searchValue.source, searchValue.flags.includes('g') ? searchValue.flags : `${searchValue.flags}g`)) || []).length;
    if (matches !== 1) {
        throw new Error(`${description}: expected exactly one match, found ${matches}`);
    }
    source = source.replace(searchValue, replacement);
}

source = source.replace(/^(\/\/ @version\s+).*$/m, '$12026.2.6.2');

replaceOnce(
    '// @require              https://update.greasyfork.org/scripts/440698/1740314/pvcep_lang.js\n',
    '// @require              https://update.greasyfork.org/scripts/440698/1740314/pvcep_lang.js\n' +
    '// @resource             jsQR https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js\n',
    'add jsQR resource'
);

replaceOnce(
    '// @grant                GM_setClipboard\n',
    '// @grant                GM_setClipboard\n// @grant                GM_getResourceText\n',
    'add GM_getResourceText grant'
);

replaceOnce(
    "butonOrder:['actual','current','gallery','magnifier','download','stitch']",
    "butonOrder:['actual','current','qr','gallery','magnifier','download','stitch']",
    'add QR button to default order'
);

replaceOnce(
    /(\n\s*download:'data:image\/png;base64,[^'\n]+',\r?\n)/,
    `$1            qr:"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23fff' d='M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm8-2h3v3h-3v-3zm4 0h4v4h-2v-2h-2v-2zm-4 4h2v2h2v2h-4v-4zm5 1h3v3h-3v-3z'/%3E%3C/svg%3E",\n`,
    'add QR icon'
);

replaceOnce(
    '                        download:i18n("download")+` (${prefs.floatBar.keys.download.toUpperCase()})`,\n                        stitch:i18n("stitch"),',
    '                        download:i18n("download")+` (${prefs.floatBar.keys.download.toUpperCase()})`,\n                        qr:qrI18n.scanTitle,\n                        stitch:i18n("stitch"),',
    'add QR title'
);

replaceOnce(
    '                    #pv-float-bar-container .pv-float-bar-button-stitch {\\\n                    background-image:url("\'+ prefs.icons.stitch +\'")!important;\\\n                    }\\\n',
    '                    #pv-float-bar-container .pv-float-bar-button-qr {\\\n                    background-image:url("\'+ prefs.icons.qr +\'")!important;\\\n                    }\\\n                    #pv-float-bar-container .pv-float-bar-button-stitch {\\\n                    background-image:url("\'+ prefs.icons.stitch +\'")!important;\\\n                    }\\\n',
    'add QR button style'
);

replaceOnce(
    "                    case 'download':\n                        downloadImg(this.data.src || this.data.imgSrc, (this.data.img.title || this.data.img.alt), prefs.saveName);",
    "                    case 'qr':\n                        scanQrCode(this.img, this.data);\n                        break;\n                    case 'download':\n                        downloadImg(this.data.src || this.data.imgSrc, (this.data.img.title || this.data.img.alt), prefs.saveName);",
    'wire QR action into LoadingAnimC'
);

const qrImplementation = String.raw`
        ${marker}
        const qrI18n = /^zh(?:-|$)/i.test(navigator.language || '') ? {
            scanTitle: '识别二维码',
            scanningTitle: '正在识别二维码',
            scanning: '正在读取原图并进行本地分析……',
            resultTitle: '二维码识别结果',
            cached: '（缓存）',
            copied: '内容已复制到剪贴板。',
            copy: '复制',
            copiedAgain: '已重新复制。',
            open: '打开链接',
            close: '关闭',
            failedTitle: '二维码识别失败',
            noCode: '没有识别到二维码。请尝试使用更清晰的原图。',
            imageFailed: '图片读取或解码失败。',
            componentFailed: 'jsQR 识别组件未能加载。',
            source: '图片来源：',
        } : {
            scanTitle: 'Scan QR code',
            scanningTitle: 'Scanning QR code',
            scanning: 'Reading the original image and analyzing it locally…',
            resultTitle: 'QR code result',
            cached: ' (cached)',
            copied: 'The content was copied to the clipboard.',
            copy: 'Copy',
            copiedAgain: 'Copied again.',
            open: 'Open link',
            close: 'Close',
            failedTitle: 'QR scan failed',
            noCode: 'No QR code was detected. Try a clearer original image.',
            imageFailed: 'The image could not be read or decoded.',
            componentFailed: 'The jsQR decoder could not be loaded.',
            source: 'Image source: ',
        };
        const qrScanCache = new Map();
        const qrCacheTtl = 10 * 60 * 1000;
        const qrMaxSide = 4096;
        const qrMaxPixels = 16 * 1024 * 1024;
        let qrDecoderPromise = null;
        let qrDialogCleanup = null;

        async function scanQrCode(img, data) {
            const src = (img && img.src) || (data && (data.src || data.imgSrc));
            if (!src) {
                showQrMessage(qrI18n.failedTitle, qrI18n.imageFailed);
                return;
            }

            const cached = qrScanCache.get(src);
            if (cached && Date.now() - cached.time < qrCacheTtl) {
                showQrResult(cached.text, src, true);
                return;
            }

            showQrMessage(qrI18n.scanningTitle, qrI18n.scanning, true);
            let input;
            try {
                input = await qrLoadImage(src, img);
                const text = await qrDetect(input.canvas);
                if (!text) throw new Error(qrI18n.noCode);
                qrScanCache.set(src, { text: text, time: Date.now() });
                showQrResult(text, src, false);
            } catch (error) {
                console.warn('[Picviewer CE+ QR]', error);
                showQrMessage(qrI18n.failedTitle, error && error.message ? error.message : qrI18n.imageFailed);
            } finally {
                if (input && input.cleanup) input.cleanup();
            }
        }

        async function qrLoadImage(src, fallbackImg) {
            let blob;
            try {
                blob = await qrUrlToBlob(src);
            } catch (error) {
                if (fallbackImg && fallbackImg.naturalWidth) {
                    const canvas = qrDrawToCanvas(fallbackImg, fallbackImg.naturalWidth, fallbackImg.naturalHeight);
                    return { canvas: canvas, cleanup: function() { canvas.remove(); } };
                }
                throw error;
            }

            if (typeof createImageBitmap === 'function') {
                try {
                    const bitmap = await createImageBitmap(blob);
                    const canvas = qrDrawToCanvas(bitmap, bitmap.width, bitmap.height);
                    bitmap.close();
                    return { canvas: canvas, cleanup: function() { canvas.remove(); } };
                } catch (error) {
                    console.debug('[Picviewer CE+ QR] createImageBitmap failed', error);
                }
            }

            const objectUrl = URL.createObjectURL(blob);
            try {
                const image = await new Promise(function(resolve, reject) {
                    const target = new Image();
                    target.onload = function() { resolve(target); };
                    target.onerror = function() { reject(new Error(qrI18n.imageFailed)); };
                    target.src = objectUrl;
                });
                const canvas = qrDrawToCanvas(image, image.naturalWidth || image.width, image.naturalHeight || image.height);
                return { canvas: canvas, cleanup: function() { canvas.remove(); } };
            } finally {
                URL.revokeObjectURL(objectUrl);
            }
        }

        function qrUrlToBlob(src) {
            if (/^(?:blob:|data:)/i.test(src)) {
                return fetch(src).then(function(response) { return response.blob(); });
            }
            return new Promise(function(resolve, reject) {
                urlToBlob(src, function(blob) {
                    if (blob && blob.size) resolve(blob);
                    else reject(new Error(qrI18n.imageFailed));
                });
            });
        }

        function qrDrawToCanvas(source, sourceWidth, sourceHeight) {
            if (!sourceWidth || !sourceHeight) throw new Error(qrI18n.imageFailed);
            let scale = Math.min(1, qrMaxSide / Math.max(sourceWidth, sourceHeight));
            scale = Math.min(scale, Math.sqrt(qrMaxPixels / (sourceWidth * sourceHeight)));
            if (Math.max(sourceWidth, sourceHeight) < 900) {
                scale = Math.min(4, 900 / Math.max(sourceWidth, sourceHeight));
            }
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(sourceWidth * scale));
            canvas.height = Math.max(1, Math.round(sourceHeight * scale));
            const context = canvas.getContext('2d', { willReadFrequently: true });
            if (!context) throw new Error(qrI18n.imageFailed);
            context.imageSmoothingEnabled = scale < 1;
            context.drawImage(source, 0, 0, canvas.width, canvas.height);
            return canvas;
        }

        async function qrDetect(canvas) {
            const nativeText = await qrDetectNative(canvas);
            if (nativeText) return nativeText;
            const decoder = await qrLoadDecoder();
            const fullText = await qrDecodeCanvas(canvas, decoder);
            if (fullText) return fullText;
            if (canvas.width > 1800 || canvas.height > 1800) {
                return qrDecodeTiles(canvas, decoder);
            }
            return '';
        }

        async function qrDetectNative(canvas) {
            if (typeof BarcodeDetector !== 'function') return '';
            try {
                if (typeof BarcodeDetector.getSupportedFormats === 'function') {
                    const formats = await BarcodeDetector.getSupportedFormats();
                    if (!formats.includes('qr_code')) return '';
                }
                const detector = new BarcodeDetector({ formats: ['qr_code'] });
                const results = await detector.detect(canvas);
                return results && results[0] && results[0].rawValue ? results[0].rawValue : '';
            } catch (error) {
                console.debug('[Picviewer CE+ QR] BarcodeDetector unavailable', error);
                return '';
            }
        }

        function qrLoadDecoder() {
            if (qrDecoderPromise) return qrDecoderPromise;
            qrDecoderPromise = Promise.resolve().then(function() {
                const source = GM_getResourceText('jsQR');
                if (!source) throw new Error(qrI18n.componentFailed);
                const scope = Object.create(null);
                const factory = new Function('window', 'self', 'globalThis', source + '\n;return window.jsQR || self.jsQR || globalThis.jsQR;');
                const decoder = factory(scope, scope, scope);
                if (typeof decoder !== 'function') throw new Error(qrI18n.componentFailed);
                return decoder;
            }).catch(function(error) {
                qrDecoderPromise = null;
                throw error;
            });
            return qrDecoderPromise;
        }

        async function qrDecodeCanvas(canvas, decoder) {
            const context = canvas.getContext('2d', { willReadFrequently: true });
            const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
            await qrYield();
            let result = decoder(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
            if (result && result.data) return result.data;
            for (const threshold of [128, 176]) {
                const data = new Uint8ClampedArray(imageData.data);
                for (let index = 0; index < data.length; index += 4) {
                    const luminance = Math.round(data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114);
                    const value = luminance >= threshold ? 255 : 0;
                    data[index] = value;
                    data[index + 1] = value;
                    data[index + 2] = value;
                }
                await qrYield();
                result = decoder(data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
                if (result && result.data) return result.data;
            }
            return '';
        }

        async function qrDecodeTiles(canvas, decoder) {
            const overlap = 0.15;
            const baseWidth = canvas.width / 2;
            const baseHeight = canvas.height / 2;
            for (let row = 0; row < 2; row++) {
                for (let column = 0; column < 2; column++) {
                    const x = Math.max(0, Math.floor(column * baseWidth - baseWidth * overlap));
                    const y = Math.max(0, Math.floor(row * baseHeight - baseHeight * overlap));
                    const width = Math.min(canvas.width - x, Math.ceil(baseWidth * (1 + overlap * 2)));
                    const height = Math.min(canvas.height - y, Math.ceil(baseHeight * (1 + overlap * 2)));
                    const tile = document.createElement('canvas');
                    tile.width = width;
                    tile.height = height;
                    tile.getContext('2d', { willReadFrequently: true }).drawImage(canvas, x, y, width, height, 0, 0, width, height);
                    const text = await qrDecodeCanvas(tile, decoder);
                    tile.remove();
                    if (text) return text;
                }
            }
            return '';
        }

        function qrYield() {
            return new Promise(function(resolve) { setTimeout(resolve, 0); });
        }

        function showQrResult(text, src, cached) {
            const value = String(text || '').trim();
            if (!value) {
                showQrMessage(qrI18n.failedTitle, qrI18n.noCode);
                return;
            }
            _GM_setClipboard(value);
            const safeUrl = qrSafeHttpUrl(value);
            const dialog = qrCreateDialog();
            const root = dialog.shadowRoot;
            root.querySelector('.title').textContent = qrI18n.resultTitle + (cached ? qrI18n.cached : '');
            root.querySelector('.message').textContent = qrI18n.copied;
            const output = root.querySelector('.output');
            output.hidden = false;
            output.value = value;
            const sourceLine = root.querySelector('.source');
            sourceLine.hidden = !src;
            sourceLine.textContent = src ? qrI18n.source + src : '';
            const copyButton = root.querySelector('.copy');
            copyButton.hidden = false;
            copyButton.textContent = qrI18n.copy;
            copyButton.onclick = function() {
                _GM_setClipboard(value);
                root.querySelector('.message').textContent = qrI18n.copiedAgain;
            };
            const openButton = root.querySelector('.open');
            openButton.hidden = !safeUrl;
            openButton.textContent = qrI18n.open;
            openButton.onclick = function() {
                if (safeUrl) _GM_openInTab(safeUrl, { active: true, insert: true });
            };
        }

        function showQrMessage(title, message, loading) {
            const dialog = qrCreateDialog();
            const root = dialog.shadowRoot;
            root.querySelector('.title').textContent = title;
            root.querySelector('.message').textContent = message;
            root.querySelector('.spinner').hidden = !loading;
        }

        function qrSafeHttpUrl(value) {
            try {
                const url = new URL(value);
                return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
            } catch (error) {
                return '';
            }
        }

        function qrCreateDialog() {
            if (qrDialogCleanup) qrDialogCleanup();
            const old = document.getElementById('pv-qr-result-host');
            if (old) old.remove();
            const host = document.createElement('div');
            host.id = 'pv-qr-result-host';
            const root = host.attachShadow({ mode: 'open' });
            root.innerHTML = '<style>:host{all:initial}.backdrop{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(0,0,0,.38);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2328}.dialog{width:min(620px,calc(100vw - 32px));max-height:min(680px,calc(100vh - 32px));overflow:auto;box-sizing:border-box;padding:20px;border-radius:12px;background:#fff;box-shadow:0 18px 60px rgba(0,0,0,.32)}.header{display:flex;align-items:center;gap:10px}.title{flex:1;margin:0;font-size:18px;font-weight:700}.close{border:0;background:transparent;font-size:24px;line-height:1;cursor:pointer;color:#57606a}.message{margin:12px 0;color:#57606a;white-space:pre-wrap}.spinner{display:inline-block;width:18px;height:18px;border:2px solid #d0d7de;border-top-color:#0969da;border-radius:50%;animation:pvqr-spin .8s linear infinite}.output{box-sizing:border-box;width:100%;min-height:150px;resize:vertical;padding:10px;border:1px solid #d0d7de;border-radius:8px;color:#1f2328;background:#f6f8fa;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}.source{margin-top:10px;color:#6e7781;font-size:12px;overflow-wrap:anywhere}.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.actions button{padding:7px 14px;border:1px solid #d0d7de;border-radius:7px;background:#f6f8fa;color:#24292f;cursor:pointer;font:inherit}.actions .open{border-color:#0969da;background:#0969da;color:#fff}@keyframes pvqr-spin{to{transform:rotate(360deg)}}@media(prefers-color-scheme:dark){.dialog{background:#161b22;color:#f0f6fc}.message,.source,.close{color:#8c959f}.output{border-color:#30363d;background:#0d1117;color:#f0f6fc}.actions button{border-color:#30363d;background:#21262d;color:#f0f6fc}}</style><div class="backdrop"><section class="dialog" role="dialog" aria-modal="true"><div class="header"><span class="spinner" hidden></span><h2 class="title"></h2><button class="close" aria-label="Close">×</button></div><div class="message"></div><textarea class="output" readonly hidden></textarea><div class="source" hidden></div><div class="actions"><button class="copy" hidden></button><button class="open" hidden></button><button class="dismiss"></button></div></section></div>';
            document.documentElement.appendChild(host);
            const escapeHandler = function(event) {
                if (event.key === 'Escape') close();
            };
            const close = function() {
                document.removeEventListener('keydown', escapeHandler, true);
                if (host.isConnected) host.remove();
                if (qrDialogCleanup === close) qrDialogCleanup = null;
            };
            qrDialogCleanup = close;
            root.querySelector('.dismiss').textContent = qrI18n.close;
            root.querySelector('.dismiss').onclick = close;
            root.querySelector('.close').title = qrI18n.close;
            root.querySelector('.close').onclick = close;
            root.querySelector('.backdrop').onclick = function(event) {
                if (event.target.classList.contains('backdrop')) close();
            };
            document.addEventListener('keydown', escapeHandler, true);
            return host;
        }
        // Picviewer QR integration end

`;

replaceOnce(
    '        function copyData(url) {',
    qrImplementation + '        function copyData(url) {',
    'insert QR implementation'
);

replaceOnce(
    "                    title: 'actual,current,gallery,magnifier,download',",
    "                    title: 'actual,current,qr,gallery,magnifier,download,stitch',",
    'update button order setting hint'
);

fs.writeFileSync(targetPath, source, 'utf8');
console.log(`Applied Picviewer QR patch to ${targetPath}`);
