import { AI_PRESETS } from '../ai/AIProviders.js';
import { settingsStorage } from './ScriptData.js';

export class ConfigManager {
        constructor() {
            this.defaultToggleStatesFallback = {
                skipLive: 'enabled',
                skipAd: 'enabled',
                blockKeywords: 'enabled',
                autoHighRes: 'enabled',
                onlyResolution: 'disabled',
                aiPreference: 'disabled',
                speedMode: 'disabled'
            };
            this.defaultVisibilityStatesFallback = {
                statsSummary: 'visible'
            };
            this.defaultButtonStates = this.loadDefaultButtonStates();
            this.sessionButtonStates = { ...this.defaultButtonStates };
            this.config = {
                skipLive: { enabled: this.getDefaultEnabledState('skipLive'), key: 'skipLive' },
                autoHighRes: { enabled: this.getDefaultEnabledState('autoHighRes'), key: 'autoHighRes' },
                autoCleanScreen: {
                    enabled: this.loadAutoCleanScreenSetting(),
                    key: 'autoCleanScreen'
                },
                blockKeywords: {
                    enabled: this.getDefaultEnabledState('blockKeywords'),
                    key: 'blockKeywords',
                    keywords: this.loadKeywords(),
                    keywordScopes: this.loadKeywordScopes(),
                    pressR: this.loadPressRSetting(),
                    blockName: this.loadBlockNameSetting(),
                    blockDesc: this.loadBlockDescSetting(),
                    blockTags: this.loadBlockTagsSetting(),
                    blockAIGenerated: this.loadBlockAIGeneratedSetting(),
                    blockAIContained: this.loadBlockAIContainedSetting(),
                    blockShopping: this.loadBlockShoppingSetting(),
                    blockAIDeclared: this.loadBlockAIDeclaredSetting(),
                    blockPersonalOpinion: this.loadBlockPersonalOpinionSetting(),
                    blockFictional: this.loadBlockFictionalSetting()
                },
                skipAd: { enabled: this.getDefaultEnabledState('skipAd'), key: 'skipAd' },
                onlyResolution: {
                    enabled: this.getDefaultEnabledState('onlyResolution'),
                    key: 'onlyResolution',
                    resolution: this.loadTargetResolution()
                },
                aiPreference: {
                    enabled: this.getDefaultEnabledState('aiPreference'),
                    key: 'aiPreference',
                    content: this.loadAiContent(),
                    ...this.loadAiProviders(),
                    autoLike: this.loadAutoLikeSetting()
                },
                speedMode: {
                    enabled: this.getDefaultEnabledState('speedMode'),
                    key: 'speedMode',
                    seconds: this.loadSpeedSeconds(),
                    mode: this.loadSpeedModeType(),
                    minSeconds: this.loadSpeedMinSeconds(),
                    maxSeconds: this.loadSpeedMaxSeconds()
                }
            };
        }

        loadDefaultButtonStates() {
            let savedStates = {};
            try {
                savedStates = JSON.parse(settingsStorage.getItem('douyin_default_toggle_states') || '{}');
            } catch (error) {
                savedStates = {};
            }

            const states = {};
            Object.keys(this.defaultToggleStatesFallback).forEach(key => {
                states[key] = this.normalizeDefaultButtonState(key, savedStates[key]);
            });
            Object.keys(this.defaultVisibilityStatesFallback).forEach(key => {
                states[key] = this.normalizeDefaultButtonState(key, savedStates[key]);
            });
            return states;
        }

        isToggleButtonStateKey(key) {
            return key in this.defaultToggleStatesFallback;
        }

        isVisibilityButtonStateKey(key) {
            return key in this.defaultVisibilityStatesFallback;
        }

        normalizeDefaultButtonState(key, value) {
            if (this.isToggleButtonStateKey(key)) {
                if (value === 'enabled' || value === 'disabled' || value === 'hidden') {
                    return value;
                }
                if (typeof value === 'boolean') {
                    return value ? 'enabled' : 'disabled';
                }
                return this.defaultToggleStatesFallback[key];
            }

            if (this.isVisibilityButtonStateKey(key)) {
                if (value === 'visible' || value === 'hidden') {
                    return value;
                }
                if (typeof value === 'boolean') {
                    return value ? 'visible' : 'hidden';
                }
                return this.defaultVisibilityStatesFallback[key];
            }

            return value;
        }

