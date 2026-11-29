"""Attach explicitly matched, passing assertions from the full native/PostgreSQL suite to the catalog."""
import argparse
import hashlib
import json
import re
from pathlib import Path

# Each entry names an actual test and the portion of the catalog requirement it exercises.
# URL-independent product behavior can be complete here. Pixel/SQL-only or narrower evidence is partial.
cases = """
M05-021 M05-022 M05-023 M05-024|P|editor/smooth-curves|RGB, red, green and blue knots independently lift|在非灰度色阶上为总曲线及红、绿、蓝四条曲线分别添加锚点。用真实渲染逐像素核对指定通道增强、其他通道及 alpha 保留，再核对分块输出。不含画面取样加点。
M05-027|P|editor/v2-render|levels independently set input endpoints|用渐变样本分别设置输入、输出端点及中间调并核对导出像素；直方图各通道另外检验可见像素计数。
M05-008|P|editor/v4|true homography maps all four arbitrary corners|逐角核对四边投影变换和逆映射，确认任意有效四边形的四个源角落各自还原；触控手柄另验。
M05-032 M05-064|P|editor/editor|radial feather and inverse have bounded complementary weights|径向蒙版检查中心、渐变与外部权重，同位置反选前后之和恒为一。
M05-033|P|editor/v2-mask|linear gradient projection uses source pixel aspect|沿源图真正的宽高比计算渐变，检查方向、端点及平滑过渡；天空与地面的实拍另验。
M05-034|P|editor/v2-mask|continuous source color selection wraps hue|在不可变源图上跨越色相零点选取颜色，检验灰色及透明像素的排除。
M05-035|P|editor/v2-mask|continuous color saturation and encoded-luminance bands|分别设置亮度及饱和度范围和羽化边界，核对样本像素的选取权重。
M05-043|P|editor/v2-render|texture and clarity are signed|在相同样本上正负调节纹理与清晰度，二者空间作用不同。平坦区不受影响，透明度参与加权。
M07-026|P|editor/exemplar|exemplar synthesis restores repeating texture|修复重复纹理时以独立未损坏真值对照；选区外、透明通道及原件逐字节相同。真实复杂纹理的供体选择仍待验。
M22-026|P|web/report-presentation-update|weekly presentation updates the original objects|同一份演示可连续采用两版周报数据。保留手改样式、对象与页编号、追加页及私人备注；同项数值手改、分组变动及删除已绑定对象均拒绝整次替换。
M02-006 M02-008|V|api/document-collections|private drafts are unique and collection references|移除收录后从目标列表消失，仍能在来源项目读取同一份原件及首版内容。
M02-005 M02-024|P|api/document-collections|private drafts are unique and collection references|同一项目重复收录同一文档没有增加第二份对象。来源与收录目录独立验权，两处收录同时改版的完整样例仍待验。
M02-012|P|api/ai-decisions|concurrent identical forks create one branch|并发采纳同一候选只生成一个作品分支，复用编号改变请求被拒。
M02-016|P|api/media-copy|authorized single-asset copies retain originals|获准的跨空间素材复制实际保留原片，原片与代理只计一次容量。
M02-021 M20-030|P|api/resources-usage|ownership transfer is atomic|团队最后一位所有者受保护。完成所有权移交后，离开团队不会删除团队资源。
M03-005|P|api/media-import|start binds idempotency and reserves bytes|通过上传 API 实测续传偏移、重复块内容与容量预留。目录上传和系统级断网恢复另验。
M03-008|P|api/media-import|prepared master downloads stay private|一次性母版下载逐字节对比一致，用过的凭证不能重取。
M03-009|P|web/file-center|merge and pack|选中多个本机文件后逐件合并或打包，ZIP 内原件保持原始内容。
M03-015 M20-023|V|api/project-history-and-session|authorized document history is paged|从历史文档确认还原，得到新的版本号；旧历史仍可分页读取，同时以旧版本写入被拒。
M03-016 M03-026 M03-027|P|api/photo-trash|photo trash enforces project access|照片回收按项目权限和 48 小时保留期生效。保留期内恢复作品及修订，过期后拒绝恢复；重复引用的原文件不会误清理。
M03-019|P|web/usage-workspace|capacity accounts for retained and reserved bytes|可用容量计入在途预留与已占用字节。缺少预留值时保留未知状态；容量预警阈值另验。
M04-017 M04-019 M04-025|P|api/asset-annotations|additive migration is repeatable|实际写入名称、标签、含时区的拍摄时间和地点，校验版本冲突。原图哈希和元数据不因注释而改变，未验批次改时钟。
M04-003|P|web/local-recording|one take requests one microphone|本机采集在显式停止后产出一段声音。取消授权期间的录音不会形成可发送片段，物理麦克风质量另验。
M07-004 M07-010|P|editor/v2-mask|polygon selection has pixel-aspect-aware|多边形按像素纵横比计算向内羽化，选区外的权重严格为零。
M07-005|P|editor/v2-mask|continuous source color selection wraps hue|按原图色相范围取样，跨色相零点、灰色和透明像素均受测，空间连通模式另验。
M07-009|P|editor/v3-composite|compound union/intersection/subtract/xor|逐点核验带软边的并、交、减和异或组合，反选仍限于原区域。
M07-014 M07-015 M07-018|P|editor/matte|continuous alpha keeps the full byte range|手工遮挡笔迹和原片透明度共同决定结果。验证整段灰阶覆盖，真实玻璃、纱质样张另验。
M07-016 M07-019|P|editor/matte|RGB guided matte refines downsampled fine strands|将跨越遮挡的细丝与独立线性合成真值对照，验证软边与背景分离；真人不同发质仍待验。
M07-023 M07-027|P|editor/v4|diffusion genuinely removes an isolated defect|实际消除孤立瑕疵，未选区、保护区及源图逐像素一致。用户指定供体工作流另验。
M07-024|P|editor/v3-composite|clone strokes sample a fixed pre-paint source|仿制连续笔画从同一冻结原图区取样，无自我反复采样，最终笔迹逐像素核对。
M07-025|P|editor/v4|patch-Poisson transfers donor gradients|将供体梯度转移到目标并匹配边缘亮度，保留选区外像素。
M07-031|P|editor/restoration|bounded Richardson-Lucy improves a known directional blur|与已知方向模糊真值核对细节恢复，透明通道、保护区及原片保持有效。
M08-004|P|editor/v4|a global V4 grade reaches a composited layer|调整能实际作用于底片及已合成图层，分块与整幅渲染一致。
M08-006 M08-035|P|editor/v3-composite|paint mask, visibility and layer order|改变图层顺序、可见性及蒙版有独立像素结果，原片可恢复。
M08-007|P|editor/v3-composite|region and group enable/opacity controls|组与区域的透明度互相独立，零不透明度精确还原原图。
M08-008|P|editor/v3-composite|normal/multiply/screen/soft-light|用独立颜色方程核对正常、正片叠底、滤色、柔光和透明背景。
M08-013|P|editor/v3-geometry|translation and independent axis scales|平移和分别缩放两轴的逆向命中与渲染坐标一致。斜切数值输入另验。
M08-015|P|editor/v4|true homography maps all four arbitrary corners|四个角用真正的投影及逆变换核对，任意有效角点均还原到对应输入位置。
M08-017|P|editor/v3-composite|warp protection locks selected background pixels|液化的保护区逐字节保留颜色与透明度，触控笔压力曲线还需实机。
M08-026|P|editor/v3-composite|paint opacity and isolated erasing|擦除只影响绘画层，原图及未选区可逐像素复原。
M09-020 M09-028|P|api/ai-decisions|adopting an image as a layer preserves|通过权限与容量校验的候选可作为图层，保存原始位置、参数及不可变来源。此用例的供应商结果由测试注入。
M09-026 M23-011|P|api/ai-decisions|public discovery resolves unconfigured adapters|未配置供应方时的服务端能力清单返回不可用，且不暴露凭据。线上可计费模型另验。
M09-027 M21-003|P|api/assistant|assistant document context is project-scoped|AI 的文档上下文限定当前项目和指定版本；测试核对相关证据记录不包含正文。
M09-030 M21-024 M23-015|P|api/assistant|ambiguous Responses result stays unknown|可计费响应不确定时保留预留与派发证据，禁止自动重发；在受控供应方用例中经核对终结。
M10-008|P|web/presentation-arrange|distribution keeps the outer objects|选中多个画布对象后保持两端位置并使中间距离相等；跨海报和多画板交付另验。
M13-032|P|web/spreadsheet-import|openpyxl workbook imports visible ranges|导入真实工作簿的可见区，保留日期、公式缓存与补零标识；外部数据库认证与自定义类型规则另验。
M20-004 M23-005|P|api/asset-annotations|viewer and platform operator cannot edit or inspect|无权成员和运营身份都不能读取私有素材注释。项目内可读范围与运营职责分别在接口验证。
M20-005 M20-008 M20-009 M22-022 M23-006|P|api/document-sharing|document share links: policy gate|真实库校验外链期限、撤回、下载标志和访问计数。关闭空间外链策略即时阻止匿名阅读。
M20-013 M20-014|P|api/realtime-collaboration|temporary previews and cursor heartbeats|实际会话中的光标心跳与临时预览不会生成永久版本。协作者界面显示效果另验。
M20-015|P|api/office-live|live document applies authorized steps|获权的文档编辑步骤只落一次且保留整段版本历史；多终端同段排版仍需联测。
M20-018|P|api/realtime-collaboration|overlapping mask ranges reject|图像区域重叠时拒绝租约，分离区域可同时编辑，扩展蒙版面积时重新检查。
M21-016 M21-018|P|api/assistant|confirmed memory scopes, corrections, expiry|按作用域确认、修正、过期及删除的记忆均在后续任务重新核验。
M21-009 M21-021 M21-022 M21-025|P|api/assistant|AI delegation is scoped, atomic|受限任务按授权域准入，重复请求可重放，撤回后不能再次执行。未进行计费供应方同题验收。
M21-023 M21-027 M21-034|P|api/assistant|explicit candidate commit binds unsaved edits|候选执行需当前草稿、预览、预算、租约和原始请求均匹配。过期及供应方回执需结合产品同题验证。
M21-019 M21-030|P|api/assistant|recovery after a confirmed dispatch settles once|已确认派发的任务恢复后只结算一次，可重取终态回执。通用多步骤任务检查点另验。
M23-002|P|api/project-history-and-session|changing a password rotates the requesting session|修改密码后其他设备和旧会话不能继续读取，新会话保持可用。
M23-003|P|api/integration|login OTP creates one session|真实数据库路径上单次验证码登录仅建一个会话，重设密码后撤回原会话。短信发送使用测试替身。
M23-007|P|api/asset-annotations|additive migration is repeatable|审计条目记录改变的字段，受保护的拍摄地点不会进入日志。多维度审计检索另验。
M23-009|P|api/ops-account-lifecycle|account managers control operator access|账号管理角色能执行受限的关闭操作，有在管团队的所有者被拦截。恢复期与最终清理另验。
M23-017|P|api/resources-usage|assistant and live voice consumption appear|用量历史能分别追踪图像、助手及语音记账，不显示私有提示。供应方真实用量另验。
M23-020|P|api/assistant|operator assistant queue paginates|运营助手队列按权限分页且不公开用户提示；积压监控指标和延时告警另验。
M24-001|P|web/canvas-gesture|normal two-finger navigation remains possible|第二触点切换到导航时不会误将新编辑追加到原笔迹。真实触屏需另测。
M26-004|P|editor/v3-composite|signed chromatic aberration shifts|对指定颜色通道正负偏移并对比高反差边缘，透明度及其他通道逐像素相同。
M01-009|P|web/file-center|file kinds cover documents|同一文件中心判别文档、表格、演示、图片、音视频、字体和压缩包；系统级打开与离线续作另验。
M04-010 M19-004 M19-005|P|api/asset-processing|native OCR recognizes, indexes and deletes|原生 OCR 识别两列产品价格表及中文图；识别词可以找回该素材，删除识别后索引消失，外部成员不能读取。错误格高亮、不同原稿定位与人工校对另验。
M21-001|P|api/assistant|an explicit visual attachment is moderated|显式选择的视觉附件经审核并冻结后传入测试模型；未将明文像素存入任务记录。真实模型的画面质量和复杂选区另验。
M14-008 M14-021|P|web/office-studio|chart options: themes|组合图实际生成百分比副轴，切换系列可见性、图例位置与数字标签。所选 29 个浏览器图表快照另见图表核验。
M24-007|P|web/foundation-controls|both themes preserve readable text|在产品两种主题的语义颜色上实际计算可读对比度；系统高对比设置和实机读屏另验。
M24-015|P|web/document-links|document fonts carry a same-class fallback stack|字体不存在时，文档为同类中文、衬线或无衬线字体保留回退序列。跨物理设备对照另验。
M26-006 M26-014|P|media/media|real isolated ingestion keeps source bytes|隔离进程真实读入包含 ICC 的 16 位图片，保留源字节和相邻像素值并生成多级瓦片。指定印刷条件及中断续导另验。
M26-009|V|media/precision|precision edits preserve all 65536|用含 65536 个连续码值的样本运行实际线性曝光处理，检查完整范围的相邻码值及中间调，未落入八位中间缓冲。
M26-010|P|media/precision|native master grading exports true 16bit|母版处理后从真正 16 位导出文件读取编辑像素，对比源摘要并保留原件。高阶曲线的全部节点仍待验。
M26-007 M26-011|P|media/precision|HEIC PQ and HLG preserve 10-|用实际 HEIC 解码器读取 10/12 位，核对 PQ 与 HLG 的线性转换；物理 HDR 显示效果另验。
M26-012 M26-015|P|media/precision|JPEG gain maps retain the original|真实解码 JPEG 增益图、保留源件并生成去除 EXIF 的 HDR 调整裁剪；各目标终端输出另验。
M26-001|P|media/precision|RAW float master tile-row|RAW 浮点线性母版按瓦片行归一化，边界余块逐一比对原始码值；多相机去马赛克与实拍画质另验。
M28-004 M28-007 M28-010 M28-014 M28-024 M28-025|P|api/team-voice|selected-member calls run without an artwork|由发起人追加成员，拒绝未获准者，旧票据在移除后失效。成员先听后开麦，独立通话不读取个人记忆与空间文件，按同一邀请读取结算。模拟音源与 AI 供应方，设备权限、网络和真实账单另验。
M28-012|V|api/team-voice|selected-member calls run without an artwork|移除在场指定成员后其真实 WebSocket 音频连接随即关闭，复用加入接口被拒，其他成员留在房间。
M28-021|P|api/team-voice|team PCM ring expires stale speech|输入可区分的声音，重叠人声在授权范围内混合。撤回后立即清除未播放旧帧；真实模型对多人同时发言的理解另验。
M29-006 M29-022|P|api/community-flows|calendar history searches sender|查找可组合当地日或月、发送人及附件，重返原消息时再次校验当前权限。对回拨 25 小时的当地一日分页，并拒绝已撤回、已清空、跨角色与入群前的锚点。
M29-019 M29-020 M30-018 M30-026|P|api/community-flows|catalog F31/F32|保存联系人备注、星标、标签和仅聊天设置，收紧后按旧链接重新校验。关注作者的公开作品对获授权读者可见。
M31-008|P|api/community-flows|catalog F36/F39|两个候选人同时确认最后一席，只有一人入队，当前文件授权及退队由真实库核对。客户端重发时的通知数另验。
"""

