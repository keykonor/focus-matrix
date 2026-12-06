const providers = {
  zhipu: { endpoint:'https://open.bigmodel.cn/api/paas/v4/chat/completions', key:'ZHIPUAI_API_KEY' },
  deepseek: { endpoint:'https://api.deepseek.com/chat/completions', key:'DEEPSEEK_API_KEY' },
};
const tasks = ['text', 'document', 'ocr', 'voice'];
const modelIdPattern = /^[a-z0-9][a-z0-9.-]{0,79}$/;
const visionModels = new Set(['glm-5.3-flash','glm-5.3-flashx','deepseek-flash']);
const visionModel = model => model.vision ?? visionModels.has(model.upstream);

export function rankModels(models, packs, { task, inputTokens, now, available, vision = false }) {
  const quality = model => {
    const configured = model.quality?.[vision ? 'vision' : task];
    if (Number.isFinite(configured)) return configured;
    return vision && model.upstream === 'glm-5.3-flashx' ? 1 : 0;
  };
  const candidates = [];
  for (const model of models) {
    if (!model.enabled || !available(model.provider) || (vision && !visionModel(model)) ||
        (!model.tasks.includes(task) && !(task === 'voice' && model.tasks.includes('text'))) ||
        model.max_input < inputTokens || Number(model.unavailable_until) > now) continue;
    const reserved = inputTokens + model.max_output;
    const pack = packs.filter(pack => pack.provider === model.provider && pack.model_ids.includes(model.id) &&
      Number(pack.remaining_tokens) >= reserved && Number(pack.expires_at) > now + 55_000)
      .sort((a,b) => Number(a.expires_at) - Number(b.expires_at))[0];
    if (!pack && !model.paid_allowed) continue;
    const tier = (pack ? 0 : 2) + (model.provider === 'zhipu' ? 0 : 1);
    const cost = (inputTokens * model.input_price + model.max_output * model.output_price) / 1_000_000;
    candidates.push({ ...model, pack, reserved, tier, cost });
  }
  return candidates.sort((a,b) => a.tier - b.tier ||
    (a.pack && b.pack ? Number(a.pack.expires_at) - Number(b.pack.expires_at) : 0) ||
    quality(b) - quality(a) ||
    (task === 'text' ? 0 : a.latency_ms - b.latency_ms) || a.cost - b.cost ||
    a.latency_ms - b.latency_ms || a.id.localeCompare(b.id));
}

export function completionRequest(model, input, instructions) {
  const { images, ...text } = input;
  const content = images ? [{ type:'text', text:JSON.stringify(text) }, ...images.map(url => ({ type:'image_url', image_url:{url} }))]
    : JSON.stringify(text);
  return {
    model: model.upstream,
    messages: [
      { role:'system', content:instructions },
      { role:'user', content },
    ],
    stream:false,
    response_format:{ type:'json_object' },
    max_tokens:model.max_output,
    thinking:{ type:model.reasoning === 'disabled' ? 'disabled' : 'enabled' },
    ...(model.reasoning === 'low' ? { reasoning_effort:'low' } : {}),
  };
}

function eventObject(value, imageCount) {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 64000) return null;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed?.events) || parsed.events.length > 24 || parsed.events.some(event =>
      !['event','deadline'].includes(event?.kind) || typeof event.title !== 'string' || !event.title.trim())) return null;
    if (imageCount && (!Array.isArray(parsed.imageSources) || parsed.imageSources.length !== imageCount ||
      parsed.imageSources.some(text => typeof text !== 'string' || text.length > 12000) ||
      !parsed.imageSources.some(text => text.trim()))) return null;
    return parsed;
  } catch { return null; }
}

const result = (status, body) => ({ status, body });

