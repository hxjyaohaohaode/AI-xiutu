import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

export async function timelineProof({p,origin,out,until,capture}){
  const sample=resolve(out,'时间线验收源片.mp4');
  const generate=spawnSync('ffmpeg',['-nostdin','-y','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',sample],{encoding:'utf8'});
  assert.equal(generate.status,0,generate.stderr);
  const bytes=await readFile(sample);
  const label=name=>p.getByLabel(name,{exact:true}),button=name=>p.getByRole('button',{name,exact:true});
  async function open(){await p.locator('[data-action=create-work]').click();await button('更多创作工具').click();await button('音视频剪辑').click();await label('添加视频或音频').waitFor();}
  async function update(name,value){await label(name).fill(String(value));await label(name).press('Tab');}
  async function jump(time){await label('定位到秒').fill(String(time));await label('定位到秒').press('Enter');}
  await p.goto(origin+'/#/studio');await open();await label('作品名称').fill('工坊剪辑');
  await label('添加视频或音频').setInputFiles(['甲','乙','丙'].map(name=>({name:name+'.mp4',mimeType:'video/mp4',buffer:bytes})));
  const clips=p.locator('.timeline-strip button');await until(async()=>await clips.count()===3,'three source clips');
  for(const [i,rate] of [1,2,.5].entries()){
    await clips.nth(i).click();await update('入点（秒）',.2);await update('出点（秒）',1.7);await update('播放速度',rate);await label('片段字幕').fill('工坊镜头'+(i+1));
  }
  const tools=p.locator('.timeline-precision');await clips.nth(0).click();await tools.locator('summary').click();
  const move=async(mode,direction)=>{await label('修剪方式').selectOption(mode);const b=button(direction>0?'后移一帧':'前移一帧');await b.focus();await b.press('Enter');};
  await move('roll',1);await clips.nth(1).click();await tools.locator('summary').click();
  await move('slip',1);await move('slide',1);await move('ripple-out',-1);
  await clips.nth(0).click();await tools.locator('summary').click();await update('淡入（秒）',.25);
  await label('淡化曲线').selectOption('smooth');
  await jump(.2);await label('关键帧音量').press('Home');await button('添加音量关键帧').click();
  await jump(.7);await label('关键帧音量').press('End');await button('添加音量关键帧').click();
  await button('0.200 s · 0%').click();await button('更新关键帧').waitFor();
  await capture(p,tools,'逐帧修剪与声音');
  await button('保存时间线').click();await p.getByText('时间线已保存到本机。',{exact:true}).waitFor();
  await p.reload();await open();await label('本机时间线').selectOption({label:'工坊剪辑 · V1'});
  await until(async()=>await clips.count()===3,'persisted edits');
  const ranges=[];
  for(let i=0;i<3;i++){
    await clips.nth(i).click();ranges.push([Number(await label('入点（秒）').inputValue()),Number(await label('出点（秒）').inputValue()),Number(await label('播放速度').inputValue())]);
  }
  const expected=[[.2,1.7+2/30,1],[.2+4/30,1.7,2],[.2+.5/30,1.7,.5]];
  ranges.forEach((row,i)=>row.forEach((n,c)=>assert.ok(Math.abs(n-expected[i][c])<.0006,JSON.stringify(ranges))));
  async function output(option,name){
    await p.getByRole('combobox',{name:'交付时间线'}).click();const event=p.waitForEvent('download',{timeout:35000});await p.getByRole('option',{name:option,exact:true}).click();
    const file=resolve(out,name);await(await event).saveAs(file);return file;
  }
  const wav=await readFile(await output('WAV','工坊剪辑混音.wav'));assert.equal(wav.toString('ascii',8,12),'WAVE');
  const rate=wav.readUInt32LE(24),channels=wav.readUInt16LE(22),frames=(wav.length-44)/(channels*2);
  const expectedSeconds=5.25-1/30;assert.ok(Math.abs(frames/rate-expectedSeconds)<=1/rate);
  function rms(from,to){let total=0,count=0;for(let s=Math.ceil(from*rate);s<Math.floor(to*rate);s++){
    const x=wav.readInt16LE(44+2*channels*s)/32768;total+=x*x;count++;}return Math.sqrt(total/count);}
  const early=rms(.02,.06),late=rms(.8,1);assert.ok(late>.03&&early<late*.1,JSON.stringify({early,late}));
  const timing=await readFile(await output('WebVTT','工坊剪辑字幕.vtt'),'utf8');assert.equal(timing.match(/-->/g).length,3);
  const video=await output('导出带声视频','工坊剪辑带声.webm');
  const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_type','-of','json',video],{encoding:'utf8'});assert.equal(probe.status,0);
  assert.deepEqual(JSON.parse(probe.stdout).streams.map(s=>s.codec_type).sort(),['audio','video']);
  return {outputFps:30,ranges,expectedSeconds,actualSeconds:frames/rate,keyboard:true,sourceRates:[1,2,.5],rollSlipSlideRipple:true,keys:[.2,.7],fade:'smooth',earlyRms:early,lateRms:late,subtitleCues:3,videoWithAudio:true};
}