parser=argparse.ArgumentParser()
parser.add_argument('log',type=Path)
parser.add_argument('out',type=Path)
args=parser.parse_args()
raw=args.log.read_text(encoding='utf-8-sig')
summary={k:int(n) for k,n in re.findall(r'^ℹ (tests|pass|fail|skipped|cancelled) (\d+)$',raw,re.M)}
assert summary['tests']==summary['pass'] and summary['fail']==summary['skipped']==summary['cancelled']==0,summary
passed=re.findall(r'^\s*✔ (.+?) \([\d.]+ms\)\s*$',raw,re.M)
items=[]
for row in cases.strip().splitlines():
    ids,level,case,prefix,observed=row.split('|')
    suite,name=case.split('/')
    source=Path('packages' if suite in {'editor','media'} else 'apps')/suite/'test'/(name+'.test.ts')
    results=[t for t in passed if t.startswith(prefix)]
    assert len(results)==1,(prefix,results)
    lines=source.read_text('utf8').splitlines()
    line=next(i for i,s in enumerate(lines,1) if prefix in s)
    items.append(dict(ids=ids.split(),level=level,observed=observed,test=results[0],source=source.as_posix(),line=line))
args.out.parent.mkdir(parents=True,exist_ok=True)
args.out.write_text(json.dumps(dict(summary=summary,logSha256=hashlib.sha256(args.log.read_bytes()).hexdigest(),cases=items),ensure_ascii=False,indent=2),'utf8')
print(len(items),'individually sourced behavior groups')
