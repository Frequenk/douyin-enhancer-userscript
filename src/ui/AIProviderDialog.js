import { AI_PRESETS, classifyImage, validateProvider } from '../ai/AIProviders.js';

function testImage() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 128, 128);
    return canvas.toDataURL('image/jpeg');
}

export function showAIProviderDialog(ui, factory) {
    const ai = ui.config.get('aiPreference');
    const providers = [...ai.providers];
    let activeId = ai.activeProviderId;
    let editingId;
    const presets = { ...AI_PRESETS, custom: { name: '', model: '', baseUrl: '', apiKey: '' } };
    const content = `
        <style>
            .ai-preference-dialog {width:min(420px,90vw);max-height:88vh;overflow:auto;box-sizing:border-box;color:white;font-size:14px}
            .ai-preference-dialog section {display:grid;gap:12px}
            .ai-preference-dialog [hidden] {display:none!important}
            .ai-preference-dialog .ai-row {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
            .ai-preference-dialog .ai-item {background:#ffffff0e;border-radius:8px;padding:10px;margin-bottom:6px}
            .ai-preference-dialog button {cursor:pointer;color:white;background:#ffffff19;padding:5px 9px;border:0;border-radius:5px}
            .ai-preference-dialog button:hover {background:#ffffff33}
            .ai-preference-dialog button:disabled {opacity:.45;cursor:default}
            .ai-preference-dialog input:not([type=radio],[type=checkbox]) {box-sizing:border-box;width:100%;padding:8px;margin-top:5px;background:#ffffff15;border:1px solid #ffffff40;color:white;border-radius:5px}
            .ai-preference-dialog input {accent-color:#fe2c55}
            .ai-preference-dialog small {display:block;color:#bbb;line-height:1.6;overflow-wrap:anywhere}
        </style>
        <section class="ai-main">
            <div class="ai-row" style="justify-content:space-between">AI 提供商<button class="ai-add">＋ 添加提供商</button></div>
            <div class="ai-list"></div>
            <label>想看什么内容？<input class="ai-content-input" placeholder="例如：风景、猫咪"></label>
            <label><input type="checkbox" class="auto-like-checkbox"> 判定为喜欢时自动点赞（Z 键）</label>
        </section>
        <section class="ai-editor" hidden>
            <div class="ai-row">${Object.entries(presets).map(([id, p]) =>
                `<button data-preset="${id}">${p.name || '自定义'}</button>`).join('')}</div>
            <label>名称<input name="name"></label>
            <label>Base URL<input name="baseUrl" placeholder="https://example.com/v1"></label>
            <small>自动追加 /chat/completions。请仅使用可信地址。</small>
            <label>API Key（按服务要求填写）<input name="apiKey" type="password" autocomplete="off"></label>
            <small>密钥以明文保存，开启目录同步后会写入设置文件。</small>
            <label>视觉模型<input name="model" list="ai-model-options"></label>
            <datalist id="ai-model-options"></datalist>
            <div class="ai-row"><button class="ai-test">测试连接</button><button class="ai-guide">智谱注册教程</button></div>
            <small class="ai-result" role="status"></small>
            <div class="ai-row"><button class="ai-apply" style="background:#fe2c55">应用到列表</button><button class="ai-back">取消编辑</button></div>
        </section>
        <small class="ai-error" role="alert" style="color:#ff8297"></small>
    `;
    const dialog = factory.createDialog('ai-preference-dialog', '设置 AI 喜好', content, () => {
        const contentValue = preference.value.trim();
        const selected = providers.find(p => p.id === activeId);
        try {
            if (!contentValue) throw new Error('请输入想看的内容');
            validateProvider(selected);
        } catch (error) {
            warning.textContent = error.message;
            return false;
        }
        ui.config.saveAiProviders(providers, activeId);
        ui.config.saveAiContent(contentValue);
        ui.config.saveAutoLikeSetting(autoLike.checked);
        ui.onAiSettingsSaved();
        ui.notificationManager.showMessage(`🤖 AI 喜好已保存 · ${selected.name}`);
        return true;
    });
    if (!dialog) return;
    const find = selector => dialog.querySelector(selector);
    const main = find('.ai-main');
    const editor = find('.ai-editor');
    const footer = find('.dialog-confirm').parentElement;
    const list = find('.ai-list');
    const preference = find('.ai-content-input');
    const autoLike = find('.auto-like-checkbox');
    const warning = find('.ai-error');
    const result = find('.ai-result');
    const test = find('.ai-test');
    const fields = [...editor.querySelectorAll('input')];
    preference.value = ai.content;
    autoLike.checked = ai.autoLike;
    find('.dialog-confirm').textContent = '保存';
    dialog.addEventListener('click', e => e.stopPropagation());

    function renderList() {
        editor.hidden = true;
        main.hidden = footer.hidden = false;
        warning.textContent = '';
        list.replaceChildren();
        for (const provider of providers) {
            const row = document.createElement('div');
            row.className = 'ai-row ai-item';
            row.innerHTML = `
                <label class="ai-row" style="flex:1;min-width:0;cursor:pointer">
                    <input type="radio" name="dy-ai-provider">
                    <span style="flex:1;overflow-wrap:anywhere">${factory.escapeHtml(provider.name)}<small>${factory.escapeHtml(provider.model)}</small></span>
                </label>
                <button class="edit">编辑</button><button class="remove">删除</button>`;
            const radio = row.querySelector('input');
            radio.checked = provider.id === activeId;
            radio.onchange = () => {
                activeId = provider.id;
                warning.textContent = '';
            };
            row.querySelector('.edit').onclick = () => openEditor(provider);
            const remove = row.querySelector('.remove');
            remove.disabled = providers.length === 1;
            if (remove.disabled) remove.title = '请至少保留一个提供商';
            remove.onclick = () => {
                providers.splice(providers.indexOf(provider), 1);
                if (activeId === provider.id) activeId = providers[0].id;
                renderList();
            };
            list.append(row);
        }
    }

    function updateHints() {
        const url = find('[name=baseUrl]').value.trim().replace(/\/+$/, '');
        const models = {
            [AI_PRESETS.ollama.baseUrl]: ['qwen3-vl:4b', 'qwen2.5vl:7b'],
            [AI_PRESETS.zhipu.baseUrl]: ['glm-4.6v-flash', 'glm-4.6v-flashx', 'glm-4.6v'],
            [AI_PRESETS.basalt.baseUrl]: [AI_PRESETS.basalt.model]
        };
        find('#ai-model-options').replaceChildren(...(models[url] || []).map(model => new Option(model, model)));
        find('.ai-guide').hidden = url !== AI_PRESETS.zhipu.baseUrl;
        warning.textContent = result.textContent = '';
    }

    function fill(provider) {
        for (const field of fields) field.value = provider[field.name];
        updateHints();
    }

    function openEditor(provider) {
        editingId = provider.id;
        main.hidden = footer.hidden = true;
        editor.hidden = false;
        fill(provider);
    }

    function readProvider() {
        const provider = Object.fromEntries(fields.map(field => [field.name, field.value.trim()]));
        provider.baseUrl = provider.baseUrl.replace(/\/+$/, '');
        validateProvider(provider);
        return provider;
    }

    find('.ai-add').onclick = () => openEditor(presets.custom);
    find('.ai-back').onclick = renderList;
    find('.ai-guide').onclick = () => factory.showZhipuGuideDialog();
    for (const button of editor.querySelectorAll('[data-preset]')) {
        button.onclick = () => fill(presets[button.dataset.preset]);
    }
    editor.oninput = updateHints;
    find('.ai-apply').onclick = () => {
        try {
            const provider = readProvider();
            if (editingId) {
                providers[providers.findIndex(p => p.id === editingId)] = { ...provider, id: editingId };
            } else {
                activeId = crypto.randomUUID();
                providers.push({ ...provider, id: activeId });
            }
            renderList();
        } catch (error) {
            warning.textContent = error.message;
        }
    };
    test.onclick = async () => {
        warning.textContent = '';
        test.disabled = true;
        result.textContent = '正在发送纯红色测试图片…';
        try {
            const answer = await classifyImage(readProvider(), '红色图片', testImage());
            if (answer !== '是' && answer !== '不是') throw new Error(`模型未按要求回答“是”或“不是”：${answer}`);
            if (result.textContent) result.textContent = answer === '是' ? '连接成功，图片识别正确' : '已连接，模型未正确识别红色图片';
        } catch (error) {
            if (result.textContent) result.textContent = error.message;
        } finally {
            test.disabled = false;
        }
    };
    renderList();
}
