# 工作区文件与文档流转

## 参考流程与实际实现

| 参考 | 用户操作 | 工作区对应操作 |
| --- | --- | --- |
| [Google Drive 文件与预览](https://support.google.com/drive/answer/37603) · [键盘操作](https://support.google.com/drive/answer/2563044) | 在目录中定位文件、打开预览、切换条目，随时返回列表 | 保留压缩包原件和目录层级，按需展开和读取条目。大列表分批展示，预览返回同一目录 |
| [Google Docs 链接与书签](https://support.google.com/docs/answer/45893) · [水印](https://support.google.com/docs/answer/11560109) · [Microsoft Word 水印](https://support.microsoft.com/en-us/word/put-a-watermark-on-all-pages) | 在插入链接时选择具体位置，在排版中设置背景文字 | 本文标题保留可随富文本修改的书签。同名标题可分别定位。项目文档可跳到目标标题并返回，文本水印进入版本、共享预览和 DOCX 页眉 |
| [OPPO AI 笔记](https://www.oppo.com/cn/discover/technology/oppo-ai/) · [ColorOS 17 发布](https://www.oppo.com/cn/newsroom/press/549/) | 从不同来源收集资料，把记录留在同一个工作区 | 从文件预览追加至当前项目文档。新增小节保留文件名，正文与可转换的段落格式进入原草稿保存流程 |
| [Canva 导入规则](https://www.canva.com/help/upload-formats-requirements/) · [Microsoft Excel 数据模型限制](https://support.microsoft.com/en-us/excel/data-model-specification-and-limits) | 按文件格式进入相应预览，遇到尺寸或转换边界时给出可操作提示 | 区分 Photoshop 合成图与缩略图，文档显示内嵌图片，表格按可用范围显示。源文件可以单独下载 |
| [Apple Motion](https://developer.apple.com/design/human-interface-guidelines/motion) | 动效回应操作方向，并跟随系统减弱动态设置 | 上一文件与下一文件按方向过渡，等待解析时显示匹配的骨架，系统减弱动态时取消这些过渡 |

## 本地处理边界

- RAR 复用 [UnRAR 的 WebAssembly 模块](https://github.com/YuJianrong/node-unrar.js)。目录以文件切片读取，接近 2 GiB 的归档仍可列目录，单条目提取最多 96 MiB。加密、分卷、超时与超限都有明确提示。
- Photoshop 合成图最多 96 MiB、2400 万像素和 8 个通道。超限时按 [Adobe PSD 文件格式](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 读取附带的 JPEG 缩略图。图层列表仅供查看。
- DOCX 从 ZIP 目录定位正文和图片部件，预览正文结构、内嵌图片和常见行内格式。嵌入图片仅用于本机预览。导入项目文档保留文本、标题、表格与可转换格式，复杂排版和图片可在项目内重新添加。
- XLSX、XLSM 和 XLSB 的预览读取工作簿数据部件，数据部件总预算 64 MiB。大 CSV 和 TSV 先读取开头 8 MiB 中完整的记录。预览行列上限与项目工作表的可编辑限额分别显示。
- 水印支持文字、横向或斜向与四档透明度。团队成员通过文档的普通保存和版本恢复更新水印，共编中读取已保存的水印。公共分享中的跨项目文档链接不会扩大权限。

## 验收入口

`scripts/qa/office-studio.browser.mjs` 从真实项目进入编辑和文件中心，覆盖同名标题、跨文档返回、DOCX 水印导出、300 MiB 级文件和追加后保存。浏览器报告保存在 `artifacts/browser-office-studio` 或 `BROWSER_ARTIFACT_DIR` 指定的目录。这里的尺寸测试使用可复现的合成文件。
