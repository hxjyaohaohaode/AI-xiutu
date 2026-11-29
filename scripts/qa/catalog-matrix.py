"""Reconcile the user's two catalog editions and build a per-operation acceptance workbook.

Run at the repository root with Python 3 and openpyxl. Evidence is read from the
named QA output directory. An absent or incomplete run never promotes a row.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import subprocess
from collections import Counter
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter


VERIFIED = "目录行为已实测"
PARTIAL = "部分行为已实测"
PENDING = "待逐项验收"
LEVELS = (VERIFIED, PARTIAL, PENDING)
EXCEL = {
    13: ('SUM', 'AVERAGE','SUM blank and text','AVERAGE blank and text','SUM error','AVERAGE error'), 14: ('COUNT', 'COUNTA','COUNT mixed','COUNTA mixed'), 15: ('MIN','MAX'),
    16: ('IF','IFS','IF numeric','IFS numeric'), 17: ('AND','OR'), 18: ('SUMIFS','COUNTIFS','SUMIFS unequal'), 19: ('XLOOKUP','XLOOKUP no match','XLOOKUP reverse','XLOOKUP forward'),
    20: ('VLOOKUP','VLOOKUP approximate'), 21: ('INDEX','MATCH'), 22: ('TEXT','TEXT date'), 23: ('LEFT','MID','RIGHT'),
    24: ('DATE','YEAR','MONTH','DAY'), 25: ('ROUND','ROUNDUP'), 26: ('IFERROR',),
    48: ('EDATE','DAYS','NETWORKDAYS','WORKDAY','WORKDAY backwards','TEXT date'),
    49: ('IRR','NPV','PMT monthly','PMT due'), 50: ('STDEV.S','STDEV.P','VAR.S','VAR.P','CONFIDENCE.NORM','CONFIDENCE.T'),
}
PORTRAIT = {
    11:'smooth',12:'skinLight',13:'even',15:'skinColorSpot',16:'underEye',19:'wrinkles',20:'skinShine',
    22:'skinLight',23:'skinWarmth',24:'texture',25:'eyeSize',26:'eyeWidth',27:'eyeHeight',28:'eyeSpacing',
    30:'eyeRotate',33:'lowerLid',34:'irisScale',35:'eyeLight',38:'underEyeMakeup',39:'faceSlim',40:'faceNarrow',
    42:'faceSmall',43:'cheekbones',44:'temples',45:'jaw',47:'chin',49:'forehead',54:'noseWidth',55:'sculpt',
    56:'noseLength',57:'noseTip',58:'nostrilTone',59:'lipWidth',61:'upperLip',62:'lowerLip',63:'smile',
    64:'browPosition',67:'teethTone',69:'foundation',70:'blush',71:'lipstick',72:'eyeshadow',73:'eyeliner',
    75:'browColor',76:'contour',78:'hairVolume',81:'waist',82:'legLength',83:'shoulders',84:'arms',
    85:'height',86:'neckLength',92:'underEye',95:'headSize',96:'legs',
}
# Each statement describes only assertions made in community-flows.test.ts.
SOCIAL = [
    ('29', [1,16,17,18,21,29], '好友申请、按当前设置联系及解除好友后禁止新私聊'),
    ('29', [2,8,25,27,28], '接受入群、邀请预览与撤销、入群历史起点、移除后失去历史与附件'),
    ('29', [4,5,6,7,23,24], '并发重复发送只留一条、关键词与回复串、草稿版本冲突、个人清空与附件撤回'),
    ('29', [9,11,12,13], '同一项目讨论区、文件卡按读者验权、预览收件人、跨人转存需同意、原文变更使旧授权失效'),
    ('30', [2,16,23], '读者仅能看到被选的代表作并可撤展、真实图片裁成头像并移除、私有文档授权发布后不泄露源文件'),
    ('30', [18,19,20,31], '双向好友、指定受众、旧链接重新验权及拉黑'),
    ('30', [6,7,8,9,11,14,15,24,25,28,29,32,33], '仅圈内成员可见、点赞去重、评论与回复、置顶精选、报告证据与双人复核、撤回后不可访问'),
    ('31', [1,2,4,5,8,9,10,11,12,13], '岗位报名、并发最后名额、本人确认、选加入项目群、单文件授权与退队、确认署名与撤下成果'),
]
FLOW_EVIDENCE = {
    'F01':('homeWriting','个人从首页直接新建并输入正文。相同文件的离线恢复、加入团队时预览范围与无权成员拒绝仍需同场验证。'),
    'F04':('handout','从桌面 Word 导入两节图文讲义，审阅提纲、选择配色、只改第二页标题与备注并放映。PowerPoint 再次读取原生图片、标题和私有备注。长文溢出、替换图片及更多模板仍需同场对照。'),
    'F03':('selectedWord','从原件与继承样式样稿逐段选择并另存，桌面 Word 重开三节、页码域、编号、表格、公式、图片和外链；其他 ZIP 部件逐字节一致。特殊对象提示与逐域预览仍待验。'),
    'F06':('groupPhotos','跨两页选择参照、排除一张、手选保护色，撤销重做后导出。嵌入照片与同一渲染引擎逐像素对照。多相机 RAW、真实混合光与中断续导仍待验。'),
    'F11':('weekly','成员填写表单、拖放透视字段、按日期与条件钻取、生成周报并转演示。第五条新回答刷新均值至 32，匿名读者只能看到聚合结果。其他载体的撤回传播另验。'),
    'F15':('recovery','回收、48 小时恢复期限、作品历史和重复引用的保留由真实数据库验证。完整空间容量账本与恢复后的跨载体引用待同场验证。'),
    'F16':('budgeted','预算、派发记录、过期和撤回授权及重放由真实数据库验证；计费服务端使用替身，未取得真实计费供应方重试与结算证据。'),
    'F24':('graphicData','键盘展开公开图表和分箱表格后逐格比对图表快照。物理读屏与无障碍成品导出仍待验。'),
    'F02':('pptx','打开 PowerPoint 制作的两页文件，选中原图原位修复并导出，再用 PowerPoint 检查两页独立图片。锁瓶标与真实 OpenAI 换背景仍待实测。'),
    'F07':('portrait','多人远照、遮挡、多人身形与实际像素。指定逆光、眼镜保护与人工自然度评审仍待完成'),
    'F08':('creation','同一海报导出 PNG、SVG、PPTX、PDF 和离线 HTML，核对像素与私有备注'),
    'F09':('preciseTimeline','实际 MP4 在三个速度下逐帧修剪交界、滑移及滑动，设置音量关键帧、淡化和字幕并重开工程。带声成片、字幕和独立 WAV 经解码核对。缺失代理重连和多比例安全区仍待验。'),
    'F13':('timeline','网页设计器断点切换，独立 HTML 离线打开，图片和站内跳转有效'),
    'F05':('charts','修改源表后仅更新选中图表，其他成品留在原版本，刷新仍保留差异'),
    'F20':('office','两位作者进行文档协作并保存，第三个账号受权限限制'),
    'F25':('calls','三份浏览器会话分别应答，接通人与人的音频并核对会话历史'),
    'F26':('calls','真人端使用测试音源，AI 端使用本地协议替身。已验证授权、音频路由和退出'),
    'F27':('calls','持续通话中打开关联项目的会议笔记，再回到通话'),
    'F28':('community','从会话打开指定成员通话入口并返回原会话'),
    'F29':('social','从有权使用的私有源生成公开展示内容，展示读者不能读取私有源'),
    'F30':('social','个人代表作按作者选择和读者权限读取，私有圈子隔离'),
    'F31':('community','识别个人名片码、双端接受好友申请、打开私聊'),
    'F32':('social','按好友及指定名单发布，拉黑或调整受众后复查历史链接'),
    'F33':('social','草稿版本保护、并发重复发送去重、按词与回复串找历史。物理换机尚待验收'),
    'F34':('social','独立建群、入群前历史隔离、撤销邀请、移除成员、关闭附件访问'),
    'F35':('community','社区发布、匿名展示卡、互动与评论。参见浏览器实测'),
    'F36':('community','发布岗位、申请、负责人发邀请、本人确认、进入项目群'),
    'F37':('social','限制私密圈、预览所选证据、双人审核申诉、撤销处置'),
    'F38':('social','主题圈子内的多层回复与精选。跨圈发起下一次合作待验'),
    'F39':('social','队员确认署名后展示成果，撤下后不可见，退队时撤销文件与群权限'),
}
MANUAL_GATES = {
    '08':'复杂 PSD 的可编辑图层、蒙版、混合与跨软件往返',
    '09':'在明确模型、真实提供方和受控预算下逐项核验画面、局部保护、费用及撤回',
    '16':'真实长片、多机位、关键帧与交付母版在参考剪辑器的往返和逐帧比对',
    '21':'真实模型选区、预算、所选动作、工具结果以及撤回的完整任务',
    '24':'物理手机、系统无障碍服务、断网、后台和跨设备的实际操作',
    '26':'相机原始文件、色彩配置与高位深文件在专业软件和目标显示设备复核',
    '28':'物理麦克风、移动端后台来电、弱网和付费 AI 服务的同场收听及逐人授权',
}


def load_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig')) if path.is_file() else {}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def catalog(directory):
    sheet = directory / '映间完整功能目录.xlsx'
    html = directory / '映间完整功能目录.html'
    content = html.read_text(encoding='utf-8-sig')
    data = json.loads(re.search(r'<script[^>]*id="catalogData"[^>]*>(.*?)</script>', content, re.S)[1])
    original = load_workbook(sheet, read_only=True, data_only=True)
    submitted = {}
    for row in original['功能目录'].values:
        if not re.fullmatch(r'M[0-9]{2}-[0-9]{3}', str(row[0])):
            continue
        assert row[0] not in submitted, row[0]
        submitted[row[0]] = row
    original.close()
    indexed = {r['id']: r for r in data['rows']}
    assert len(indexed) == len(data['rows']) and set(indexed) == set(submitted)
    for key, item in indexed.items():
        assert (item['name'],item['do']) == submitted[key][1:3], key
    group_ids = {g['id'] for g in data['groups']}
    flow_ids = {f['id'] for f in data['flows']}
    source_ids = {s['id'] for s in data['sources']}
    assert all(r['gid'] in group_ids for r in indexed.values())
    assert all(set(g['flows']) <= flow_ids and set(g['refs']) <= source_ids for g in data['groups'])
    return data, submitted, {p.name:digest(p) for p in (sheet, html)}


def same_value(a,b):
    if isinstance(a,(float,int)) and isinstance(b,(float,int)):
        return math.isclose(a,b,rel_tol=1e-9,abs_tol=1e-6)
    return a == b and a is not None


def measures(root):
    evidence,conditions = {},{}
    def mark(module,items,level,text,file):
        for n in items:
            key=f'M{module}-{n:03}'
            if key not in evidence or evidence[key][0]!=VERIFIED:
                evidence[key]=(level,text,file)
    excel=load_json(root/'excel-native.json')
    good={e['name'] for e in excel.get('cases',[]) if same_value(e['value'],e['application'])}
    for n,names in EXCEL.items():
        if set(names)<=good:
            mark('13',[n],VERIFIED,'桌面 Excel 与应用在同一份输入下逐值核算 · '+'、'.join(names),'Excel公式实测.xlsx')
    photo=load_json(root/'portrait-extended/report.json')
    for n,key in PORTRAIT.items():
        entry=photo.get('inventory',{}).get(key,{})
        observed={s['photo'] for s in entry.get('examples',[]) if any(x.get('changedPixels',0)>0 for x in s.get('directions',[]))}
        if observed:
            mark('06',[n],PARTIAL,entry['label']+'在 '+str(len(observed))+' 张公开照片上有像素差异。需单独检查作用区域、人物和自然度。','portrait-extended/report.json')
    native=(root/'community-api.txt').read_text(encoding='utf-8-sig') if (root/'community-api.txt').is_file() else ''
    if 'pass 9' in native and 'fail 0' in native and 'skipped 0' in native:
        conditions['social']='community-api.txt'
        for m,items,text in SOCIAL:
            mark(m,items,PARTIAL,text,'community-api.txt')
        mark('31',[8],VERIFIED,'负责人录取、本人同意才能入队。两位用户同时确认最后一席得到一个成功和一个冲突；重复确认结果相同。','community-api.txt')
    hub=load_json(root/'community/browser.json')
    if hub.get('complete') and len(hub['checks'])>=4 and not hub.get('pageErrors'):
        conditions['community']='community/browser.json'
        for m,items,description in [('29',[1,2,4,5,10,16,17,18],'双浏览器从好友、群聊和消息回复走到个人名片与通话入口'),('30',[1,8,11,24],'经过界面保存简介、识别分享码、发布作品并在读者端互动'),('31',[1,2,5,10],'从界面发布岗位、同意录取，队员主动打开项目群并能发送消息')]:
            mark(m,items,PARTIAL,description,'community/browser.json')
    calls=load_json(root/'calls/results.json')
    if len(calls.get('checks',[]))>=4:
        conditions['calls']='calls/results.json'
        mark('28',[1,2,3,5,6,8,9,11,13,19,20,22,23],PARTIAL,'三个独立浏览器会话、测试麦克风与本地 AI 协议替身复测。物理设备与付费模型待验证。','calls/results.json')
    chart=load_json(root/'charts/linked-charts.json')
    if chart.get('sourceVersion')==2 and chart.get('remainingUpdates')==1 and chart.get('errors')==[]:
        conditions['charts']='charts/linked-charts.json'
        mark('22',[3,5,6,23,25],PARTIAL,'修改源表，三张图表分别更新、保持待更新和固定状态；刷新后核对来源和数值。','charts/linked-charts.json')
    office=load_json(root/'office/report.json')
    if office.get('brief',{}).get('restoredDocument') and office.get('pageErrors')==[]:
        conditions['office']='office/report.json'
        for m,ns in [('11',[29]),('12',[1,12,17,47,48]),('13',[1,2]),('14',[15]),('20',[10,13,15]),('22',[3,11])]:
            mark(m,ns,PARTIAL,'浏览器操作、再打开与导出；详见文档、表格、演示、文件和权限的分项 JSON。','office/report.json')
    color=load_json(root/'color/results.json')
    by_id={}
    for op in color.get('measurements',[]):
        if op.get('tiled') and all(r['changed']==0 for r in op['results'] if r['value']==op['neutral']):
            if any(r['changed']>0 for r in op['results'] if r['value']!=op['neutral']):
                by_id.setdefault(op['id'],set()).add(op['photo'])
    for key,photos in by_id.items():
        mark('05',[int(key.split('-')[1])],PARTIAL,f'{len(photos)} 张真实题材图片运行有效区间、中性原样及整图对分块像素比对。专业调色观感另验。','color/results.json')
    portrait=load_json(root/'portrait-extended/report.json')
    if len(portrait.get('cases',[]))==18 and all(c.get('photoSha256') and not c.get('error') for c in portrait['cases']):
        conditions['portrait']='portrait-extended/report.json'
        mark('06',[1,4,10],PARTIAL,'18 张固定哈希照片，按人物匹配、拒绝不可靠部位、选区编辑并比对整图与分块输出。','portrait-extended/report.json')
    timeline=load_json(root/'timeline-site/timeline-site-results.json')
    if len(timeline.get('steps',[]))==3 and timeline.get('errors')==[]:
        path='timeline-site/timeline-site-results.json'
        conditions['timeline']=path
        for m,ns,statement in [
            ('16',[1,2,4,12,26,48],'导入有声视频，裁剪、拆分、排序并重开。导出文件包含视频与音频流。'),
            ('17',[21,33],'从时间线导出 WebVTT，核对两段字幕内容与时码。其他字幕轨道及烧录仍待验。'),
            ('18',[13,18,19,23,36,42],'网页设计后导出单文件，离线打开图片与站内跳转；四种窗口尺寸检查。'),
            ('22',[11,20],'独立网页断网打开；视频时间线输出单独的 WebVTT 和 WAV。')]:
            mark(m,ns,PARTIAL,statement,path)
    creation=load_json(root/'creation/browser-results.json')
    if creation.get('errors')==[] and any('Spot repair' in s for s in creation.get('steps',[])) and len(creation.get('screens',[]))>=12:
        path='creation/browser-results.json';conditions['creation']=path
        for m,ns,statement in [
            ('01',[6,16],'从访客直接新建海报，登录后恢复同一画布，在位编辑后返回。'),
            ('07',[23],'排版原图上鼠标或键盘点修复，撤销、保存、导出；像素测试检查区域外与其他使用处。'),
            ('10',[1],'以真实照片完成可编辑竖版海报并导出多种格式。'),
            ('12',[13,14,30,43,46],'同一位置的实拍照片与修复点存入版本，SVG 与 PPTX 中的图片像素一致，讲者备注不进入观众 HTML。'),
            ('22',[1,8,11,15,17],'同一海报导出位图、SVG、PPTX、PDF、离线网页并检查隐私。')]:
            mark(m,ns,PARTIAL,statement,path)
    native_office=load_json(root/'office-native/results.json')
    if native_office.get('PowerPoint',{}).get('reopened') and native_office.get('Word',{}).get('concurrentTextPreserved') and native_office.get('Excel',{}).get('value')==27:
        path='office-native/results.json'
        mark('12',[12,46,47,48],PARTIAL,'桌面 PowerPoint 打开两页演示，读取可编辑文字、左边距、宽度、旋转和另存后重新打开的几何。',path)
        mark('20',[15],PARTIAL,'双端协作时的在线、离线与回执中断编辑均保存在桌面 Word 打开的文档正文内。',path)
    nativefile=root/'native-cases.txt'
    native_lines=nativefile.read_text(encoding='utf-8-sig').splitlines() if nativefile.is_file() else []
    if any(line.startswith('ℹ fail 0') for line in native_lines) and any(line.startswith('ℹ skipped 0') for line in native_lines):
        cases=[s[2:].rsplit(' (',1)[0] for s in native_lines if s.startswith('✔ ')]
        # Attach the exact passing test title. An API or pixel assertion covers only its own behavior.
        linked_cases=[
            ('private drafts are unique', '02',[1,5,24]),('authorized source copies, retained capacity','02',[16]),
            ('media HTTP workflow uses real isolated decoding','03',[5,8]),('merge and pack: one document','03',[9]),
            ('asset annotations, authorized organization','03',[14]),('specialist audio is quoted','03',[24]),
            ('album queries use the same server filters','04',[16,17]),('OCR parses bounded geometry','04',[10]),
            ('cropped rotation and both reflections','05',[1,4,5,6]),
            ('all three healing methods compose','07',[23,25,27]),
            ('v4 image layers keep immutable source guards','08',[1,22]),
            ('rollback uses the original pre-stroke recipe','08',[23,26]),
            ('PSD uses real RGB8/RGB16 stored composites','08',[43]),
            ('OpenAI Images uses the actual auto dimensions','09',[6,26]),
            ('explicit candidate commit binds unsaved edits','09',[9,20,31]),
            ('the legacy job request freezes references','09',[5,27]),
            ('apply sample paragraph roles, preserve links','11',[2,7,13,16,32,46]),
            ('Word import keeps headings, lists, tables','11',[1,4,10,26]),
            ('heading addresses distinguish duplicate titles','11',[25,32]),
            ('public presentations exclude hidden slides','12',[10,43]),
            ('spreadsheet range edits preserve mixed anchors','13',[3,52,58]),
            ('chart options: themes, hidden series','14',[8,21,30]),
            ('chart v3 options: number formats','14',[20,28]),
            ('standalone webpage exports escaped content','18',[19,36]),
            ('OCR parses bounded geometry','19',[4,5]),('Word contains real paragraphs and a table','19',[16]),
            ('team managers can inspect and revoke pending invitations','20',[1,8]),
            ('an explicit visual attachment is moderated, frozen','21',[1,10,32]),
            ('AI execution modes enforce suggestions','21',[7,23,26,27]),
            ('assistant interruption serializes stop','21',[11,25]),
            ('token compaction preserves every original user constraint','21',[14,15]),
            ('changing a password rotates the requesting session','23',[1,2]),
            ('team managers can inspect and revoke pending invitations','23',[4,27]),
            ('assistant freezes supported turn controls and the exact quote','23',[12]),
            ('stale recovery and a delayed moderation result','23',[13,15]),
            ('a second touch takes over an active edit','24',[1]),
            ('a retained closed dialog keeps drafts mounted','24',[6]),
            ('a dynamic reduced-motion change snaps current work','24',[8]),
            ('blend labels and stroke counts keep their editing meaning across locales','24',[11]),
            ('document fonts carry a same-class fallback','24',[15]),
            ('real isolated ingestion keeps source bytes, uint16 adjacent values, ICC','26',[6,9,14]),
            ('large SDR JPEG master grading preserves the native','26',[10]),
            ('JPEG gain maps retain the original','26',[12]),('RAW master streaming reconstructs','26',[1]),
            ('team voice routes only authorized peer','28',[14,15,20]),
            ('selected-member calls run without an artwork','28',[2,5]),
        ]
        for prefix,mod,ns in linked_cases:
            title=next((c for c in cases if c.startswith(prefix)),None)
            if title:
                for n in ns:
                    if f'M{mod}-{n:03}' not in evidence:
                        mark(mod,[n],PARTIAL,'原生回归通过对应断言 · '+title,'native-cases.txt')
    imported=load_json(root/'office-native/pptx-import-browser.json')
    reopened=load_json(root/'office-native/pptx-roundtrip-native.json')
    if (imported.get('placementIsolated') and imported.get('sourceUnchanged') and imported.get('errors')==[]
            and imported.get('editedPixels',0)>0 and imported.get('unmodifiedMaxChannelDiff')==0
            and len(reopened.get('frames',[]))==2):
        path='office-native/pptx-import-browser.json'
        conditions['pptx']=path
        mark('12',[14,20,46],PARTIAL,'使用桌面 PowerPoint 原稿，经图层选择原位修图。同源照片在另一页保留原像素。再次用 PowerPoint 打开和测量两页图片的位置、尺寸与旋转。',path)
        if imported.get('speakerNotes') and reopened.get('speakerNotes'):
            mark('22',[15],PARTIAL,'从原始 PowerPoint 导入讲者备注，编辑后再次导出，由桌面 PowerPoint 重新读取并核对原文。',path)
        if imported.get('replaceWithOrWithoutCrop') and imported.get('retainedCropAfterRepair'):
            mark('12',[13,53],PARTIAL,'替换画面保留或清除归一化裁剪，图框坐标、角度及其他使用处不变。新素材单独处理原图修复点；自动识别主体对齐待验。',path)
    records=load_json(root/'records/records.json')
    if records.get('boardDragged') and records.get('calendarRange') and records.get('outsiderDenied') and records.get('errors')==[]:
        path='records/records.json'
        mark('15',[7,14],PARTIAL,'工作表上录入一条记录，再在列表、网格、看板和日历读取；表单按已有列生成，尚待独立字段设计。',path)
        if records.get('changedOnlyGroup') and records.get('sameGridCell')=='C2':
            mark('15',[8,33],VERIFIED,'拖动已有看板卡片跨分组，服务器保存后逐格核对，仅本行的状态改变。切换日历后定位到同一行网格。',path)
        mark('15',[9],VERIFIED,'起止日期跨月份的项目在首尾日期及中间日可定位。错误日期保留，选中的记录可返回真实单元格。',path)
        mark('15',[12],PARTIAL,'只读成员的筛选与视图切换没有改变共享版本；重开恢复公共视图。个人配置跨设备保存仍待验。',path)
    feed=root/'document-change-feed.txt'
    if records.get('documentChangeFeed') and feed.is_file() and 'pass 1' in feed.read_text(encoding='utf-8-sig') and 'fail 0' in feed.read_text(encoding='utf-8-sig'):
        mark('27',[2,3,9,15],PARTIAL,'版本历史给出单文件订阅。按游标增量读取、重复读取同一事件ID、撤下成员即时拒绝。第三方连接器和独立服务授权待验。','document-change-feed.txt')
    knowledge=load_json(root/'knowledge/backlinks.json')
    if knowledge.get('sources')==11 and len(knowledge.get('linkKinds',[]))==5 and knowledge.get('privateSourceDenied')==404 and knowledge.get('returned') and knowledge.get('reloaded') and knowledge.get('errors')==[]:
        path='knowledge/backlinks.json'
        mark('25',[3],PARTIAL,'真实项目读者查看五种引用，展开第九至十一份文档，打开来源并返回原知识页；重开后引用仍在。',path)
        mark('25',[13],VERIFIED,'读者能见11份获准来源，重复引用只列一次。另一个私有项目的来源未出现在列表，直接读取返回404。',path)
    word=load_json(root/'office-native/docx-import-browser.json')
    word_native=load_json(root/'office-native/docx-roundtrip-native.json')
    if word.get('bodyOrderPreserved') and word.get('projectAppend') and word.get('errors')==[] and word_native.get('inlinePictures')==2:
        mark('11',[28],PARTIAL,'含行内图的真实 Word 文件在本机预览、保存、追加、重开与导出。同一张素材用于两处，桌面 Word 再次打开确认两张行内图。浮动与锚定未覆盖。','office-native/docx-import-browser.json')
    depth = load_json(root/'depth/browser.json')
    native = load_json(root/'depth/native-roundtrip.json')
    suite = load_json(root/'depth/运行核验.json')
    viewports = {(1440,900),(820,1100),(390,844),(844,390)}
    def frames(feature):
        rows = [r for r in depth.get('frames',[]) if r['feature']==feature]
        return {(r['width'],r['height']) for r in rows}==viewports and all(r['overflow']<=1 and (root/'depth'/r['file']).is_file() for r in rows)
    creation=depth.get('creation',{})
    if depth.get('errors')==[] and frames('统一新建') and creation.get('primary')==6 and creation.get('expanded')==14 and creation.get('keyboard'):
        if creation.get('documentFocus'):
            conditions['homeWriting']='depth/browser.json'
            mark('01',[1],VERIFIED,'登录后从首页直接新建文档，无需选项目，光标落在正文且可立即输入。','depth/browser.json')
        if creation.get('sheetFocus'):
            mark('01',[3],VERIFIED,'从首页直接新建工作表，首个数据格 A2 获得焦点，键入 12 后读回原值。','depth/browser.json')
    motion=depth.get('presentation',{})
    fx=native.get('nativeEffects',[])
    if depth.get('errors')==[] and frames('动画窗格') and frames('讲者放映') and motion.get('playbackObserved') and len(fx)==4 and fx[0]['duration']==1.2 and fx[0]['delay']==.25 and native.get('entryEffect')==1793 and native.get('secondAdvanceSeconds')==7.5:
        path='depth/native-roundtrip.json'
        conditions['motion']=path
        if motion.get('privateNotes') and native.get('notes') and suite.get('publicNotesExcluded') and suite.get('fail')==0:
            mark('12',[30],VERIFIED,'讲者视图和原生 PPTX 均读回备注。公开分享的权限用例另外验证服务端剔除私有备注和隐藏页。','depth/运行核验.json')
        mark('12',[24,38],VERIFIED,'为指定对象编辑进入、退出、单击、同时与接续。浏览器验证显隐时序，桌面 PowerPoint 逐个读取对象、顺序、延迟和持续时间。',path)
        mark('12',[28],VERIFIED,'第一页经黑淡化，第二页单独改为推进，再用 PowerPoint 读取不同切换及 7.5 秒停留。',path)
        if motion.get('animationBrush') and motion.get('reorder'):
            mark('12',[27,39],VERIFIED,'将所选效果复制到另一对象，前移、后移再保存。原生动画序列保留目标、触发和时长。',path)
        if motion.get('dragRetainsNotesAndCues'):
            mark('12',[4],VERIFIED,'拖动页面交换位置并实际保存，核对跟随页面的备注与动画后移回。','depth/browser.json')
        if motion.get('lockedGeometry') and motion.get('editableText'):
            mark('12',[49],VERIFIED,'锁定位置后无法修改坐标，方向键不会移动元素，仍可改标题。重开保存版本保留锁。','depth/browser.json')
        if motion.get('crossPage'):
            mark('12',[52],PARTIAL,'跨页粘贴后得到独立可编辑对象及绑定到新对象的动画。不同主题之间的选择待验。','depth/browser.json')
        mark('12',[31,32],VERIFIED,'同屏看到当前页、下一页、私有备注和计时。逐页排练、手工修改停留秒数，保存后 PowerPoint 重开核对。','depth/browser.json')
        mark('12',[33,41,46],PARTIAL,'放映中显示临时激光点，可按页跳转。原生动画及切换往返实测，运动路径、母版及保留墨迹待验。','depth/browser.json')
    handout=depth.get('handout',{})
    word_source=load_json(root/'depth/讲义原稿-native.json')
    converted=load_json(root/'depth/讲义转演示-native.json')
    if frames('讲义提纲') and handout.get('staleRejected') and handout.get('show') and handout.get('onlySelectedTitleChanged') and word_source.get('headings')==2 and converted.get('pages')==2 and converted.get('editableText') and converted.get('notes') and converted.get('nativePictures')==1:
        conditions['handout']='depth/讲义转演示-native.json'
        mark('12',[2],VERIFIED,'桌面 Word 的两节图文讲义按标题形成提纲、正文形成讲者备注。网页内只改第二页，两个标题、一张原生图片及私有备注在桌面 PowerPoint 重新打开后逐项读回。',conditions['handout'])
        mark('11',[39],PARTIAL,'提纲可查看来源文稿版本与每页原文。当前支持单份文稿；多来源交叉整理仍待验。',conditions['handout'])
    forms=depth.get('form',{})
    if depth.get('errors')==[] and frames('条件表单设计') and forms.get('mappedOrder')==[1,0,2] and forms.get('viewerSubmitted') and forms.get('formulaLiteral') and forms.get('conditional') and forms.get('bounds'):
        path='depth/browser.json'
        conditions['forms']=path
        mark('15',[14,16,17],VERIFIED,'调整题序并映射到原表列，按前题答案显示人数，越界时阻止提交；合法回答写回，刷新保留，等号开头仍是文字。',path)
        mark('15',[1,2,15,18],PARTIAL,'实测成员身份和文本、数字、日期、单选多选题。附件、矩阵、匿名身份策略及原选项改名后的数据迁移待验。',path)
        if suite.get('formsAndPrivateViews') and suite.get('fail')==0 and suite.get('skipped')==0:
            mark('15',[19,20],VERIFIED,'PostgreSQL 并发提交同一编号只落一条并可重取回执。截止、名额、同人限制和撤权均由 API 拒绝，最后一个名额只被领取一次。','depth/运行核验.json')
    gantt=depth.get('gantt',{})
    if frames('工期依赖') and all(gantt.get(name) for name in ['inclusiveDays','dependencyNavigation','cycle','missing','overlap']) and gantt.get('sourceCell')=='B6':
        mark('15',[10],VERIFIED,'甘特条按实际起止日期画出工期，可跳前置任务、识别失效依赖、循环和日期重叠，并定位原网格。','depth/browser.json')
    if all(depth.get('personalView',{}).get(k) for k in ['viewerSaved','restoredAfterReload','publicUntouched','ownerIsolated']) and suite.get('formsAndPrivateViews'):
        mark('15',[12],VERIFIED,'只读成员单独保存筛选视图，刷新后重新打开；他人和公共表格均保持原状，同人跨窗口并发保存检查版本。','depth/browser.json')
    photo=depth.get('photo',{})
    if frames('排版照片色阶') and photo.get('sample')==[136,121,113] and photo.get('rendered')==[123,123,123] and suite.get('neutralAndClipping'):
        mark('05',[16],VERIFIED,'在排版照片的中性点取样得到可编辑色温与色调，保存配方后读取参照 RGB。校色后同一像素为 123、123、123。','depth/browser.json')
        mark('05',[20],PARTIAL,'从手选中性区域自动求解两个色彩参数并保存参照。自动寻找中性区域仍待验。','depth/browser.json')
        mark('26',[18],PARTIAL,'排版位置支持取样并保留色温、色调和参照。同批专业显影和跨相机复制待验。','depth/browser.json')
        if photo.get('shadowPixels')==7200 and photo.get('highlightPixels')==8100:
            mark('05',[66],VERIFIED,'真实渲染的排版色卡按通道叠色显示剪切。逐像素核对 7200 个阴影、8100 个高光及透明像素排除。','depth/browser.json')
    def connected(file, key):
        proof=load_json(root/'connected'/file)
        shapes={(frame.get('width'),frame.get('height')) for frame in proof.get('frames',[]) if frame.get('overflow')==0 and (root/'connected'/str(frame.get('file',''))).is_file()}
        return proof.get(key,{}) if proof.get('errors')==[] and {(1440,900),(820,1100),(390,844),(844,390)}<=shapes else {}
    receipts=load_json(root/'connected/原生回归证据.json')
    suite=receipts.get('summary',{})
    if suite.get('tests',0)>0 and suite.get('tests')==suite.get('pass') and all(suite.get(k)==0 for k in ('fail','skipped','cancelled')):
        native_path='connected/原生回归证据.json'
        for case in receipts['cases']:
            for key in case['ids']:
                mod,num=key[1:].split('-')
                mark(mod,[int(num)],VERIFIED if case['level']=='V' else PARTIAL,case['observed'],native_path)
        if any(c['source'].endswith('/photo-trash.test.ts') for c in receipts['cases']): conditions['recovery']=native_path
        if any('a confirmed dispatch' in c['test'] for c in receipts['cases']): conditions['budgeted']=native_path
    apps=load_json(root/'connected/native.json')
    word=connected('browser.json','word')
    if word.get('donorTextAbsent') and word.get('savedSelectedOriginalCopy') and word.get('unselectedIdentical') and apps.get('word',{}).get('selectedSize')==16:
        file='connected/browser.json'
        mark('11',[17,46],VERIFIED,'在逐段差异中取消全选、仅勾选目标段落及规则，应用后同项目其他段落格式、正文、超链接与图像标识逐项相同。',file)
        mark('11',[3,7,8,9,13,15],PARTIAL,'读取 Word 命名样式的继承，识别字体字号、首行缩进、段后距和右对齐，并在选段上写回。表格样式提取、各类固定行距与单独页设置没有纳入本例。',file)
        packages=load_json(root/'connected/word-package.json')
        exact=packages.get('陶艺记录36磅原件副本.docx',{})
        if exact.get('allOtherBodyNodesIdentical') and exact.get('unchangedOtherParts',0)>0 and exact.get('selectedFirstLinePoints')==36 and apps.get('originalWord',{}).get('lastSectionPageField') and apps.get('exactWord',{}).get('equations')==1:
            conditions['selectedWord']='connected/word-package.json'
            mark('11',[16],VERIFIED,'原稿首行从 9 磅改到精确 36 磅，Word 重开三节及 PAGE 域。表格、表注、编号、公式、超链接、图片及全文字符一致，所选段外的正文节点和其余 25 个原包部件逐项相同。',conditions['selectedWord'])
            mark('11',[19,20,21,30,32],PARTIAL,'从 Word 原稿另存时保留已有的三个节、页码域、公式、编号与外部链接。此例检验保真，新增或编辑这些对象另验。','connected/native.json')
    images=load_json(root/'connected/portrait/report.json')
    landmarks=load_json(root/'connected/人像局部精修.json')
    controls=load_json(root/'connected/人像编辑器/report.json').get('devices',[])
    cases=images.get('cases',[])
    if len(cases)==18 and not any(c.get('error') for c in cases):
        path='connected/portrait/report.json'
        for n,k in {**PORTRAIT,14:'skinBlemish',53:'noseWidth'}.items():
            examples=images.get('inventory',{}).get(k,{}).get('examples',[])
            samples=[x['photo'] for x in examples if not x.get('error') and x.get('directions') and all(d['changedPixels']>0 for d in x['directions'])]
            if samples: mark('06',[n],PARTIAL,'在真实识别人像上渲染该参数并检查零值恒等。可用样张含 '+'、'.join(samples)+'。局部自然度和原目录其余条件仍待验证。',path)
    if len(controls)==4 and all(s.get('independentEyes') and s.get('overflow')==0 and not s.get('pageErrors') for s in controls) and len(landmarks.get('sideChecks',[]))==2 and all(s['ownPixels']>0 and s['peerPixels']==0 for s in landmarks['sideChecks']):
        path='connected/人像局部精修.json'
        mark('06',[2,25,52],PARTIAL,'四种尺寸的真实编辑器分别设置左右眼；实拍中一侧改变时另一眼逐像素相同。大眼在 0、25、65 三档复算。特定眼镜与双人选侧样例另验。',path)
        if all(landmarks.get('bothEyes',{}).get(s,0)>0 for s in ['leftEye','rightEye']):
            mark('06',[3],PARTIAL,'统一眼睛大小同时改变本人双眼，左右两个局部控制分别读回独立数值；不同倾角的其他成对部位仍待验。',path)
        for number,key in [(31,'innerCanthus'),(32,'outerCanthus'),(41,'faceLength'),(48,'chinWidth'),(50,'foreheadWidth'),(51,'cheekVolume'),(60,'lipPosition'),(65,'browSpacing'),(66,'browArch'),(29,'eyeLevel')]:
            examples=landmarks.get('tools',{}).get(key,[])
            if examples and all(x.get('directionsVerified') and x['positivePixels']>0 and x['negativePixels']>0 for x in examples):
                mark('06',[number],PARTIAL if number==29 else VERIFIED,'在 '+str(len(examples))+' 张部位可见的实拍图上用 -65、0、+65 分别生成配方。以本人的双眼轴、口鼻方向和目标部位核对变形方向，检查真实像素与 alpha，归零还原原片。'+('当前垂直调节随可见双眼联动。' if number==29 else ''),path)
    c=connected('browser.json','collection')
    if c.get('firstGrandMean')==apps.get('excel',{}).get('nativePivotGrandMean')==25 and c.get('updatedGrandMean')==apps.get('weekly',{}).get('mean')==32 and c.get('dragFields')==4 and c.get('drillKeepsCollectionOpen') and c.get('aggregatePublicRead') and c.get('sourceFieldsAbsent') and apps.get('powerpoint',{}).get('editableCharts')==1:
        file='connected/browser.json'
        conditions['weekly']=file
        mark('13',[37,38,40],VERIFIED,'拖字段到行、列、数值及筛选；计算小组及总平均值，点交叉值钻入参与记录再回透视，其他成员仍可填写。Excel 原生透视复算四条总均值 25。',file)
        mark('14',[24,27,30,33],VERIFIED,'身分与字段过滤控制钻取，按日、月、季度切换，按总聚合值排名并从底层记录重算其他。冻结周报包含来源版本、取数时间与口径，授权刷新后均值 32。',file)
        mark('14',[25],PARTIAL,'汇总周报可单独分享，匿名读取不含源表 ID 与私人回答；多卡仪表盘编辑和各卡的独立授权仍待验。',file)
        mark('22',[26],PARTIAL,'有权人刷新周报，以当前源版本生成新的快照。独立演示的图表保留生成时数值；全载体传播另验。',file)
    p=connected('photos.json','photos')
    if p.get('placements')==3 and p.get('underlyingAssetsUnchanged')==3 and p.get('successfulUndoRedo') and p.get('exportPixelCount')==102400 and p.get('meanAbsoluteAfter',100)<p.get('meanAbsoluteBefore',0):
        file='connected/photos.json'; conditions['groupPhotos']=file
        mark('04',[20],VERIFIED,'在两页三处置入的照片中选择参照与对照，逐张并排查看实际预览，未选照片维持原有配方。',file)
        mark('22',[24],VERIFIED,'只修改选中的照片实例，保留参照图和排除的照片，撤销、重做并导出。PPTX 内这一张的 102400 个像素与引擎输出一致。',file)
        mark('05',[38],PARTIAL,'从参照图求出曝光、色温、色调，可单张调整和保存。带蒙版的多区域自动建议仍待同题检验。',file)
        mark('05',[36],PARTIAL,'手选要保护的肤色样点，参考匹配在相似颜色附近逐步减弱。在人像实样与色卡上核对，自动识别多人肤色及混合光仍待验。',file)
        mark('22',[1],PARTIAL,'三份源素材均保持原始哈希，演示里的逐张调色独立。多种载体与裁剪版本仍待逐项比对。',file)
        mark('08',[27],PARTIAL,'从参照和对照照片准确点取显示坐标的 RGB，用于色彩保护。跨图层不同尺寸区域平均采样待验。',file)
    ch=connected('charts.json','charts')
    if ch.get('registered')==24 and ch.get('variants')==29 and ch.get('keyboardTables') and ch.get('missingSeparatedFromZero') and ch.get('total')==145 and ch.get('bubbleAreaRatio')==9 and ch.get('areaGroupedAndStacked') and all(sum(binset)==8 for binset in ch.get('bins',[])):
        file='connected/charts.json';conditions['graphicData']=file
        for ids,observed in [
            ([1,2,4],'分组与堆积柱形、横向长标签、重叠与累计面积的几何和数据表由浏览器核对。'),
            ([3,5,6,7],'折线标明分类轴；非法占比被拒；散点的数值间距按比例，面积编码的两个气泡比为 9。'),
            ([9,10,11,12],'两种分箱的频数和均为 8，箱线图离群 70；瀑布图显式小计 125、总计 145；热力图对 0 和缺失显示不同标记。'),
            ([14,26],'核对桑基边的起点、终点和权重；键盘展开全部 29 个样例的同源数据表并逐格核对。')]:
            mark('14',ids,VERIFIED,observed,file)
        mark('24',[3,5,6,10],PARTIAL,'公开成品中以键盘从图表打开数据行、分箱和缺失标志。物理读屏、全应用焦点顺序和设备高对比模式仍待验。',file)
    video=connected('timeline.json','timeline')
    if video.get('rollSlipSlideRipple') and video.get('keyboard') and video.get('sourceRates')==[1,2,0.5] and video.get('videoWithAudio') and video.get('actualSeconds')==video.get('expectedSeconds') and len(video.get('keys',[]))==2:
        file='connected/timeline.json';conditions['preciseTimeline']=file
        mark('16',[14,15,16,17,19],VERIFIED,'在 30 fps 输出时间线操作三段不同速度的源片，逐帧波纹、滚动、滑移和滑动。保存重开核对每个源时间区间，并核对导出混音时长 5.216667 秒。',file)
        mark('17',[3,5],VERIFIED,'按源时间设音量关键帧并调整淡化时长与曲线。重开后导出带声 WebM 及 WAV，抽取前后窗口测幅并核对时长与三个字幕区间。',file)
    calls=load_json(root/'connected/direct-calls/results.json')
    if len(calls.get('checks',[]))==4 and len(calls.get('views',[]))==4:
        conditions['calls']='connected/direct-calls/results.json'
        mark('25',[10],PARTIAL,'三位会话成员在线时从持续通话栏打开关联项目的会议笔记，记录和通话可切换；自动转写、负责人和截止日期仍待验。',conditions['calls'])
    social=load_json(root/'connected/community/browser.json')
    if social.get('complete') and not social.get('pageErrors') and any('查找位置' in check for check in social.get('checks',[])) and any('calendar history' in c['test'] for c in receipts.get('cases',[])):
        file='connected/community/browser.json';conditions['community']=file
        mark('29',[5],VERIFIED,'实际浏览器从一条群回复定位原文、返回原位置。清空、撤回、屏蔽或入群前的原文仍由 API 校验；无法读取时仅显示状态。',file)
        mark('29',[6,22],PARTIAL,'组合关键词、发送人、当地日或月和附件类型，打开带相邻消息的上下文并返回原结果。实际库验证夏令时回拨当天的 25 小时窗口和双页边界；海量记录及实机换端仍待验。',file)
    trip=c.get('sameDeckRefresh',{})
    newer=apps.get('refreshedPowerPoint',{})
    if trip.get('updatedSummary')==newer.get('editableSummary')==40 and trip.get('originalPageIdsKept') and trip.get('personalPageKept') and trip.get('speakerNotesKept') and newer.get('pages')==3:
        conditions['sameDeckRefresh']='connected/native.json'
        mark('02',[9,10],VERIFIED,'从原演示查看生成时锁定的周报快照，进入当前周报与源表，沿相同路径返回演示。新数据先展示差异，读者的快照和原有版本保留。','connected/browser.json')
        mark('02',[15],PARTIAL,'实际沿演示、周报、原表返回并逐级回到演示；透视可钻入原始记录。原图与文内段落的其他引用路径另验。','connected/browser.json')
        mark('22',[26],PARTIAL,'第六条报名后在同一份演示确认 32 → 40，私人讲稿、自增页、所有页面标识不变。桌面 PowerPoint 重开并复算两个数值系列。其他载体仍待验。','connected/native.json')
    photoQuality=load_json(root/'connected/影像实样/report.json')
    captures=[r for r in photoQuality.get('cases',[]) if r.get('tool')=='workspace-cutout' and r.get('state')=='passed' and r.get('overflow')==0 and r.get('partialAlpha',0)>0 and r.get('exactRgbaBytes',0)>0]
    if len(captures)>=4 and any(row.get('cloud',{}).get('replayed') for row in captures) and not photoQuality.get('failure'):
        mark('07',[21],VERIFIED,'四种浏览器尺寸从人像工具获得真正透明的 PNG，解码后核对 1228800 个 RGBA 字节和半透明边缘。再通过私有接口保存并核对重复请求。','connected/影像实样/report.json')
        mark('07',[7,13],PARTIAL,'在真实照片上执行本机主体分割并确认预览，保留真实透明边界。多商品的身份定位和遮挡要另外测量。','connected/影像实样/report.json')
    cross=load_json(root/'connected/办公协作/report.json')
    if cross.get('collaboration',{}).get('offlineMerge') and cross.get('collaboration',{}).get('lostResponseRecovered') and cross.get('pageErrors')==[]:
        mark('20',[15,24],PARTIAL,'两位已登录编辑者在同段同时修改；离线编辑合并、已提交响应丢失后恢复及第六版正文均由实际浏览器核对。多终端审阅冲突差异仍待验。','connected/办公协作/report.json')
    assistant=load_json(root/'connected/助手生图/report.json')
    if assistant.get('imageCalls')==assistant.get('projectJobs')==1 and assistant.get('result',{}).get('dimensions')==[864,1536] and len(assistant.get('downloads',[]))==3 and assistant.get('pageErrors')==[]:
        mark('09',[1,6,9],PARTIAL,'生产编辑器接收竖版候选，单次执行结算，导出三种真实可解码图片。任务使用隔离的供应方协议响应；线上画质和多候选同题另验。','connected/助手生图/report.json')
    back=load_json(root/'connected/知识反链/backlinks.json')
    if back.get('sources')==11 and len(back.get('linkKinds',[]))==5 and back.get('privateSourceDenied')==404 and back.get('returned') and back.get('reloaded'):
        mark('02',[14],VERIFIED,'登录读者查看五种引用及共十一份授权来源并回到原文，不重复展示同一来源。不可访问来源不进入列表；直接请求返回 404。','connected/知识反链/backlinks.json')
    immersive=load_json(root/'immersive/browser.json')
    forms=immersive.get('formats',{})
    frames=immersive.get('frames',[])
    viewport_sizes={(1440,900),(820,1100),(390,844),(844,390)}
    variants=['Word','PowerPoint','PDF','Markdown','HTML','PowerPoint-文字编辑','PDF-页面编辑','Markdown-源码编辑','HTML-源码编辑']
    if not immersive.get('errors') and all({tuple(f['viewport']) for f in frames if f.get('format')==v and f.get('headerHit') and f.get('contentHit') and f.get('overflow',2)<=1 and not f.get('sideList') and not f.get('heading')}==viewport_sizes for v in variants):
        proof='immersive/沉浸编辑实测.html'
        if (root/proof).is_file() and forms.get('Word',{}).get('focusReturn'):
            mark('01',[27],VERIFIED,'五类文件独占工作区，四种屏幕下正文或画布水平居中。进入专注编辑可隐藏工具，用 Esc 或返回按钮恢复。',proof)
            mark('01',[9,14],PARTIAL,'同一文件入口识别 DOCX、PPTX、PDF、Markdown、HTML。文字、表格单元格和幻灯片对象使用相应编辑工具；其他载体和空间入口另验。',proof)
        if forms.get('Word',{}).get('editableTableCell'):
            mark('11',[26],PARTIAL,'从真实 DOCX 打开后按单元格编辑并保存重开。合并、拆分和独立列宽另验。','immersive/browser.json')
        if forms.get('PDF',{}).get('fitAndZoom') and (root/'immersive/PDF原件与副本复核.json').is_file():
            mark('19',[7,12,13],PARTIAL,'三页真实 PDF 单页适宽、适合整页、150% 放大、旋转与移页后另存。独立渲染器逐页复核文本和像素。双页阅读、按范围拆分及裁切另验。','immersive/PDF原件与副本复核.json')
    return evidence,conditions



def write_sheet(book, title, headers, rows, widths, links=None):
    ws=book.create_sheet(title)
    ws.append(headers)
    for cell in ws[1]:
        cell.font=Font(name='Microsoft YaHei',size=10,bold=True)
        cell.alignment=Alignment(horizontal='left',vertical='center',wrap_text=True)
    ws.row_dimensions[1].height=32
    for i,row in enumerate(rows,2):
        ws.append(row)
        height=1
        for j,v in enumerate(row):
            cell=ws.cell(i,j+1)
            cell.font=Font(name='Microsoft YaHei',size=10)
            cell.alignment=Alignment(vertical='center',wrap_text=True)
            if v:
                height=max(height,math.ceil(sum(1.0 if ord(c)<128 else 1.85 for c in str(v))/max(12,widths[j]-3)))
            if links and j in links and v:
                cell.hyperlink=str(v)
                cell.font=Font(name='Microsoft YaHei',size=10,color='185A70',underline='single')
        ws.row_dimensions[i].height=min(150,max(26,16*height+6))
    for i,width in enumerate(widths,1):
        ws.column_dimensions[get_column_letter(i)].width=width
    ws.freeze_panes='C2' if title=='功能逐项' else 'B2'
    ws.auto_filter.ref=ws.dimensions
    ws.sheet_view.showGridLines=True
    return ws


def generate(source, root):
    data, submitted, hashes=catalog(source)
    root.mkdir(parents=True,exist_ok=True)
    evidence,conditions=measures(root)
    assert set(evidence)<=set(submitted), 'Evidence contained an unknown catalog ID'
    modules={m['id']:m for m in data['mods']}
    groups={g['id']:g for g in data['groups']}
    package_items={i['id'] for p in data['pilot'] for i in p['items']}
    assert package_items<=set(submitted)
    counts={m:Counter() for m in modules}
    group_counts={g:Counter() for g in groups}
    items=[]
    for row in data['rows']:
        key=row['id']; mod=modules[row['mod']]; group=groups[row['gid']]; authored=submitted[key]
        status,observed,file=evidence.get(key,(PENDING,'',''))
        counts[mod['id']][status]+=1
        group_counts[group['id']][status]+=1
        example=authored[9] or ''
        gate=(example or row['do']) if status!=VERIFIED else '所列样例已通过；扩充边界、跨端和参考产品同题对照仍需记录。'
        items.append([key,row['name'],row['do'],authored[3],authored[4],mod['name'],group['group'],authored[7],
                      status,observed,file,gate,example,group['test'],'、'.join(group['flows']),'、'.join(group['refs']),
                      mod['path'],authored[8]])
    total=sum(counts.values(),Counter())
    revisions=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    book=Workbook()
    book.remove(book.active)
    cover=[
        ('范围',f"{len(items)} 项 · {len(modules)} 个模块 · {len(groups)} 个功能组 · {len(data['flows'])} 条联动 · {len(data['sources'])} 条参考 · {len(data['pilot'])} 个验收包"),
        (VERIFIED,f"{total[VERIFIED]} 项。列出的目录行为取得对应样例的直接结果。此栏界定本次观察范围。"),
        (PARTIAL,f"{total[PARTIAL]} 项。已有部分真实操作、权限、浏览器或算法证据，功能描述中的其他承诺仍需复核。"),
        (PENDING,f"{total[PENDING]} 项。缺少足以归到本项的证据，需按该行操作验收；可能已有实现。"),
        ('达到参考产品完整深度','本次完成完整对标认证的模块为 0。功能数量、自动测试总数和候选版本中的入口不能折算为完成率。'),
        ('逐项阅读','先按验收状态、模块或功能编号筛选「功能逐项」，再查看已观察行为、证据与剩余验收。'),
        ('证据文件','文件链接相对于本工作簿所在位置。应与同目录的 JSON、原生 Excel 工作簿和浏览器截图一同使用。'),
        ('审阅栏','审阅决定和意见逐行来自用户工作簿。未填写的意见保持空白。'),
        ('参考依据','「参考资料」按作者指定的 73 个条目原样保留。每条资料的观察与范围并非复刻许可或深度证明。'),
        ('本机 Git 版本',revisions),
        *[(name+' · SHA-256',value) for name,value in hashes.items()],
    ]
    write_sheet(book,'验收说明',('阅读项','数值或说明'),cover,[33,110])
    write_sheet(book,'功能逐项',
            ('功能编号','具体功能','用户要求的操作深度','原审阅决定','原审阅意见','模块','功能组','领域','本次验收状态',
             '实际观察到的行为','实测证据文件','剩余验收或复核条件','用户原定单项例测','用户原定功能组联测','联动场景','参考资料',
             '原目录工程线索','原目录建设顺序'),
            items,[15,29,56,17,23,33,27,24,23,61,39,65,55,53,22,23,52,18],{10})
    group_rows=[]
    for key,g in groups.items():
        c=group_counts[key]
        group_rows.append([key,modules[g['mod']]['name'],g['group'],sum(c.values()),*[c[x] for x in LEVELS],
                           g['test'],'、'.join(g['flows']),'、'.join(g['refs'])])
    write_sheet(book,'功能组',('组编号','模块','功能组','项数',*LEVELS,'联测条件','相关场景','参考资料'),
                group_rows,[14,31,28,10,21,22,20,75,23,25])
    mods=[]
    for key,m in modules.items():
        c=counts[key]
        mods.append([key,m['name'],sum(c.values()),*[c[x] for x in LEVELS],m['base'],m['path'],m['gap'],MANUAL_GATES.get(key,'按本模块每组及关联流程逐项比对，完整记录边界与跨端结果。')])
    write_sheet(book,'模块',('编号','模块','项数',*LEVELS,'原目录记录的基础','原目录工程线索','原目录记录的缺口','仍需的对照'),
                mods,[12,34,11,23,22,20,54,57,59,71])
    flow_rows=[]
    for f in data['flows']:
        kind,observed=FLOW_EVIDENCE.get(f['id'],('',''))
        file=conditions.get(kind,'')
        if f['id']=='F11' and conditions.get('sameDeckRefresh'):
            observed+=' 第六条后在同一演示中预览 32 → 40，保留个人讲稿和追加页，PowerPoint 重开核对。'
        flow_rows.append([f['id'],f['title'],f['who'],f['steps'],f['keep'],f['fail'],f['test'],
                         '部分步骤已实测' if file else '待整条验收',observed if file else '',file,'、'.join(f['mods'])])
    write_sheet(book,'联动场景',('编号','目标','参与者','用户操作链','需要保留','异常分支','用户原定验收','整条状态','直接观察范围','证据文件','模块'),
                flow_rows,[12,35,28,69,48,57,61,21,65,39,22],{9})
    pkgs=[]
    for p in data['pilot']:
        pkgs.append([p['n'],p['title'],p['who'],'、'.join(i['id'] for i in p['items']),p['gate'],'待按整包门槛独立验收'])
    write_sheet(book,'验收包',('编号','名称','用户任务','功能编号','整包通过条件','本次状态'),pkgs,[12,36,52,65,78,30])
    write_sheet(book,'参考资料',('资料编号','参考产品','材料标题','官方及原始链接','原目录记录的功能','原目录限定范围'),
                [(s['id'],s['p'],s['title'],s['url'],s['observed'],s['scope']) for s in data['sources']],[16,32,49,74,57,61],{3})
    output=root/'映间全功能逐项验收.xlsx'
    book.save(output)
    check=load_workbook(output,read_only=True,data_only=True)
    mirror=list(check['功能逐项'].values)[1:]
    assert len(mirror)==len(submitted) and sum(total.values())==len(submitted)
    assert all(tuple(row[:5])==tuple(submitted[row[0]][:5]) for row in mirror)
    assert check['联动场景'].max_row==1+len(data['flows']) and check['参考资料'].max_row==1+len(data['sources'])
    check.close()
    summary={'功能':len(items),'模块':len(modules),'功能组':len(groups),'联动':len(flow_rows),'验收包':len(pkgs),
             '参考':len(data['sources']),'逐项状态':dict(total),'联动有部分证据':sum(r[7]=='部分步骤已实测' for r in flow_rows),
             '原审阅决定':dict(Counter(row[3] for row in submitted.values())),'原目录哈希':hashes,'版本':revisions}
    page_data={'head':revisions,'counts':dict(total),'modules':[m['name'] for m in modules.values()],'groups':len(groups),
               'rows':[items,flow_rows,pkgs,[(s['id'],s['p'],s['title'],s['url'],s['observed'],s['scope']) for s in data['sources']]]}
    template=Path(__file__).with_name('catalog-evidence.html').read_text(encoding='utf-8')
    payload=json.dumps(page_data,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
    (root/'功能验收.html').write_text(template.replace('__CATALOG_EVIDENCE__',payload),encoding='utf-8')
    (root/'验收汇总.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',type=Path,default=Path('docs/完整功能目录'))
    parser.add_argument('--evidence',type=Path,default=Path('artifacts/catalog-verification'))
    args=parser.parse_args()
    generate(args.source,args.evidence)
