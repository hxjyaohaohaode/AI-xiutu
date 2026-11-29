import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { PresentationDoc, PresentationSlide, SlideCue } from '@ai-xiutu/contracts';
import { cueSchedule } from './slide-motion';

const p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const condition = (delay: number | 'indefinite') =>
  '<p:stCondLst><p:cond delay="' + delay + '"/></p:stCondLst>';
const triggers = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' } as const;

function timing(cues: SlideCue[], targets: Map<string, string>) {
  let next = 2;
  const id = () => ++next;
  const steps: { auto: boolean; groups: { base: number; effects: string[] }[] }[] = [];
  const builds: string[] = [];
  for (const [index, { cue, base }] of cueSchedule(cues).entries()) {
    const spid = targets.get(cue.elementId);
    if (!spid) throw new Error('Animation target unavailable in export');
    if (!steps.length || cue.start === 'click')
      steps.push({ auto: cue.start !== 'click', groups: [] });
    const groups = steps.at(-1)!.groups;
    if (!groups.length || cue.start === 'after') groups.push({ base, effects: [] });
    const target = '<p:tgtEl><p:spTgt spid="' + spid + '"/></p:tgtEl>';
    const entering = cue.phase === 'enter';
    const set =
      '<p:set><p:cBhvr><p:cTn id="' +
      id() +
      '" dur="1" fill="hold">' +
      condition(!entering && cue.effect === 'fade' ? cue.durationMs - 1 : 0) +
      '</p:cTn>' +
      target +
      '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>' +
      '</p:cBhvr><p:to><p:strVal val="' +
      (entering ? 'visible' : 'hidden') +
      '"/></p:to></p:set>';
    const fade =
      cue.effect === 'fade'
        ? '<p:animEffect transition="' +
          (entering ? 'in' : 'out') +
          '" filter="fade"><p:cBhvr><p:cTn id="' +
          id() +
          '" dur="' +
          cue.durationMs +
          '"/>' +
          target +
          '</p:cBhvr></p:animEffect>'
        : '';
    groups
      .at(-1)!
      .effects.push(
        '<p:par><p:cTn id="' +
          id() +
          '" presetID="' +
          (fade ? 10 : 1) +
          '" presetClass="' +
          (entering ? 'entr' : 'exit') +
          '" presetSubtype="0" fill="hold" grpId="' +
          index +
          '" nodeType="' +
          triggers[cue.start] +
          '">' +
          condition(cue.delayMs) +
          '<p:childTnLst>' +
          (entering ? set + fade : fade + set) +
          '</p:childTnLst></p:cTn></p:par>',
      );
    builds.push('<p:bldP spid="' + spid + '" grpId="' + index + '"/>');
  }
  const parallel = (conditions: string, content: string) =>
    '<p:par><p:cTn id="' +
    id() +
    '" fill="hold">' +
    conditions +
    '<p:childTnLst>' +
    content +
    '</p:childTnLst></p:cTn></p:par>';
  const navigation = (tag: string, evt: string) =>
    '<p:' +
    tag +
    '><p:cond evt="' +
    evt +
    '" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:' +
    tag +
    '>';
  return (
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>' +
    '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>' +
    steps
      .map((step) =>
        parallel(
          condition(step.auto ? 0 : 'indefinite'),
          step.groups
            .map((group) => parallel(condition(group.base), group.effects.join('')))
            .join(''),
        ),
      )
      .join('') +
    '</p:childTnLst></p:cTn>' +
    navigation('prevCondLst', 'onPrev') +
    navigation('nextCondLst', 'onNext') +
    '</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst>' +
    builds.join('') +
    '</p:bldLst></p:timing>'
  );
}

