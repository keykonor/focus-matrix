import { splitScheduleText, mergeSchedulePreviews, scheduleBatches } from './scheduleText';
import { describe, expect, it } from 'vitest';
import { buildChatExtractionInput, normalizeScreenshotText, previewChatEvents, previewCloudEvents, previewVisionEvents } from './chatExtraction';
import { confirmChatEntry } from './chatImport';

describe('local model chat extraction', () => {
  it('uses the cloud model’s valid calendar fields directly, including inferred fields without a quote', () => {
    const output = JSON.stringify({ events: [
      { title:'会议', date:'2026-12-10', time:'13:15', end:'14:30', remindMinutes:12, repeat:'weekly', location:'东厅' },
      { kind:'deadline', title:'交材料', dateStatus:'ambiguous', date:'2026-12-11' },
      { title:'待补', date:'2026-02-31', time:'25:70' },
      null,
    ] });
    expect(previewCloudEvents(output)).toMatchObject([
      { text:'会议 · 地点 东厅', date:'2026-12-10', hour:13, minute:15, endTime:'14:30', remindMinutes:12, repeat:'weekly' },
      { text:'交材料', deadline:true, date:undefined, ambiguousDate:true },
      { text:'待补', date:undefined, hour:undefined },
    ]);
    expect(previewVisionEvents(output).entries).toEqual(previewCloudEvents(output));
  });
  it('applies a shared tomorrow to the morning, afternoon and evening in the same sentence', () => {
    const source = '我明天上午要去取资料一趟，下午上英语课，晚上要去参加讲座';
    const output = JSON.stringify({ events: [
      { kind:'event', title:'取资料', date:'2026-12-07', source:'明天上午要去取资料一趟' },
      { kind:'event', title:'上英语课', date:'2026-12-06', source:'上英语课' },
      { kind:'event', title:'参加讲座', date:'2026-12-06', source:'晚上要去参加讲座' },
    ] });
    expect(previewChatEvents(output,source,'2026-12-07').map(entry => [entry.date,entry.period])).toEqual([
      ['2026-12-08','morning'], ['2026-12-08','afternoon'], ['2026-12-08','evening'],
    ]);
  });

  it('stops a shared date at a new sentence and starts another group at a new explicit day', () => {
    const source = '明天上午要去取资料，下午上英语课，后天下午彩排，晚上排练。晚上整理课件。';
    const output = JSON.stringify({ events: [
      { kind:'event', title:'取资料', source:'明天上午要去取资料' },
      { kind:'event', title:'上英语课', source:'下午上英语课' },
      { kind:'event', title:'彩排', source:'后天下午彩排' },
      { kind:'event', title:'排练', source:'晚上排练' },
      { kind:'event', title:'整理课件', source:'晚上整理课件' },
    ] });
    expect(previewChatEvents(output,source,'2026-12-07').map(entry => entry.date))
      .toEqual(['2026-12-08','2026-12-08','2026-12-09','2026-12-09',undefined]);
  });

  it('uses the current local reference time for a stated offset, including across midnight', () => {
    const source = '两小时后开线上会议';
    const output = JSON.stringify({ events:[{ kind:'event', title:'开线上会议', source, date:'2026-12-07', time:'21:00' }] });
    expect(JSON.parse(buildChatExtractionInput(source,'2026-12-07',undefined,'23:10')).referenceTime).toBe('23:10');
    expect(previewChatEvents(output,source,'2026-12-07','23:10')[0])
      .toMatchObject({ date:'2026-12-08', hour:1, minute:10 });
    const olderChat = '【原消息：2026-12-06】\n' + source;
    expect(previewChatEvents(output,olderChat,'2026-12-07','23:10')[0])
      .toMatchObject({ date:undefined, hour:undefined, ambiguousDate:true });
    const batch = '半小时后提交报告，两小时后开线上会议';
    const batchOutput = JSON.stringify({ events:[
      { kind:'deadline', title:'提交报告', source:'提交报告' }, { kind:'event', title:'开线上会议', source:'开线上会议' },
    ] });
    expect(previewChatEvents(batchOutput,batch,'2026-12-07','23:10').map(({date,hour,minute}) => [date,hour,minute]))
      .toEqual([['2026-12-07',23,40],['2026-12-08',1,10]]);
  });
  it('keeps the calendar out of an input without weekdays', () => {
    expect(JSON.parse(buildChatExtractionInput('12月12日 15:00 开会','2026-12-06')).calendar).toEqual([]);
  });

  it('shows visual evidence, retains the model’s dates and marks ambiguity', () => {
    const response = JSON.stringify({
      imageSources:['12月12日 15:00开会，提前15分钟提醒\n12月13日或14日 09:00参观'],
      events:[{kind:'event',title:'开会',date:'2026-12-12',time:'15:00',remindMinutes:15,source:'12月12日 15:00开会，提前15分钟提醒'},
        {kind:'event',title:'参观',date:'2026-12-13',dateStatus:'ambiguous',source:'12月13日或14日 09:00参观'}],
    });
    const { entries, excerpts } = previewVisionEvents(response);
    expect(excerpts).toContain('提前15分钟提醒');
    expect(entries[0]).toMatchObject({date:'2026-12-12',hour:15,remindMinutes:15});
    expect(confirmChatEntry(entries[0])).toMatchObject({remindMinutes:15});
    expect(entries[1]).toMatchObject({ambiguousDate:true,date:undefined});
    expect(previewVisionEvents('{"events":[]}')).toEqual({ entries:[], excerpts:'' });
  });

  it('groups small documents into one request while preserving independent source evidence', () => {
    const first = '12月12日15:00审阅，提前10分钟提醒';
    const second = '12月13日09:00评审，不用提前20分钟提醒';
    const batches = scheduleBatches([{name:'甲.txt',text:first},{name:'乙.txt',text:second}]);
    expect(batches).toHaveLength(1);
    const output = JSON.stringify({events:[{title:'审阅',kind:'event',source:first},{title:'评审',kind:'event',source:second}]});
    const entries = previewChatEvents(output,batches[0].text,'2026-12-06');
    expect(entries[0]).toMatchObject({ date:'2026-12-12', remindMinutes:10, sourceText:`甲.txt\n${first}` });
    expect(entries[1].remindMinutes).toBeUndefined();
    expect(entries[1]).toMatchObject({ date:'2026-12-13', sourceText:`乙.txt\n${second}` });
  });

  it('keeps a clearly marked next-day end time in the confirmed calendar entry', () => {
    const source = '12月12日22:00至次日01:30值班';
    const [row] = previewChatEvents(JSON.stringify({events:[{kind:'event',title:'值班',source}]}),source,'2026-12-06');
    expect(confirmChatEntry(row)).toMatchObject({ date:'2026-12-12', startTime:'22:00', endTime:'01:30' });
  });
  const election = '第二届晋江商会换届选举\n日期：11月17日\n地点：华北陶瓷城\n⏰时间：15:15—17:30\n🍽晚宴：18:00，地点：日日鲜酒楼\n欢迎大家拨冗出席！如需参加晚宴，请下方接龙报名。';
  const electionEvent = { kind: 'event', title: '第二届晋江商会换届选举', time: '15:15', end: '17:30', location: '华北陶瓷城' };

  it.each([
    ['明天3:00PM开会', '2026-12-07', '15:00', 15],
    ['十二月八日12:10 AM开会', '2026-12-08', '00:10', 0],
    ['二零二六年十二月八日12:00PM开会', '2026-12-08', '12:00', 12],
  ])('keeps the date and 12-hour clock spoken by Windows dictation: %s', (source, date, time, hour) => {
    const output = JSON.stringify({ events: [{ kind:'event', title:'开会', source, date, time }] });
    expect(previewChatEvents(output,source,'2026-12-06')[0])
      .toMatchObject({ date, hour, minute:Number(time.slice(3)), sourceText:source });
  });

  it('binds the dinner to its own time and venue on the date of the election notice', () => {
    const output = JSON.stringify({ events: [electionEvent, {kind: 'event', title: '晚宴报名接龙', date: '2026-11-16',
      location: '华北陶瓷城', source: '如需参加晚宴，请下方接龙报名'}] });
    const entries = previewChatEvents(output, election, '2026-10-16');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ date: '2026-11-17', hour: 15, minute: 15, endTime: '17:30' });
    expect(entries[1]).toMatchObject({ date: '2026-11-17', hour: 18, minute: 0, period: 'evening',
      text: '晚宴 · 地点 日日鲜酒楼', deadline: false });
    expect(entries[1].sourceText).toContain('晚宴:18:00');
  });

  it('recovers an omitted dinner while retaining an explicitly timed RSVP deadline', () => {
    const rsvp = { kind: 'deadline', title: '晚宴报名接龙', time: '12:00', source: '11月16日12:00前晚宴报名接龙' };
    const entries = previewChatEvents(JSON.stringify({ events: [electionEvent, rsvp] }),
      election + '\n11月16日12:00前晚宴报名接龙。', '2026-11-16');
    expect(entries).toHaveLength(3);
    expect(entries.find(entry => entry.deadline)).toMatchObject({date: '2026-11-16', hour: 12});
    expect(entries.find(entry => entry.text.startsWith('晚宴 ·'))).toMatchObject({date: '2026-11-17', hour: 18});
  });

  it('does not borrow a shared date across separate notices', () => {
    const text = '【截图 1】\n' + election.split('\n').slice(0, 4).join('\n') + '\n【截图 2】\n晚宴：18:00，地点：日日鲜酒楼';
    const [entry] = previewChatEvents(JSON.stringify({events: [electionEvent]}), text, '2026-11-16');
    expect(entry?.date).toBeUndefined();
  });

  it('applies an explicit screenshot agenda date to its own rows without guessing an all-day start time', () => {
    const source = '【截图 1】\n2026年12月12日\n早餐（酒店一楼）\n全天 嘉宾签到\n上午: 9:00-12:00 游览\n中午: 12:00 简餐\n15:15-21:30 商会会议\n【截图 2】\n9:00-11:00 另行讨论';
    const events = [
      { kind:'event', title:'早餐', source:'早餐（酒店一楼）' },
      { kind:'event', title:'嘉宾签到', source:'嘉宾签到' },
      { kind:'event', title:'游览', time:'09:00', end:'12:00', source:'上午: 9:00-12:00 游览' },
      { kind:'event', title:'简餐', time:'12:00', source:'中午: 12:00 简餐' },
      { kind:'event', title:'商会会议', time:'15:15', end:'21:30', source:'15:15-21:30 商会会议' },
      { kind:'event', title:'另行讨论', time:'09:00', end:'11:00', source:'9:00-11:00 另行讨论' },
    ];
    const rows = previewChatEvents(JSON.stringify({ events }),source,'2026-12-06');
    expect(rows).toMatchObject([
      { date:'2026-12-12', period:'morning', hour:undefined },
      { date:'2026-12-12', allDay:true, period:undefined, hour:undefined },
      { date:'2026-12-12', hour:9, minute:0, endTime:'12:00' },
      { date:'2026-12-12', hour:12, minute:0 },
      { date:'2026-12-12', hour:15, minute:15, endTime:'21:30' },
      { date:undefined, hour:9, minute:0, endTime:'11:00' },
    ]);
  });

  it('uses the matching timetable row when the model merges breakfast and all-day attendance', () => {
    const source = '【截图 1】\n2026年12月12日\n早餐（绿叶食堂）\n全天 活动报到。\n上午: 9:00-12:00 参观校园\n15:15-21:30 学术交流会';
    const events = [{ kind:'event', title:'全天活动报到', source:'2026年12月12日\n早餐（绿叶食堂）\n全天 活动报到。',
      time:'09:00', location:'绿叶食堂' }];
    const entries = previewChatEvents(JSON.stringify({ events }), source, '2026-12-06');
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(expect.objectContaining({ date:'2026-12-12', text:'全天活动报到',
      allDay:true, hour:undefined, period:undefined, sourceText:'2026年12月12日\n全天 活动报到' }));
    expect(entries).toContainEqual(expect.objectContaining({ date:'2026-12-12', text:'早餐(绿叶食堂)', period:'morning' }));
  });

  it('cleans OCR artifacts around dates and clocks without changing middle dots in names', () => {
    const source = '2026 年 .12. 月 "12 日。\n上 午：9:00-12:00 团 队 活 动↵\n中 午：12: 00……… 简 餐\n， "15: 15-21: 30… 王·明 主 办';
    expect(normalizeScreenshotText(source))
      .toBe('2026年12月12日\n上午:9:00-12:00 团队活动\n中午:12:00 简餐\n15:15-21:30 王·明主办');
    const deadline = '【截图 1】\n' + normalizeScreenshotText('初 稿 ddl 11 月 16 日 晚 十 二 点');
    expect(previewChatEvents('{"events":[]}',deadline,'2026-12-06')[0])
      .toMatchObject({ date:'2026-11-17', hour:0, minute:0 });
  });

  it('uses an explicit next-day marker and keeps each named session independent', () => {
    const text = election.replace('晚宴：18:00，地点：日日鲜酒楼', '晚宴：次日18:00 地点：日日鲜酒楼；签到：14:45');
    const entries = previewChatEvents(JSON.stringify({events: [electionEvent]}), text, '2026-11-16');
    expect(entries.find(entry => entry.text.startsWith('晚宴'))).toMatchObject({date: '2026-11-18', hour: 18,
      text: '晚宴 · 地点 日日鲜酒楼'});
    expect(entries.find(entry => entry.text === '签到')).toMatchObject({date: '2026-11-17', hour: 14, minute: 45});
  });
  it('fills missing date and time from separate rows of a schedule screenshot', () => {
    const output = JSON.stringify({ events: [{ kind: 'event', title: '小组讨论', source: '小组讨论' }] });
    const [entry] = previewChatEvents(output, '【截图 1】\n小组讨论\n2026年11月18日\n时间：14:30–16:00\n地点：图书馆', '2026-11-16');
    expect(entry).toMatchObject({ date: '2026-11-18', hour: 14, minute: 30, endTime: '16:00' });
    expect(entry.sourceText).toContain('14:30');
  });

  it('can derive a broad period without assigning an invented hour', () => {
    const [entry] = previewChatEvents('{"events":[{"kind":"event","title":"讨论"}]}',
      '【截图 1】\n讨论\n11月18日\n下午', '2026-11-16');
    expect(entry).toMatchObject({ date: '2026-11-18', period: 'afternoon', hour: undefined });
  });
  it('recovers an explicit single-line screenshot deadline when the model yields no entries', () => {
    const [entry] = previewChatEvents('{"events":[]}', '【截图 1】\n初稿 ddI 11月16日晚十二点', '2026-11-14');
    expect(entry).toMatchObject({ text: '初稿', date: '2026-11-17', hour: 0, minute: 0, deadline: true });
  });

  it('corrects a model that quotes the screenshot header and invents a midnight time', () => {
    const source = '【截图 1】\n初稿 ddl 11 月 16 日晚十二点';
    const output = JSON.stringify({events: [{kind: 'deadline', title: '初稿提交', date: '2026-11-17', time: '23:59', source}]});
    expect(previewChatEvents(output, source, '2026-11-14')[0])
      .toMatchObject({ text: '初稿提交', date: '2026-11-17', hour: 0, minute: 0, deadline: true });
    expect(previewChatEvents('{"events":[]}', '初稿DDL 11月16日中午12点', '2026-11-14')[0])
      .toMatchObject({ date: '2026-11-16', hour: 12 });
  });

  it('keeps the original date for the period-only deadline and leaves ambiguous dates for review', () => {
    expect(previewChatEvents('{"events":[]}', '【截图 1】\n初稿DDL 11月16日晚', '2026-11-14')[0])
      .toMatchObject({ date: '2026-11-16', period: 'evening', deadline: true });
    expect(previewChatEvents('{"events":[]}', '【截图 1】\n初稿DDL 11月16日或11月17日晚', '2026-11-14')[0])
      .toMatchObject({ date: undefined, period: 'evening', deadline: true });
    expect(previewChatEvents('{"events":[]}', '【截图 1】\n没有可安排的内容', '2026-11-14')).toEqual([]);
  });

  it('leaves invented dates and borrowed times unassigned', () => {
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '提交合同', date: '2026-11-20', time: '14:00', source: '记得提交合同' },
      { kind: 'event', title: '开会', date: '2026-11-20', time: '14:00', end: '16:00', source: '明天14:00开会' },
      { kind: 'event', title: '看牙', date: '2026-11-14', time: '14:00', source: '明天14:00开会' },
    ] }), '记得提交合同。明天14:00开会。后天16:00看牙。', '2026-11-13');
    expect(entries[0]).toMatchObject({ date: undefined, hour: undefined, sourceText: '记得提交合同' });
    expect(entries[1]).toMatchObject({ date: '2026-11-14', hour: 14, endTime: undefined });
    expect(entries[2]).toMatchObject({ date: '2026-11-15', hour: undefined, sourceText: '后天16:00看牙' });
  });

  it('binds identical clock times to each dated message and resolves the nearest bare weekday', () => {
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '开会', date: '2026-01-01', time: '09:30' },
      { kind: 'event', title: '交材料', date: '2026-01-02', time: '09:30' },
      { kind: 'event', title: '体检', date: '2026-01-03', time: '13:00' },
    ] }), '2026-12-31 18:00\n明天09:30开会\n后天09:30交材料\n周一13:00体检', '2026-11-13');
    expect(entries.map(entry => entry.date)).toEqual(['2027-01-01', '2027-01-02', '2027-01-04']);
  });

  it('resolves a partial date across the year and rejects conflicting evidence', () => {
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '开会', time: '09:30' },
      { kind: 'event', title: '体检', date: '2027-01-03', time: '13:00' },
    ] }), '1月2日09:30开会。3日或4日13:00体检。', '2026-12-31');
    expect(entries.map(entry => entry.date)).toEqual(['2027-01-02', undefined]);
  });

  it('uses a timestamp on the same line and keeps the timestamp clock out of the event', () => {
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '开会', time: '09:30', source: '明晚开会' },
    ] }), '[2026-12-31 09:30] 王同学：明晚开会', '2026-11-13');
    expect(entries[0]).toMatchObject({ date: '2027-01-01', period: 'evening', hour: undefined });
  });
  it('provides real calendar dates for relative weekdays', () => {
    const input = buildChatExtractionInput('周一中午12点前填表', '2026-11-12');
    expect(input).toContain('2026-11-16（周一）');
    expect(input).toContain('2026-11-20（周五）');
    expect(input).toContain('周一中午12点前填表');
  });

  it('keeps the course range, venue and preparation, and a separate form deadline', () => {
    const source = '11.20（下周五）仁爱集团上课，13:30-17:00，上课地点：仁爱团泊湖接待中心。周一中午\n12:00前填表。';
    const preview = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '创业实战课第4讲', date: '2026-11-20', time: '13:30', end: '17:00',
        location: '仁爱集团（仁爱团泊湖接待中心）', address: '天津市某路8号', preparation: '' },
      { kind: 'deadline', title: '填写大巴通勤和晚餐统计表', date: '2026-11-18', time: '12:00', end: '',
        location: '', address: '', preparation: '按实际情况填报，特殊过敏或忌口请备注' },
    ] }), source, '2026-11-12');
    expect(preview.map(confirmChatEntry)).toMatchObject([
      { date: '2026-11-20', period: 'afternoon', hour: 13,
        startTime: '13:30', endTime: '17:00',
        text: '13:30–17:00 创业实战课第4讲 · 地点 仁爱集团（仁爱团泊湖接待中心）' },
      { date: '2026-11-16', period: 'afternoon', hour: 12,
        startTime: '12:00', deadline: true,
        text: '12:00 前 填写大巴通勤和晚餐统计表 · 准备 按实际情况填报，特殊过敏或忌口请备注' },
    ]);
  });

  it('leaves invalid dates and times unassigned and keeps a quoted address', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '会议', date: '2026-02-30', time: '25:00', end: '',
        location: '会客厅', address: '和平路 8 号', preparation: '' },
    ] }), '地址：和平路8号，会客厅');
    expect(entry.text).toContain('地址 和平路 8 号');
    expect(entry.date).toBeUndefined();
    expect(entry.hour).toBeUndefined();
    expect(confirmChatEntry(entry)).toBeUndefined();
  });

  it('attaches form instructions to the separate form deadline', () => {
    const previews = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '创业实战课', date: '2026-11-20', time: '13:30', preparation: '填写在线表格，统计大巴通勤及晚餐需求' },
      { kind: 'deadline', title: '提交创业实战课准备信息', date: '2026-11-16', time: '12:00', preparation: '' },
    ] }), '周一中午12:00前完成在线表格填写。');
    expect(previews[0].text).toBe('创业实战课');
    expect(previews[1].text).toContain('准备 填写在线表格，统计大巴通勤及晚餐需求');
  });

  it('keeps a period-only entry when the model invents an exact time', () => {
    const source = '2026年11月19日下午去图书馆整理材料。\n2026年11月20日19:30参加创业实战课。';
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '整理材料', date: '2026-11-19', time: '17:00', period: 'afternoon' },
      { kind: 'event', title: '创业实战课', date: '2026-11-20', time: '19:30', period: 'evening' },
    ] }), source);
    expect(entries[0]).toMatchObject({ period: 'afternoon', hour: undefined });
    expect(entries[1]).toMatchObject({ hour: 19, minute: 30 });
  });

  it('recognizes evidence for a spoken time range without assigning an invented end', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '开会', date: '2026-11-19', time: '13:30', end: '17:00', period: 'afternoon' },
    ] }), '11月19日下午一点半到五点开会。');
    expect(entry).toMatchObject({ hour: 13, minute: 30, endTime: '17:00' });
  });

  it('corrects the reported wrong date for tomorrow evening', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'deadline', title: '交 PPT', date: '2026-11-21', time: '20:00' },
    ] }), '明天晚上8点叫ppt', '2026-11-13');
    expect(entry).toMatchObject({ date: '2026-11-14', hour: 20 });
  });

  it('keeps an explicit date on a separate item in the same batch', () => {
    const entries = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '交 PPT', date: '2026-11-21', time: '20:00' },
      { kind: 'event', title: '开会', date: '2026-11-20', time: '19:00' },
    ] }), '明天晚上8点交PPT。\n11月20日19:00开会。', '2026-11-13');
    expect(entries.map(entry => entry.date)).toEqual(['2026-11-14', '2026-11-20']);
  });

  it('uses an explicit chat timestamp as the relative date base', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '开会', date: '2026-11-21', time: '20:00' },
    ] }), '2026-12-31 09:15\n明晚8点开会', '2026-11-13');
    expect(entry).toMatchObject({ date: '2027-01-01', hour: 20 });
  });

  it.each([
    '2026-12-08\n项目复盘\n15:00 开始\n第二会议室',
    '项目复盘\n2026年12月8日\n时间：15:00\n第二会议室',
  ])('keeps the standalone date in a single structured notice', source => {
    const output = JSON.stringify({ events: [{ kind: 'event', title: '项目复盘', time: '15:00', source: '项目复盘' }] });
    const [entry] = previewChatEvents(output, source, '2026-12-03');
    expect(entry).toMatchObject({ date: '2026-12-08', hour: 15, minute: 0 });
    expect(entry.sourceText).toContain(source.split('\n').find(line => line.startsWith('2026')));
  });

  it.each([
    '2026-12-08\n\n项目复盘\n15:00 开始',
    '[2026-12-08]\n项目复盘\n15:00 开始',
    '2026-12-08\n项目复盘\n15:00 开始\n2026-12-09',
    '2026-12-08\n项目复盘\n15:00 发给项目群',
  ])('leaves the date for confirmation when the standalone row cannot be bound', source => {
    const output = JSON.stringify({ events: [{ kind: 'event', title: '项目复盘', date: '2026-12-08', time: '15:00', source: '项目复盘' }] });
    expect(previewChatEvents(output, source, '2026-12-03')[0].date).toBeUndefined();
  });

  it.each([
    ['一刻', '15:15', 15],
    ['三刻', '15:45', 45],
  ])('recognizes a Chinese quarter-hour expression', (phrase, time, minute) => {
    const source = '下周五下午三点' + phrase + '开项目复盘。';
    const output = JSON.stringify({ events: [{ kind: 'event', title: '项目复盘', time, source }] });
    expect(previewChatEvents(output, source, '2026-12-03')[0])
      .toMatchObject({ date: '2026-12-11', hour: 15, minute });
  });

  it.each(['【原消息 2026-11-30】', '【2026-11-30 原消息】'])('anchors relative dates to the original forwarded message', header => {
    const source = header + '\n明天09:30开项目复盘。';
    const output = JSON.stringify({ events: [{ kind: 'event', title: '项目复盘', time: '09:30', source }] });
    expect(previewChatEvents(output, source, '2026-12-03')[0])
      .toMatchObject({ date: '2026-12-01', hour: 9, minute: 30 });
  });

  it('keeps a forwarded relative date unresolved when the sending date is unknown', () => {
    const source = '这是旧转发，没保留发送日期。明天09:30开项目复盘。';
    const output = JSON.stringify({ events: [{ kind: 'event', title: '项目复盘', time: '09:30', source }] });
    expect(previewChatEvents(output, source, '2026-12-03')[0])
      .toMatchObject({ date: undefined, hour: 9, minute: 30 });
  });

  it('shows one short task description for a repeated generic deadline', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'deadline', title: '72 小时期限', date: '2026-11-14', preparation: '72 小时内完成' },
    ] }), '2026/11/11 09:36 72小时内');
    expect(entry.text).toBe('72 小时内完成');
  });

  it('resolves an exact 72-hour deadline from an explicit chat timestamp', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'deadline', title: '72 小时内完成', date: '', time: '', period: '' },
    ] }), '2026/11/11 09:36 72小时内', '2026-11-13');
    expect(entry).toMatchObject({ date: '2026-11-14', hour: 9, minute: 36, period: 'morning' });
  });

  it('drops analysis and duplicate preparation while retaining concrete task details', () => {
    const [entry] = previewChatEvents(JSON.stringify({ events: [
      { kind: 'event', title: '评审方案', date: '2026-11-14', location: '会议室',
        preparation: '带纸质方案。推理：根据通知推算日期。' },
    ] }), '11月14日到会议室评审方案，带纸质方案。');
    expect(entry.text).toBe('评审方案 · 地点 会议室 · 准备 带纸质方案');
  });
});