        getDefaultEnabledState(key) {
            return this.sessionButtonStates[key] === 'enabled';
        }

        getDefaultButtonStates() {
            return { ...this.defaultButtonStates };
        }

        getSessionButtonStates() {
            return { ...this.sessionButtonStates };
        }

        isButtonVisibleInCurrentSession(key) {
            const state = this.sessionButtonStates[key];
            if (this.isToggleButtonStateKey(key)) {
                return state !== 'hidden';
            }
            if (this.isVisibilityButtonStateKey(key)) {
                return state === 'visible';
            }
            return true;
        }

        getDefaultEnabledStates() {
            return Object.keys(this.defaultToggleStatesFallback).reduce((states, key) => {
                states[key] = this.defaultButtonStates[key] === 'enabled';
                return states;
            }, {});
        }

        getDefaultKeywordScopes() {
            return {
                name: true,
                desc: true,
                tags: true
            };
        }

        normalizeKeywordScopes(value) {
            const source = value && typeof value === 'object' ? value : {};
            return {
                name: source.name !== false,
                desc: source.desc !== false,
                tags: source.tags !== false
            };
        }

        loadKeywords() {
            let savedKeywords = [];
            try {
                savedKeywords = JSON.parse(settingsStorage.getItem('douyin_blocked_keywords') || '["店", "甄选"]');
            } catch (error) {
                savedKeywords = [];
            }

            return [...new Set(savedKeywords
                .filter(keyword => typeof keyword === 'string')
                .map(keyword => keyword.trim())
                .filter(keyword => keyword.length > 0))];
        }

        loadKeywordScopes() {
            let savedScopes = {};
            try {
                savedScopes = JSON.parse(settingsStorage.getItem('douyin_blocked_keyword_scopes') || '{}');
            } catch (error) {
                savedScopes = {};
            }

            if (!savedScopes || typeof savedScopes !== 'object' || Array.isArray(savedScopes)) {
                return {};
            }

            return Object.keys(savedScopes).reduce((scopes, keyword) => {
                if (typeof keyword === 'string' && keyword.trim()) {
                    scopes[keyword.trim()] = this.normalizeKeywordScopes(savedScopes[keyword]);
                }
                return scopes;
            }, {});
        }

        getKeywordScopes(keyword) {
            const storedScopes = this.config.blockKeywords.keywordScopes || {};
            return this.normalizeKeywordScopes(storedScopes[keyword]);
        }

        isKeywordScopeEnabled(keyword, scope) {
            return this.getKeywordScopes(keyword)[scope] !== false;
        }

        loadAutoCleanScreenSetting() {
            return settingsStorage.getItem('douyin_auto_clean_screen_enabled') === 'true';
        }

        loadSpeedSeconds() {
            const value = parseInt(settingsStorage.getItem('douyin_speed_mode_seconds') || '6', 10);
            return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 6;
        }

        loadSpeedModeType() {
            const mode = settingsStorage.getItem('douyin_speed_mode_type') || 'fixed';
            return mode === 'random' ? 'random' : 'fixed';
        }

        loadSpeedMinSeconds() {
            const value = parseInt(settingsStorage.getItem('douyin_speed_mode_min_seconds') || '5', 10);
            return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 5;
        }

        loadSpeedMaxSeconds() {
            const value = parseInt(settingsStorage.getItem('douyin_speed_mode_max_seconds') || '10', 10);
            return Number.isFinite(value) ? Math.min(Math.max(value, 1), 3600) : 10;
        }

        loadAiContent() {
            return settingsStorage.getItem('douyin_ai_content') || '露脸的美女';
        }

