export const AI_PRESETS = {
    ollama: { name: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3-vl:4b', apiKey: '' },
    zhipu: { name: '智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6v-flash', apiKey: '' },
    basalt: { name: 'BASALT', baseUrl: 'http://127.0.0.1:8081/v1', model: 'qwen4-35b-a3b', apiKey: '' }
};

export function validateProvider({ name, baseUrl, model, apiKey }) {
    if (!name || !model) throw new Error('请填写名称和视觉模型');
    if (!/^https?:\/\//i.test(baseUrl) || !URL.canParse(baseUrl)) throw new Error('请输入完整的 HTTP 或 HTTPS 地址');
    if ([AI_PRESETS.zhipu.baseUrl, AI_PRESETS.basalt.baseUrl].includes(baseUrl) && !apiKey) {
        throw new Error('请填写 API Key');
    }
}

function postChat(url, headers, body) {
    if (!['localhost', '127.0.0.1', 'open.bigmodel.cn'].includes(url.hostname)) {
        return fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(60000) });
    }
    return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
            method: 'POST', url: url.href, headers, data: body, anonymous: true, timeout: 60000,
            onload: res => resolve(new Response(res.responseText, { status: res.status })),
            onerror: () => reject(new Error(`无法连接 ${url.origin}，请检查服务和油猴访问权限`)),
            ontimeout: () => reject(new Error('AI 请求超时（60 秒）'))
        });
    });
}

export async function classifyImage(provider, content, imageUrl) {
    validateProvider(provider);
    const { model, baseUrl, apiKey } = provider;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const response = await postChat(new URL(`${baseUrl}/chat/completions`), headers, JSON.stringify({
        model,
        stream: false,
        messages: [{
            role: 'user',
            content: [
                { type: 'text', text: `这是${content}吗?回答『是』或者『不是』,不要说任何多余的字符` },
                { type: 'image_url', image_url: { url: imageUrl } }
            ]
        }]
    }));
    if (!response.ok) {
        const rawResponse = await response.text();
        let error;
        try {
            error = JSON.parse(rawResponse).error;
        } catch {
            // 非 JSON 错误直接展示原文。
        }
        throw Object.assign(new Error(error?.message || rawResponse || `HTTP ${response.status}`), {
            status: response.status, code: error?.code, rawResponse
        });
    }
    const result = await response.json();
    return result.choices[0].message.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}
