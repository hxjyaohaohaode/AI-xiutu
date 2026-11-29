"""Check the original Word package and both browser-produced selective copies."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile
from lxml import etree as ET

args = argparse.ArgumentParser()
args.add_argument('directory', type=Path)
root = args.parse_args().directory
namespaces = {'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main','m':'http://schemas.openxmlformats.org/officeDocument/2006/math'}
doc_name = 'word/document.xml'
original = root / '陶艺记录原稿.docx'
receipt = {}
with ZipFile(original) as source:
    src = ET.fromstring(source.read(doc_name))
    source_parts = {n:hashlib.sha256(source.read(n)).hexdigest() for n in source.namelist() if n != doc_name and not n.endswith('/')}
    def nodes(tree, query):
        return tree.xpath(query, namespaces=namespaces)
    def text(tree):
        return nodes(tree, '//w:t/text()|//m:t/text()|//w:instrText/text()')
    def selected(tree):
        return next(p for p in nodes(tree,'/w:document/w:body/w:p') if '沿器口' in ''.join(nodes(p,'.//w:t/text()')))
    def surrounding(tree):
        p = selected(tree)
        p.getparent().remove(p)
        return ET.tostring(tree,method='c14n',exclusive=True)
    def checked_parts(tree):
        return [len(nodes(tree,q)) for q in ['//w:sectPr','//w:tbl','//w:numPr','//m:oMath','//w:drawing','//w:hyperlink']]
    assert checked_parts(src) == [3,1,1,1,1,1]
    assert nodes(selected(src),'./w:pPr/w:ind/@w:firstLine')==['180']
    for name,points in [('陶艺记录选段原件副本.docx',18),('陶艺记录36磅原件副本.docx',36)]:
        with ZipFile(root/name) as candidate:
            hashes = {n:hashlib.sha256(candidate.read(n)).hexdigest() for n in candidate.namelist() if n != doc_name and not n.endswith('/')}
            assert hashes == source_parts
            mod = ET.fromstring(candidate.read(doc_name))
            assert text(mod)==text(src) and checked_parts(mod)==checked_parts(src)
            assert nodes(selected(mod),'./w:pPr/w:ind/@w:firstLine')==[str(points*20)]
            assert surrounding(mod)==surrounding(ET.fromstring(source.read(doc_name)))
            receipt[name]={'unchangedOtherParts':len(hashes),'identicalTextNodes':len(text(src)), 'allOtherBodyNodesIdentical':True,'selectedFirstLinePoints':points, 'sections':3,'editableEquations':1,'tables':1,'numberedParagraphs':1,'linkedText':1,'inlinePictures':1,'sourceSha256':hashlib.sha256(original.read_bytes()).hexdigest()}
(root/'word-package.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2),'utf8')
print('Confirmed both edited Word packages and all unselected XML.')
