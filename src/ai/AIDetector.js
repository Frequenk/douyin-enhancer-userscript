import { classifyImage } from './AIProviders.js';
import { UIFactory, UIManager } from '../ui/UIManager.js';

export class AIDetector {
        constructor(videoController, config) {
            this.videoController = videoController;
            this.config = config;
            this.checkSchedule = [0, 1000, 2500, 4000, 6000, 8000];
            this.requestEpoch = 0;
            this.reset();
        }

        reset() {
            this.cancel();
            this.currentCheckIndex = 0;
            this.checkResults = [];
            this.consecutiveYes = 0;
            this.consecutiveNo = 0;
            this.hasSkipped = false;
            this.stopChecking = false;
            this.hasLiked = false;
            this.isProcessing = false;
        }

        cancel() {
            this.requestEpoch++;
            this.stopChecking = true;
        }

        isCurrentRequest(epoch, videoKey) {
            return epoch === this.requestEpoch
                && !this.stopChecking
                && this.config.isEnabled('aiPreference')
                && videoKey === this.videoController.getCurrentVideoKey();
        }

        shouldCheck(videoPlayTime) {
            return !this.isProcessing &&
                !this.stopChecking &&
                !this.hasSkipped &&
                this.currentCheckIndex < this.checkSchedule.length &&
                videoPlayTime >= this.checkSchedule[this.currentCheckIndex];
        }

        async processVideo(videoEl, container = null) {
            if (this.isProcessing || this.stopChecking || this.hasSkipped) return;
            this.isProcessing = true;
            const epoch = this.requestEpoch;
            const videoKey = this.videoController.getCurrentVideoKey();

            const provider = this.config.getAiProvider();
            try {
                const imageUrl = await this.captureFrame(videoEl, container);
                if (!this.isCurrentRequest(epoch, videoKey)) return;
                if (!imageUrl) {
                    console.log('【AI检测】截图为空，等待下一轮重试');
                    return;
                }
                const aiResponse = await classifyImage(provider, this.config.get('aiPreference').content, imageUrl);
                if (!this.isCurrentRequest(epoch, videoKey)) return;
                this.handleResponse(aiResponse);
                this.currentCheckIndex++;
            } catch (error) {
                if (!this.isCurrentRequest(epoch, videoKey)) return;
                console.error('AI判断功能出错:', error);
                UIFactory.showErrorDialog(provider.name, error);
                // 关闭AI喜好模式
                this.config.setEnabled('aiPreference', false);
                UIManager.updateToggleButtons('ai-preference-button', false);
                this.stopChecking = true;
            } finally {
                if (epoch === this.requestEpoch) {
                    this.isProcessing = false;
                }
            }
        }

        async captureFrame(videoEl, container = null) {
            if (!videoEl?.videoWidth || !videoEl?.videoHeight) {
                return await this.captureImageFrame(videoEl, container);
            }
            return this.captureVideoFrame(videoEl);
        }

        async captureVideoFrame(videoEl) {
            const canvas = document.createElement('canvas');
            const maxSize = 500;
            const aspectRatio = videoEl.videoWidth / videoEl.videoHeight;

            let targetWidth, targetHeight;
            if (videoEl.videoWidth > videoEl.videoHeight) {
                targetWidth = Math.min(videoEl.videoWidth, maxSize);
                targetHeight = Math.round(targetWidth / aspectRatio);
            } else {
                targetHeight = Math.min(videoEl.videoHeight, maxSize);
                targetWidth = Math.round(targetHeight * aspectRatio);
            }

            canvas.width = targetWidth;
            canvas.height = targetHeight;

            const ctx = canvas.getContext('2d');
            ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);

            return canvas.toDataURL('image/jpeg', 0.8);
        }

        async captureImageFrame(videoEl, container = null) {
            container = container || videoEl?.closest?.("[data-e2e='feed-active-video']");
            if (!container) return null;

            const images = container.querySelectorAll('img[src*="aweme_images"]');
            if (!images.length) return null;

            const visibleImg = Array.from(images).find(img => {
                const rect = img.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0 && rect.left >= -10;
            }) || images[0];
            if (!visibleImg.src) return null;

            try {
                const img = await this.loadImageCORS(visibleImg.src);
                const maxSize = 500;
                const aspectRatio = img.naturalWidth / img.naturalHeight;
                let targetWidth, targetHeight;
                if (img.naturalWidth > img.naturalHeight) {
                    targetWidth = Math.min(img.naturalWidth, maxSize);
                    targetHeight = Math.round(targetWidth / aspectRatio);
                } else {
                    targetHeight = Math.min(img.naturalHeight, maxSize);
                    targetWidth = Math.round(targetHeight * aspectRatio);
                }
                const canvas = document.createElement('canvas');
                canvas.width = targetWidth;
                canvas.height = targetHeight;
                canvas.getContext('2d').drawImage(img, 0, 0, targetWidth, targetHeight);
                return canvas.toDataURL('image/jpeg', 0.8);
            } catch (e) {
                console.log('【AI检测】图集截图失败:', e.message);
                return null;
            }
        }

        loadImageCORS(url) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error('图片加载失败(可能CORS受限)'));
                img.src = url;
            });
        }

        handleResponse(aiResponse) {
            const content = this.config.get('aiPreference').content;
            this.checkResults.push(aiResponse);
            console.log(`AI检测结果[${this.checkResults.length}]：${aiResponse}`);

            if (aiResponse === '是') {
                this.consecutiveYes++;
                this.consecutiveNo = 0;
            } else {
                this.consecutiveYes = 0;
                this.consecutiveNo++;
            }

            if (this.consecutiveNo >= 1) {
                this.hasSkipped = true;
                this.stopChecking = true;
                this.videoController.skip(`🤖 AI筛选: 非'${content}'`);
            } else if (this.consecutiveYes >= 2) {
                console.log(`【停止检测】连续2次判定为${content}，安心观看`);
                this.stopChecking = true;

                // 检查是否开启了自动点赞功能
                const autoLikeEnabled = this.config.get('aiPreference').autoLike;
                if (!this.hasLiked && autoLikeEnabled) {
                    this.videoController.like();
                    this.hasLiked = true;
                } else if (!autoLikeEnabled) {
                    console.log('【自动点赞】功能已关闭，跳过点赞');
                }
            }
        }
    }

    // ========== 视频检测策略 ==========