export async function addPowerPointMotion(blob: Blob, deck: PresentationDoc) {
  if (
    !deck.slides.some(
      (page) =>
        page.transition ||
        page.advanceMs ||
        page.cues?.length ||
        page.elements.some((el) => el.positionLocked),
    )
  )
    return blob;
  const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  for (const [index, page] of deck.slides.entries()) {
    const path = 'ppt/slides/slide' + (index + 1) + '.xml';
    const doc = new DOMParser().parseFromString(strFromU8(parts[path]!), 'application/xml');
    const root = doc.documentElement;
    const tree = root.getElementsByTagNameNS(p, 'spTree')[0]!;
    const shapes = Array.from(tree.children).filter((el) =>
      ['sp', 'pic', 'graphicFrame'].includes(el.localName),
    );
    if (page.elements.length !== shapes.length) throw new Error('Cannot match PowerPoint objects');
    const targets = new Map<string, string>();
    for (const [i, shape] of shapes.entries()) {
      const item = page.elements[i]!;
      const shapeId = shape.getElementsByTagNameNS(p, 'cNvPr')[0]?.getAttribute('id');
      if (!shapeId || !/^\d+$/.test(shapeId)) throw new Error('Invalid exported shape identity');
      targets.set(item.id, shapeId);
      if (item.positionLocked) {
        const [prop, lock] =
          shape.localName === 'sp'
            ? (['cNvSpPr', 'spLocks'] as const)
            : shape.localName === 'pic'
              ? (['cNvPicPr', 'picLocks'] as const)
              : (['cNvGraphicFramePr', 'graphicFrameLocks'] as const);
        const container = shape.getElementsByTagNameNS(p, prop)[0]!;
        const locks =
          container.getElementsByTagNameNS(a, lock)[0] ??
          container.appendChild(doc.createElementNS(a, 'a:' + lock));
        for (const name of ['noMove', 'noResize']) locks.setAttribute(name, '1');
      }
    }
    let xml = '';
    if (page.transition || page.advanceMs) {
      const effect = {
        fade: '<p:fade/>',
        black: '<p:fade thruBlk="1"/>',
        wipe: '<p:wipe dir="l"/>',
        push: '<p:push dir="l"/>',
      };
      xml +=
        '<p:transition spd="' +
        (page.transitionSpeed ?? 'med') +
        '"' +
        (page.advanceMs ? ' advTm="' + page.advanceMs + '"' : '') +
        '>' +
        (page.transition ? effect[page.transition] : '') +
        '</p:transition>';
    }
    if (page.cues?.length) xml += timing(page.cues, targets);
    const fragment = new DOMParser().parseFromString(
      '<p:root xmlns:p="' + p + '">' + xml + '</p:root>',
      'application/xml',
    );
    for (const child of Array.from(fragment.documentElement.children)) {
      const ext = Array.from(root.children).find((node) => node.localName === 'extLst');
      root.insertBefore(doc.importNode(child, true), ext ?? null);
    }
    parts[path] = strToU8(new XMLSerializer().serializeToString(doc));
  }
  return new Blob([zipSync(parts, { level: 1 }).slice().buffer], { type: blob.type });
}

export function readSlideMotion(slide: Element, targets: Map<string, string>, warn: () => void) {
  const result: Pick<PresentationSlide, 'transition' | 'transitionSpeed' | 'advanceMs' | 'cues'> =
    {};
  const nodes = (parent: Element, name: string) =>
    Array.from(parent.getElementsByTagNameNS('*', name));
  const transition = nodes(slide, 'transition')[0];
  if (transition) {
    const effect = transition.firstElementChild;
    if (effect?.localName === 'fade')
      result.transition = effect.getAttribute('thruBlk') === '1' ? 'black' : 'fade';
    else if (
      effect &&
      (effect.localName === 'wipe' || effect.localName === 'push') &&
      ['l', null].includes(effect.getAttribute('dir'))
    )
      result.transition = effect.localName;
    else if (effect) warn();
    const speed = transition.getAttribute('spd') ?? 'fast';
    if (result.transition && (speed === 'fast' || speed === 'med' || speed === 'slow'))
      result.transitionSpeed = speed;
    const ms = Number(transition.getAttribute('advTm'));
    if (Number.isInteger(ms) && ms >= 100 && ms <= 3600000) result.advanceMs = ms;
    else if (transition.hasAttribute('advTm')) warn();
    if (transition.getAttribute('advClick') === '0' || transition.children.length > 1) warn();
  }
  const timeline = nodes(slide, 'timing')[0];
  if (!timeline) return result;
  const cues: SlideCue[] = [];
  const presets = nodes(timeline, 'cTn').filter((node) => node.hasAttribute('presetClass'));
  if (!presets.length) warn();
  for (const node of presets) {
    const phase = node.getAttribute('presetClass'),
      preset = node.getAttribute('presetID');
    const tgt = nodes(node, 'spTgt')[0];
    const elementId = targets.get(tgt?.getAttribute('spid') ?? '');
    const start = Object.entries(triggers).find(
      ([, value]) => value === node.getAttribute('nodeType'),
    )?.[0] as SlideCue['start'] | undefined;
    const effect = preset === '1' ? 'appear' : preset === '10' ? 'fade' : undefined;
    const fade = nodes(node, 'animEffect')[0];
    const durationMs =
      effect === 'appear' ? 1 : Number(fade && nodes(fade, 'cTn')[0]?.getAttribute('dur'));
    const conditions = Array.from(node.children).find((child) => child.localName === 'stCondLst');
    const delayMs = Number(conditions?.firstElementChild?.getAttribute('delay') ?? 0);
    if (
      !elementId ||
      !start ||
      !effect ||
      !['entr', 'exit'].includes(phase ?? '') ||
      tgt?.children.length ||
      (effect === 'fade' && fade?.getAttribute('filter') !== 'fade') ||
      !Number.isSafeInteger(durationMs) ||
      durationMs < 1 ||
      durationMs > 60000 ||
      !Number.isSafeInteger(delayMs) ||
      delayMs < 0 ||
      delayMs > 60000 ||
      cues.length >= 128 ||
      node.closest('[nodeType="interactiveSeq"]')
    ) {
      warn();
      continue;
    }
    cues.push({
      elementId,
      start,
      effect,
      phase: phase === 'entr' ? 'enter' : 'exit',
      durationMs,
      delayMs,
    });
  }
  if (cues.length) result.cues = cues;
  return result;
}