export function createAiRoutes(store, instructions, env = process.env, fetcher = fetch) {
  const available = provider => Boolean(env[providers[provider]?.key]?.trim());

  async function models() {
    const { catalog, packs } = await store.catalog();
    const usable = new Set(tasks.flatMap(task => rankModels(catalog, packs,
      { task, inputTokens:4096, now:Date.now(), available }).map(model => model.id)));
    return result(200,{ models:catalog.filter(model => model.enabled).map(model => ({
      id:model.id, label:model.label, provider:model.provider, available:usable.has(model.id),
      vision:visionModel(model) && model.tasks.includes('ocr'),
      reason: usable.has(model.id) ? undefined : !available(model.provider) ? '待配置 API Key' :
        Number(model.unavailable_until) > Date.now() ? '暂不可用' : '额度不足或待配置',
    })) });
  }

  async function extract(payload) {
    const { selection, task, input } = payload ?? {};
    const { images, ...text } = input ?? {};
    const vision = images !== undefined;
    if (!tasks.includes(task) || typeof selection !== 'string' ||
        !modelIdPattern.test(selection) || typeof input?.source !== 'string' ||
        (!vision && !input.source.trim()) || !/^\d{4}-\d{2}-\d{2}$/.test(input.reference) || !Array.isArray(input.calendar) ||
        Buffer.byteLength(JSON.stringify(text)) > 100_000 || (vision && (task !== 'ocr' || !Array.isArray(images) ||
          !images.length || images.length > 8 || images.some(image => typeof image !== 'string' || image.length > 2_100_000 ||
          !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image))))) {
      return result(400,{ error:'提取参数无效或正文过长。' });
    }
    const { catalog, packs } = await store.catalog();
    const now = Date.now();
    // Reserve a conservative token estimate before consumption can race another function.
    const inputTokens = Buffer.byteLength(JSON.stringify(text)) + Buffer.byteLength(instructions) + 256 + (images?.length ?? 0) * 4096;
    const choices = rankModels(catalog,packs,{ task,inputTokens,now,available,vision })
      .filter(model => selection === 'recommended' ? model.provider === 'zhipu' : model.id === selection);
    const deadline = now + 52_000;
    let failure;
    let attempts = 0;
    const aggregateUsage = {prompt_tokens:0,completion_tokens:0,total_tokens:0};
    for (const model of choices) {
      const remaining = deadline - Date.now();
      if (remaining < 1600) break;
      const reservation = await store.reserve(model);
      if (!reservation) continue;
      attempts++;
      const started = Date.now();
      let events = null;
      let usage = null;
      let status = 503;
      try {
        const source = providers[model.provider];
        const response = await fetcher(source.endpoint,{
          method:'POST', redirect:'error', signal:AbortSignal.timeout(Math.min(24_000,remaining-1000)),
          headers:{ Authorization:'Bearer ' + env[source.key].trim(), 'Content-Type':'application/json' },
          body:JSON.stringify(completionRequest(model,input,instructions)),
        });
        status = response.status;
        if (response.ok) {
          const body = await response.json();
          usage = body.usage ?? null;
          if (usage) for (const key of Object.keys(aggregateUsage)) {
            if (Number.isSafeInteger(usage[key]) && usage[key] >= 0) aggregateUsage[key] += usage[key];
          }
          if (body.choices?.[0]?.finish_reason === 'stop') events = eventObject(body.choices[0].message?.content,images?.length);
          if (!events) status = 502;
        } else {
          await response.body?.cancel();
        }
      } catch { status = 503; }
      await store.complete(reservation,{ status, latency:Date.now()-started, usage });
      if (events) return result(200,{ modelId:model.id, modelLabel:model.label, output:JSON.stringify(events), attempts, usage:aggregateUsage });
      failure = ({
        401:'模型凭据无效，请核对开放平台 API Key。',
        402:'模型服务余额不足，请核对平台额度。',
        403:'模型服务拒绝了请求，请核对开放权限。',
        429:'模型请求达到平台限额，请稍后重试。',
      })[status];
    }
    return choices.length
      ? result(503,{ error:failure ?? '云端模型暂未返回有效结果，请稍后重试或切换模型。' })
      : result(503,{ error:selection === 'recommended' ?
        '智谱推荐模型当前不可用或额度不足，请切换模型。' : '所选云端模型当前不可用或额度不足，请切换模型。' });
  }

  return { models, extract };
}
