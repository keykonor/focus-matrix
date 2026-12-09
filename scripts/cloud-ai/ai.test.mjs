import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAiRoutes, completionRequest, rankModels } from './ai.mjs';

const stamp = Date.parse('2026-12-05T10:00:00Z');
const glm = { id:'glm-5.3-flash', provider:'zhipu', upstream:'glm-5.3-flash', enabled:true,
  input_price:0.8, output_price:2.8, latency_ms:1800, max_input:48000, max_output:4096,
  tasks:['text','document'], reasoning:'low' };
const flashx = { ...glm, id:'glm-5.3-flashx', upstream:'glm-5.3-flashx', input_price:2, output_price:7, latency_ms:800 };
const deepseek = { ...glm, id:'deepseek-flash', provider:'deepseek', upstream:'deepseek-flash', reasoning:'disabled', paid_allowed:true };
const gift = { id:'gift', provider:'zhipu', model_ids:[glm.id,flashx.id], remaining_tokens:16000, expires_at:stamp+240000 };
const available = () => true;

test('weekly review accepts narrative output from a configured model', async () => {
  const report = '任务完成\n复核完成。\n\n下周提醒\n准备评审。';
  const routes = createAiRoutes({
    catalog: async () => ({ catalog:[deepseek], packs:[] }),
    reserve: async () => 'reservation',
    complete: async () => {},
  }, '结合本周和下周的记录写复盘。', { DEEPSEEK_API_KEY:'fixture' }, async (_url, options) => {
    assert.match(options.body, /评审/);
    return Response.json({ choices:[{ message:{ content:report } }] });
  });
  const outcome = await routes.extract({ action:'review', selection:'recommended', task:'text',
    input:{ reference:'2026-12-07', source:'下周评审', calendar:[] } });
  assert.equal(outcome.status, 200);
  assert.equal(outcome.body.output, report);
});

test('chooses an eligible Zhipu gift before paid requests, switching based on task and latency', () => {
  const rows = [deepseek, glm, flashx];
  assert.deepEqual(rankModels(rows,[gift],{task:'document',inputTokens:1000,now:stamp,available}).map(m=>m.id),[flashx.id,glm.id,deepseek.id]);
  assert.deepEqual(rankModels(rows,[gift],{task:'text',inputTokens:1000,now:stamp,available}).map(m=>m.id),[glm.id,flashx.id,deepseek.id]);
});

test('rejects expired, insufficient, unsupported, paused and temporarily unavailable choices', () => {
  const rows = [deepseek, glm, { ...flashx, unavailable_until:stamp+30000 }];
  const args = { task:'text',inputTokens:1000,now:stamp,available };
  assert.deepEqual(rankModels(rows,[{...gift, expires_at:stamp}],args).map(m=>m.id),[deepseek.id]);
  assert.deepEqual(rankModels(rows,[{...gift, remaining_tokens:4000}],args).map(m=>m.id),[deepseek.id]);
  assert.deepEqual(rankModels([{...glm,enabled:false},{...deepseek,tasks:['document']}],[gift],args),[]);
});

test('prefers the validated vision model for screenshots in the same eligible resource tier', () => {
  const task = { task:'ocr', inputTokens:1000, now:stamp, available, vision:true };
  const catalog = [{ ...glm, tasks:['ocr'], latency_ms:200 }, { ...flashx, tasks:['ocr'] }];
  assert.equal(rankModels(catalog,[gift],task)[0].id,flashx.id);
  assert.equal(rankModels([{...catalog[0],quality:{vision:2}},catalog[1]],[gift],task)[0].id,glm.id);
});

test('uses each provider’s defaults without forcing reasoning, format or output length', () => {
  const prompt = { reference:'2026-12-05', calendar:[], source:'12 月 8 日开会' };
  const zhipuBody = completionRequest(glm,prompt,'提取日程 JSON');
  const deepseekBody = completionRequest(deepseek,prompt,'提取日程 JSON');
  for (const body of [zhipuBody,deepseekBody]) {
    assert.deepEqual(Object.keys(body).sort(),['messages','model','stream']);
  }
  assert.equal(completionRequest({...deepseek, max_tokens:8000},prompt,'提取日程').max_tokens,8000);
  assert.deepEqual(JSON.parse(deepseekBody.messages[1].content),prompt);
});

test('one vision request carries the image separately and accounts for actual usage', async () => {
  const images = ['data:image/png;base64,iVBORw0KGgo='];
  const input = { reference:'2026-12-05', calendar:[], source:'', images };
  const attempts = [];
  const routes = createAiRoutes({
    catalog:async () => ({catalog:[{...glm,tasks:['ocr']}],packs:[{...gift,expires_at:Date.now()+240000}]}),
    reserve:async model => model,
    complete:async () => {},
  }, '提取日程 JSON', {ZHIPUAI_API_KEY:'synthetic'}, async (_, request) => {
    attempts.push(JSON.parse(request.body));
    return Response.json({usage:{prompt_tokens:90,completion_tokens:35,total_tokens:125},
      choices:[{finish_reason:'stop',message:{content:'识别结果如下：\n```json\n{"events":[{"title":"培训"}]}\n```'}}]});
  });
  const reply = await routes.extract({selection:'recommended',task:'ocr',input});
  assert.equal(reply.status,200);
  assert.equal(attempts.length,1);
  assert.deepEqual(attempts[0].messages[1].content.map(part=>part.type),['text','image_url']);
  assert.deepEqual(JSON.parse(attempts[0].messages[1].content[0].text),{reference:input.reference,calendar:[],source:''});
  assert.equal(attempts[0].messages[1].content[1].image_url.url,images[0]);
  assert.equal(reply.body.usage.total_tokens,125);
  assert.equal(reply.body.attempts,1);
  assert.deepEqual(JSON.parse(reply.body.output),{events:[{title:'培训'}]});
  const rejected = await routes.extract({selection:'recommended',task:'ocr',input:{...input,images:['https://example.org/private.png']}});
  assert.equal(rejected.status,400);
  assert.equal(attempts.length,1);
});

