// LLM HTTP 공급자 (브라우저 PWA와 서버가 함께 쓰는 모듈)
// Anthropic, OpenAI, Google Gemini, Ollama, OpenAI 호환. (Claude CLI 는 서버 전용: server/llm.js)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NCSLlm = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PROVIDERS = {
    anthropic: {
      label: 'Anthropic Claude (API)',
      needsKey: true,
      models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
    },
    openai: {
      label: 'OpenAI (API)',
      needsKey: true,
      models: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4o'],
    },
    gemini: {
      label: 'Google Gemini (API)',
      needsKey: true,
      models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
    },
    ollama: {
      label: 'Ollama (로컬)',
      needsKey: false,
      needsBaseUrl: true,
      models: ['llama3.1', 'qwen2.5', 'gemma2', 'exaone3.5'],
    },
    'openai-compatible': {
      label: 'OpenAI 호환 API (LM Studio, vLLM 등)',
      needsKey: false,
      needsBaseUrl: true,
      models: [],
    },
  };

  async function fetchJson(url, opts, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { json = null; }
      if (!res.ok) {
        const msg = (json && json.error && (json.error.message || json.error)) || text.slice(0, 500);
        throw new Error(`HTTP ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      }
      return json;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`요청 시간 초과 (${Math.round(timeoutMs / 1000)}초)`);
      // 브라우저에서 CORS·네트워크 오류는 "Failed to fetch" 로만 보인다
      if (e instanceof TypeError && typeof window !== 'undefined') throw new Error(`서버에 연결할 수 없습니다 (${url.split('/').slice(0, 3).join('/')}). 인터넷 연결 또는 주소·CORS 허용 설정을 확인하세요.`);
      throw e;
    } finally { clearTimeout(t); }
  }

  const trimSlash = (u) => (u || '').replace(/\/+$/, '');
  // 브라우저에서 Anthropic API 를 직접 호출할 때 필요한 헤더
  const anthropicHeaders = (key, browser) => {
    const h = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    if (browser) h['anthropic-dangerous-direct-browser-access'] = 'true';
    return h;
  };

  /**
   * 프롬프트를 보내고 텍스트 응답을 받는다.
   * @param {{system:string, user:string}} prompt
   * @param {object} s 설정
   * @param {{browser?:boolean}} [env]
   */
  async function complete(prompt, s, env = {}) {
    const provider = s.provider;
    const model = s.models[provider];
    const timeoutMs = (s.timeoutSec || 300) * 1000;
    const temperature = Number(s.temperature ?? 0.7);
    const maxTokens = Number(s.maxTokens || 8000);
    if (!model) throw new Error('모델이 지정되지 않았습니다. 설정에서 모델을 선택하세요.');

    switch (provider) {
      case 'anthropic': {
        const key = s.apiKeys.anthropic;
        if (!key) throw new Error('Anthropic API 키가 설정되지 않았습니다.');
        const j = await fetchJson('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...anthropicHeaders(key, env.browser) },
          body: JSON.stringify({
            model, max_tokens: maxTokens, temperature,
            system: prompt.system,
            messages: [{ role: 'user', content: prompt.user }],
          }),
        }, timeoutMs);
        return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
      }
      case 'openai':
      case 'openai-compatible': {
        const base = provider === 'openai' ? 'https://api.openai.com/v1' : trimSlash(s.baseUrls['openai-compatible']);
        const key = s.apiKeys[provider];
        if (provider === 'openai' && !key) throw new Error('OpenAI API 키가 설정되지 않았습니다.');
        const body = {
          model,
          messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
        };
        // 최신 OpenAI 추론 모델은 temperature/max_tokens 대신 max_completion_tokens 사용
        if (provider === 'openai' && /^(gpt-5|o\d)/.test(model)) body.max_completion_tokens = maxTokens;
        else { body.max_tokens = maxTokens; body.temperature = temperature; }
        const headers = { 'content-type': 'application/json' };
        if (key) headers.authorization = `Bearer ${key}`;
        const j = await fetchJson(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs);
        return (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      }
      case 'gemini': {
        const key = s.apiKeys.gemini;
        if (!key) throw new Error('Gemini API 키가 설정되지 않았습니다.');
        const j = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: prompt.system }] },
            contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
            generationConfig: { temperature, maxOutputTokens: maxTokens, responseMimeType: 'application/json' },
          }),
        }, timeoutMs);
        const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
        return parts.map((p) => p.text || '').join('');
      }
      case 'ollama': {
        const base = trimSlash(s.baseUrls.ollama);
        const j = await fetchJson(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model, stream: false, format: 'json',
            options: { temperature, num_predict: maxTokens, num_ctx: 32768 },
            messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
          }),
        }, timeoutMs);
        return (j.message && j.message.content) || '';
      }
      default:
        throw new Error(`알 수 없는 공급자: ${provider}`);
    }
  }

  /** 공급자에서 사용 가능한 모델 목록 조회 (실패 시 기본 목록) */
  async function listModels(provider, s, env = {}) {
    const fallback = (PROVIDERS[provider] && PROVIDERS[provider].models) || [];
    const t = 15000;
    try {
      switch (provider) {
        case 'anthropic': {
          if (!s.apiKeys.anthropic) return { models: fallback, source: 'default' };
          const j = await fetchJson('https://api.anthropic.com/v1/models?limit=100', { headers: anthropicHeaders(s.apiKeys.anthropic, env.browser) }, t);
          return { models: j.data.map((m) => m.id), source: 'api' };
        }
        case 'openai': {
          if (!s.apiKeys.openai) return { models: fallback, source: 'default' };
          const j = await fetchJson('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${s.apiKeys.openai}` } }, t);
          const ids = j.data.map((m) => m.id).filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding)/.test(id)).sort();
          return { models: ids, source: 'api' };
        }
        case 'gemini': {
          if (!s.apiKeys.gemini) return { models: fallback, source: 'default' };
          const j = await fetchJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': s.apiKeys.gemini } }, t);
          const ids = j.models.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
          return { models: ids, source: 'api' };
        }
        case 'ollama': {
          const j = await fetchJson(`${trimSlash(s.baseUrls.ollama)}/api/tags`, {}, t);
          return { models: j.models.map((m) => m.name), source: 'api' };
        }
        case 'openai-compatible': {
          const headers = s.apiKeys['openai-compatible'] ? { authorization: `Bearer ${s.apiKeys['openai-compatible']}` } : {};
          const j = await fetchJson(`${trimSlash(s.baseUrls['openai-compatible'])}/models`, { headers }, t);
          return { models: j.data.map((m) => m.id), source: 'api' };
        }
        default:
          return { models: fallback, source: 'default' };
      }
    } catch (e) {
      return { models: fallback, source: 'default', error: e.message };
    }
  }

  async function testConnection(completeFn) {
    const started = Date.now();
    const text = await completeFn({ system: 'You are a connection test. Reply with JSON only.', user: '{"ping":1} 에 대해 {"pong":1} 만 출력하세요.' });
    return { ok: true, reply: text.slice(0, 200), ms: Date.now() - started };
  }

  return { PROVIDERS, complete, listModels, testConnection, fetchJson };
});