describe('extracting schedules from long notices', () => {
  it('keeps whitespace between an ISO date and its clock time', () => {
    const source = 'Review at Lab 5 on 2026-12-04 16:00';
    const output = JSON.stringify({events:[{kind:'event', title:'Review', source, time:'16:00', location:'Lab 5'}]});
    expect(previewChatEvents(output, source, '2026-12-01')[0]).toMatchObject({
      date:'2026-12-04', hour:16, minute:0, text:'Review · 地点 Lab 5',
    });
  });

  it('keeps the final section and repeats nearby context across chunk boundaries', () => {
    const source = ('这段通知背景不是日程安排。'.repeat(20) + '\n').repeat(75) + '12月8日 15:00 在会议室复盘';
    const chunks = splitScheduleText(source);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.at(-1)).toContain('12月8日 15:00 在会议室复盘');
    expect(chunks.every(chunk => chunk.length <= 6000)).toBe(true);
    expect(chunks[1]).toContain(chunks[0].slice(-100));
  });

  it('removes repeated results from chunk overlap and preserves different times', () => {
    const entry = { text: '复盘 · 地点 会议室', date: '2026-12-08', hour: 15, minute: 0 };
    expect(mergeSchedulePreviews([entry, {...entry}, {...entry, hour: 16}])).toHaveLength(2);
  });
});