        loadAiProviders() {
            const saved = settingsStorage.getItem('douyin_ai_providers');
            if (saved !== null) return JSON.parse(saved);

            const settings = {
                activeProviderId: settingsStorage.getItem('douyin_ai_provider') || 'ollama',
                providers: [
                    {
                        ...AI_PRESETS.ollama, id: 'ollama',
                        model: settingsStorage.getItem('douyin_ai_model') || AI_PRESETS.ollama.model
                    },
                    {
                        ...AI_PRESETS.zhipu, id: 'zhipu',
                        model: settingsStorage.getItem('douyin_zhipu_model') || AI_PRESETS.zhipu.model,
                        apiKey: settingsStorage.getItem('douyin_zhipu_api_key') || ''
                    }
                ]
            };
            settingsStorage.setItem('douyin_ai_providers', JSON.stringify(settings));
            return settings;
        }

        getAiProvider() {
            const { providers, activeProviderId } = this.config.aiPreference;
            return providers.find(provider => provider.id === activeProviderId);
        }

        loadTargetResolution() {
            return settingsStorage.getItem('douyin_target_resolution') || '4K';
        }

        loadPressRSetting() {
            return settingsStorage.getItem('douyin_press_r_enabled') !== 'false'; // 默认开启
        }

        loadAutoLikeSetting() {
            return settingsStorage.getItem('douyin_auto_like_enabled') !== 'false'; // 默认开启
        }

        loadBlockNameSetting() {
            return settingsStorage.getItem('douyin_block_name_enabled') !== 'false'; // 默认开启
        }

        loadBlockDescSetting() {
            return settingsStorage.getItem('douyin_block_desc_enabled') !== 'false'; // 默认开启
        }

        loadBlockTagsSetting() {
            return settingsStorage.getItem('douyin_block_tags_enabled') !== 'false'; // 默认开启
        }

        saveKeywords(keywords, scopes = {}) {
            const normalizedKeywords = [...new Set(keywords
                .filter(keyword => typeof keyword === 'string')
                .map(keyword => keyword.trim())
                .filter(keyword => keyword.length > 0))];
            const normalizedScopes = normalizedKeywords.reduce((result, keyword) => {
                result[keyword] = this.normalizeKeywordScopes(scopes[keyword]);
                return result;
            }, {});

            this.config.blockKeywords.keywords = normalizedKeywords;
            this.config.blockKeywords.keywordScopes = normalizedScopes;
            settingsStorage.setItem('douyin_blocked_keywords', JSON.stringify(normalizedKeywords));
            settingsStorage.setItem('douyin_blocked_keyword_scopes', JSON.stringify(normalizedScopes));
        }

        saveAutoCleanScreenSetting(enabled) {
            this.config.autoCleanScreen.enabled = enabled;
            settingsStorage.setItem('douyin_auto_clean_screen_enabled', enabled.toString());
        }

        saveSpeedSeconds(seconds) {
            this.config.speedMode.seconds = seconds;
            settingsStorage.setItem('douyin_speed_mode_seconds', seconds.toString());
        }

        saveSpeedModeType(mode) {
            this.config.speedMode.mode = mode;
            settingsStorage.setItem('douyin_speed_mode_type', mode);
        }

        saveSpeedModeRange(minSeconds, maxSeconds) {
            this.config.speedMode.minSeconds = minSeconds;
            this.config.speedMode.maxSeconds = maxSeconds;
            settingsStorage.setItem('douyin_speed_mode_min_seconds', minSeconds.toString());
            settingsStorage.setItem('douyin_speed_mode_max_seconds', maxSeconds.toString());
        }

        saveAiContent(content) {
            this.config.aiPreference.content = content;
            settingsStorage.setItem('douyin_ai_content', content);
        }

        saveAiProviders(providers, activeProviderId) {
            const settings = { providers, activeProviderId };
            settingsStorage.setItem('douyin_ai_providers', JSON.stringify(settings));
            Object.assign(this.config.aiPreference, settings);
        }

        saveTargetResolution(resolution) {
            this.config.onlyResolution.resolution = resolution;
            settingsStorage.setItem('douyin_target_resolution', resolution);
        }

        savePressRSetting(enabled) {
            this.config.blockKeywords.pressR = enabled;
            settingsStorage.setItem('douyin_press_r_enabled', enabled.toString());
        }

        saveAutoLikeSetting(enabled) {
            this.config.aiPreference.autoLike = enabled;
            settingsStorage.setItem('douyin_auto_like_enabled', enabled.toString());
        }

