"""Create an offline viewer from the captured browser states and verify the saved PDF."""
import base64
import hashlib
import html
import json
from pathlib import Path

import pymupdf as fitz

root = Path('artifacts/catalog-verification/immersive')
receipt = json.loads((root / 'browser.json').read_bytes())
assert len(receipt['frames']) == 36 and not receipt['errors']
pdf = receipt['formats']['PDF']
with fitz.open(root.parent / 'connected' / pdf['original']) as original, fitz.open(root / pdf['saved']) as changed:
    assert len(original) == len(changed) == pdf['pages']
    mapping = [1, 0, *range(2, len(original))]
    verified = []
    for index, source in enumerate(mapping):
        expected = original[source]
        if source == 0:
            expected.set_rotation((expected.rotation + 90) % 360)
        assert expected.get_text() == changed[index].get_text()
        samples = []
        for scale in (.8, 1, 2):
            matrix = fitz.Matrix(scale, scale)
            before = expected.get_pixmap(matrix=matrix, alpha=False)
            after = changed[index].get_pixmap(matrix=matrix, alpha=False)
            assert (before.width, before.height) == (after.width, after.height)
            assert before.samples == after.samples
            samples.append({'scale': scale, 'width': after.width, 'height': after.height,
                            'pixelSha256': hashlib.sha256(after.samples).hexdigest()})
        verified.append({'sourcePage': source + 1, 'savedPage': index + 1, 'textEqual': True, 'samples': samples})
(root / 'PDF原件与副本复核.json').write_text(json.dumps(verified, ensure_ascii=False, indent=2), encoding='utf-8')

names = ['Word','PowerPoint','PDF','Markdown','HTML']
extra = {'PowerPoint':'文字编辑','PDF':'页面编辑','Markdown':'源码编辑','HTML':'源码编辑'}
operations = {
    'Word':'从 DOCX 打开，在正文录入文字、修改单元格，保存并从文件列表重开。',
    'PowerPoint':'从 PPTX 打开，在幻灯片上直接改字，撤销、重做，再改页名并重开。',
    'PDF':'打开三页 PDF，缩放、旋转首页、调换页序并保存副本。逐页复核文本和渲染像素。',
    'Markdown':'从本机打开 Markdown，修改源码并切换预览。下载副本与编辑内容逐字一致。',
    'HTML':'从本机打开 HTML，在隔离预览中核对源码修改。下载副本与编辑内容逐字一致。'
}
payload = []
for item in receipt['frames']:
    fmt, _, edit = item['format'].partition('-')
    w,h = item['viewport']
    assert fmt in names and item['overflow'] <= 1 and item['headerHit'] and not (item['heading'] or item['sideList'])
    frame = root/item['file']
    payload.append({'format':fmt,'mode':edit or '打开文件','w':w,'h':h,'y':round(item['y']),
                    'width':round(item['width']),'alt':f'{fmt}，{edit or "打开文件"}，{w} × {h}',
                    'image':'data:image/png;base64,'+base64.b64encode(frame.read_bytes()).decode('ascii')})
template = """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>文件编辑实测</title><style>
*{box-sizing:border-box}body{margin:0;background:#f1f1ee;color:#252723;font:15px/1.55 system-ui,sans-serif}main{max-width:1520px;margin:auto;padding:clamp(12px,2.5vw,34px)}
header,nav,figcaption{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between}h1{font-size:clamp(20px,2.3vw,31px);margin:0}label{display:flex;align-items:center;gap:5px}
select{min-height:36px;border:1px solid #c5c8c0;border-radius:6px;background:#fff;color:inherit;padding:3px 6px;font:inherit}
p{margin:9px 0;color:#53584e}figure{margin:18px 0 0}img{display:block;max-width:100%;max-height:min(78dvh,1020px);margin:auto;object-fit:contain;box-shadow:0 2px 12px #25312420}
figcaption{justify-content:center;margin-top:10px;color:#53584e;font-size:13px}a{color:#285443}
</style><main><header><h1>文件编辑实测</h1><nav aria-label="选择截图"><label>文件<select id="format">FORMATS</select></label><label>屏幕<select id="size"><option value="1440">桌面 1440 × 900</option><option value="820">平板 820 × 1100</option><option value="390">手机 390 × 844</option><option value="844">横屏 844 × 390</option></select></label><label>画面<select id="mode"></select></label></nav></header>
<p id="operation"></p><figure><a id="full" download><img id="shot" alt=""></a><figcaption id="metrics"></figcaption></figure></main>
<script>
const frames=FRAMES, operations=OPERATIONS;
const format=document.querySelector('#format'), size=document.querySelector('#size'), mode=document.querySelector('#mode'), shot=document.querySelector('#shot'), full=document.querySelector('#full');
function modes(){mode.replaceChildren(...[...new Set(frames.filter(f=>f.format===format.value).map(f=>f.mode))].map(m=>new Option(m,m)));paint()}
function paint(){const f=frames.find(f=>f.format===format.value&&f.w===+size.value&&f.mode===mode.value);if(!f)return;shot.src=f.image;shot.alt=f.alt;full.href=f.image;full.download=f.alt+'.png';document.querySelector('#operation').textContent=operations[f.format];document.querySelector('#metrics').textContent='内容上缘 '+f.y+' px　内容宽 '+f.width+' px　·　点截图保存原图'}
format.addEventListener('change',modes);size.addEventListener('change',paint);mode.addEventListener('change',paint);modes();
</script></html>"""
output = template.replace('FORMATS', ''.join('<option>'+html.escape(n)+'</option>' for n in names)).replace('FRAMES',json.dumps(payload,separators=(',',':'),ensure_ascii=False)).replace('OPERATIONS',json.dumps(operations,ensure_ascii=False))
(root/'沉浸编辑实测.html').write_text(output, encoding='utf-8')
print('Verified PDF page pixels and text; embedded',len(payload),'real browser screenshots.')