test('an explicitly selected GLM model with dots in its official ID is sent to Zhipu', async () => {
  const routes = createAiRoutes({
    catalog:async () => ({ catalog:[glm], packs:[{...gift,expires_at:Date.now()+240000}] }),
    reserve:async model => model.id,
    complete:async () => {},
  }, '提取日程 JSON', { ZHIPUAI_API_KEY:'synthetic' }, async (url,request) => {
    assert.equal(url,'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    assert.equal(JSON.parse(request.body).model,'glm-5.3-flash');
    return Response.json({ choices:[{finish_reason:'stop',message:{content:'{"events":[]}'}}] });
  });
  const reply = await routes.extract({
    selection:'glm-5.3-flash', task:'text', input:{ reference:'2026-12-05', calendar:[], source:'下周开会。' },
  });
  assert.equal(reply.status,200);
});

test('the default recommendation tries other Zhipu models and leaves DeepSeek to explicit selection', async () => {
  const calls = [];
  const routes = createAiRoutes({
    catalog:async () => ({ catalog:[glm,flashx,deepseek], packs:[{...gift,expires_at:Date.now()+240000}] }),
    reserve:async model => model.id,
    complete:async () => {},
  }, '提取日程 JSON', { ZHIPUAI_API_KEY:'synthetic', DEEPSEEK_API_KEY:'synthetic' }, async (url,request) => {
    calls.push(JSON.parse(request.body).model);
    return JSON.parse(request.body).model === glm.id ? new Response(null,{status:429}) :
      Response.json({ choices:[{finish_reason:'stop',message:{content:'{"events":[]}'}}] });
  });
  const input = { reference:'2026-12-05', calendar:[], source:'下周开会。' };
  assert.equal((await routes.extract({ selection:glm.id,task:'text',input })).status,503);
  assert.deepEqual(calls,[glm.id]);
  assert.equal((await routes.extract({ selection:'recommended',task:'text',input })).body.modelId,flashx.id);
  assert.equal((await routes.extract({ selection:deepseek.id,task:'text',input })).body.modelId,deepseek.id);
  assert.deepEqual(calls,[glm.id,glm.id,flashx.id,deepseek.id]);
});

test('the recommendation never sends text to DeepSeek when Zhipu has no eligible model', async () => {
  const routes = createAiRoutes({
    catalog:async () => ({ catalog:[deepseek], packs:[] }),
    reserve:async model => model.id,
    complete:async () => {},
  }, '提取日程 JSON', { DEEPSEEK_API_KEY:'synthetic' },
  async () => { assert.fail('DeepSeek must be explicitly selected'); });
  const reply = await routes.extract({
    selection:'recommended',task:'text',input:{ reference:'2026-12-05', calendar:[], source:'下周开会。' },
  });
  assert.match(reply.body.error,/智谱/);
});

test('local runner sends directly to the selected provider without registered quota or balance probing', async () => {
  const directory = await mkdtemp(join(tmpdir(),'focus-ai-direct-'));
  try {
    const sources = await Promise.all(['ai.mjs','local.mjs'].map(name => readFile(new URL(name,import.meta.url),'utf8')));
    const fetch = `globalThis.fetch = async (url, request) => {
      const body = JSON.parse(request.body);
      if (!url.endsWith('/chat/completions') || 'max_tokens' in body) throw Error('Expected direct model request');
      return Response.json({choices:[{message:{content:JSON.stringify({events:[{title:body.model}]})}}]});
    };`;
    const extract = selection => JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',[fetch,...sources].join('\n')],{
      input:JSON.stringify({ action:'extract',selection,task:'text',instructions:'提取日程',
        input:{reference:'2026-12-09',calendar:[],source:'一条合成的安排。'} }),
      env:{...process.env,FOCUS_MATRIX_AI_DIRECTORY:directory,ZHIPUAI_API_KEY:'fixture',DEEPSEEK_API_KEY:'fixture'},
      encoding:'utf8',timeout:5000,
    }));
    assert.equal(extract('recommended').body.modelId,glm.id);
    assert.equal(extract(deepseek.id).body.modelId,deepseek.id);
    await writeFile(join(directory,'models.json'),'{"monthlyBudgetCny":0}');
    assert.equal(extract(deepseek.id).status,503);
  } finally { await rm(directory,{recursive:true,force:true}); }
});
