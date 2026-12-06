import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const allTasks = ['text','document','ocr'];
const commonModel = { enabled:true, tasks:allTasks, max_input:100000, max_output:4096 };
const systemModels = [
  { ...commonModel, id:'glm-5.3-flash', label:'GLM-5.3-Flash', provider:'zhipu', upstream:'glm-5.3-flash',
    reasoning:'low', input_price:0.8, output_price:2.8, latency_ms:6500 },
  { ...commonModel, id:'glm-5.3-flashx', label:'GLM-5.3-FlashX', provider:'zhipu', upstream:'glm-5.3-flashx',
    reasoning:'low', input_price:2, output_price:7, latency_ms:4000 },
  { ...commonModel, id:'deepseek-flash', label:'DeepSeek V4.1 Flash', provider:'deepseek', upstream:'deepseek-flash',
    reasoning:'disabled', input_price:2, output_price:8, latency_ms:5500, paid_allowed:true },
];

async function readJson(path, defaults) {
  try { return JSON.parse(await readFile(path,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return defaults; throw error; }
}

async function deepSeekBalance() {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return { CNY:0, USD:0 };
  try {
    const response = await fetch('https://api.deepseek.com/user/balance',{ redirect:'error',
      headers:{ Authorization:'Bearer ' + key }, signal:AbortSignal.timeout(5000) });
    if (!response.ok) return {};
    const data = await response.json();
    if (!data.is_available) return {};
    return Object.fromEntries(data.balance_infos.map(balance => [balance.currency, Number(balance.total_balance)]));
  } catch { return {}; }
}

async function localAiStore(directory, selection) {
  const configPath = join(directory,'models.json');
  const statsPath = join(directory,'usage.json');
  const configuration = await readJson(configPath,{});
  const models = configuration.models ?? systemModels;
  const packs = configuration.packs ?? [];
  const usage = await readJson(statsPath,{ models:{}, used:{}, monthly:{} });
  const month = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(Date.now());
  const paidBudget = configuration.monthlyBudgetCny ?? 5;
  if (!Array.isArray(models) || !Array.isArray(packs) || !Number.isFinite(paidBudget) || paidBudget < 0) {
    throw Error('Invalid local AI configuration');
  }
  const balance = selection !== 'recommended' && models.some(model => model.enabled && model.provider === 'deepseek' &&
    (!selection || selection === model.id)) ? await deepSeekBalance() : {};
  const supported = models.filter(model => ['zhipu','deepseek'].includes(model.provider) &&
    typeof model.id === 'string' && modelIdPattern.test(model.id) && model.id !== 'recommended' && model.id !== 'local' &&
    typeof model.label === 'string' && model.label.length <= 80 && typeof model.upstream === 'string' &&
    Array.isArray(model.tasks) && Number.isInteger(model.max_output) && model.max_output >= 300 && model.max_output <= 16000 &&
    model.input_price >= 0 && model.output_price >= 0 && ['low','disabled'].includes(model.reasoning));
  const catalog = supported.map(model => {
    const recent = usage.models[model.id];
    return { ...model, paid_allowed: model.provider === 'deepseek' && model.paid_allowed &&
        (balance.CNY > 0 || balance.USD > 0) && (usage.monthly[month] ?? 0) < paidBudget,
      ...(recent?.latency ? { latency_ms:recent.latency } : {}),
      unavailable_until:recent?.retryAt ?? 0,
    };
  });
  const activePacks = packs.filter(pack => typeof pack.id === 'string' && Array.isArray(pack.model_ids))
    .map(pack => ({ ...pack, expires_at:Date.parse(pack.expiresAt),
      remaining_tokens:pack.tokens - (usage.used[pack.id] ?? 0),
    }));

  async function persist() {
    await mkdir(directory,{ recursive:true });
    const next = join(directory, 'usage-' + randomUUID() + '.tmp');
    await writeFile(next,JSON.stringify(usage),{ flag:'wx', flush:true });
    await rename(next,statsPath);
  }

  return {
    catalog: async () => ({ catalog, packs:activePacks }),
    async reserve(model) {
      if (model.pack) {
        usage.used[model.pack.id] = (usage.used[model.pack.id] ?? 0) + model.reserved;
      } else {
        const withinBalance = balance.CNY > model.cost || (balance.USD > 0 && balance.USD * 6 > model.cost);
        if (!withinBalance || (usage.monthly[month] ?? 0) + model.cost > paidBudget) return;
        usage.monthly = { [month]:(usage.monthly[month] ?? 0) + model.cost };
      }
      await persist();
      return model;
    },
    async complete(model,{status, latency, usage:tokens}) {
      const previous = usage.models[model.id];
      const retryAt = [401,402,403].includes(status) ? Date.now()+180000 :
        [429,502,503].includes(status) ? Date.now()+15000 : 0;
      usage.models[model.id] = {
        latency: status === 200 ? Math.round(previous?.latency ? previous.latency * 0.75 + latency * 0.25 : latency) : previous?.latency,
        retryAt,
      };
      if (model.pack && Number.isInteger(tokens?.total_tokens) && tokens.total_tokens > 0) {
        usage.used[model.pack.id] = Math.max(0,usage.used[model.pack.id] - model.reserved + tokens.total_tokens);
      } else if (!model.pack && Number.isInteger(tokens?.prompt_tokens) && tokens.prompt_tokens >= 0 &&
          Number.isInteger(tokens?.completion_tokens) && tokens.completion_tokens >= 0) {
        const cost = (tokens.prompt_tokens*model.input_price + tokens.completion_tokens*model.output_price)/1_000_000;
        usage.monthly[month] = Math.max(0,usage.monthly[month] - model.cost + cost);
      }
      await persist();
    },
  };
}

let raw = '';
for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk;
try {
  const request = JSON.parse(raw);
  const store = await localAiStore(process.env.FOCUS_MATRIX_AI_DIRECTORY, request.selection);
  const routes = createAiRoutes(store,request.instructions);
  const response = request.action === 'models' ? await routes.models() : await routes.extract(request);
  process.stdout.write(JSON.stringify(response));
} catch {
  process.stdout.write(JSON.stringify({ status:503, body:{ error:'无法读取模型配置或用量记录，请检查本机云端模型配置。' } }));
}