        saveBlockNameSetting(enabled) {
            this.config.blockKeywords.blockName = enabled;
            settingsStorage.setItem('douyin_block_name_enabled', enabled.toString());
        }

        saveBlockDescSetting(enabled) {
            this.config.blockKeywords.blockDesc = enabled;
            settingsStorage.setItem('douyin_block_desc_enabled', enabled.toString());
        }

        saveBlockTagsSetting(enabled) {
            this.config.blockKeywords.blockTags = enabled;
            settingsStorage.setItem('douyin_block_tags_enabled', enabled.toString());
        }

        loadBlockAIGeneratedSetting() {
            return settingsStorage.getItem('douyin_block_ai_generated_enabled') === 'true';
        }

        saveBlockAIGeneratedSetting(enabled) {
            this.config.blockKeywords.blockAIGenerated = enabled;
            settingsStorage.setItem('douyin_block_ai_generated_enabled', enabled.toString());
        }

        loadBlockAIContainedSetting() {
            return settingsStorage.getItem('douyin_block_ai_contained_enabled') === 'true';
        }

        saveBlockAIContainedSetting(enabled) {
            this.config.blockKeywords.blockAIContained = enabled;
            settingsStorage.setItem('douyin_block_ai_contained_enabled', enabled.toString());
        }

        loadBlockShoppingSetting() {
            return settingsStorage.getItem('douyin_block_shopping_enabled') === 'true';
        }

        saveBlockShoppingSetting(enabled) {
            this.config.blockKeywords.blockShopping = enabled;
            settingsStorage.setItem('douyin_block_shopping_enabled', enabled.toString());
        }

        loadBlockAIDeclaredSetting() {
            return settingsStorage.getItem('douyin_block_ai_declared_enabled') === 'true';
        }

        saveBlockAIDeclaredSetting(enabled) {
            this.config.blockKeywords.blockAIDeclared = enabled;
            settingsStorage.setItem('douyin_block_ai_declared_enabled', enabled.toString());
        }

        loadBlockPersonalOpinionSetting() {
            return settingsStorage.getItem('douyin_block_personal_opinion_enabled') === 'true';
        }

        saveBlockPersonalOpinionSetting(enabled) {
            this.config.blockKeywords.blockPersonalOpinion = enabled;
            settingsStorage.setItem('douyin_block_personal_opinion_enabled', enabled.toString());
        }

        loadBlockFictionalSetting() {
            return settingsStorage.getItem('douyin_block_fictional_enabled') === 'true';
        }

        saveBlockFictionalSetting(enabled) {
            this.config.blockKeywords.blockFictional = enabled;
            settingsStorage.setItem('douyin_block_fictional_enabled', enabled.toString());
        }

        saveDefaultEnabledState(key, enabled) {
            if (!this.isToggleButtonStateKey(key)) {
                return;
            }
            this.defaultButtonStates[key] = enabled ? 'enabled' : 'disabled';
            settingsStorage.setItem('douyin_default_toggle_states', JSON.stringify(this.defaultButtonStates));
        }

        saveDefaultEnabledStates(states) {
            Object.keys(states).forEach(key => {
                if (this.isToggleButtonStateKey(key) || this.isVisibilityButtonStateKey(key)) {
                    this.defaultButtonStates[key] = this.normalizeDefaultButtonState(key, states[key]);
                }
            });
            settingsStorage.setItem('douyin_default_toggle_states', JSON.stringify(this.defaultButtonStates));
        }

        applyButtonStatesToCurrentSession(states) {
            Object.keys(states).forEach(key => {
                if (!this.isToggleButtonStateKey(key) && !this.isVisibilityButtonStateKey(key)) {
                    return;
                }

                const normalizedState = this.normalizeDefaultButtonState(key, states[key]);
                this.sessionButtonStates[key] = normalizedState;

                if (this.isToggleButtonStateKey(key) && this.config[key]) {
                    this.config[key].enabled = normalizedState === 'enabled';
                }
            });
        }

        get(key) {
            return this.config[key];
        }

        setEnabled(key, value) {
            if (this.config[key]) {
                this.config[key].enabled = value;
            }
        }

        isEnabled(key) {
            return this.config[key]?.enabled || false;
        }
    }

    // ========== DOM选择器常量 ==========
