import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultSheetView,
  emptyProjectSheet,
  readProjectSheet,
  setProjectSheetView,
} from '@ai-xiutu/contracts/office-data';
import { sheetCalendarDay } from '../src/project-files/SheetCalendar';

test('record calendar maps civil dates and Excel serials without time zone drift or the 1900 leap-day artifact', () => {
  for (const [input, result] of [
    ['2024/2/29', '2024-02-29'],
    ['2025-02-29', null],
    ['2026-04-31', null],
    ['60', null],
    ['59', '1900-02-28'],
    ['61.5', '1900-03-01'],
    ['0', null],
    ['2958465', '9999-12-31'],
    ['2958466', null],
    ['', null],
  ] as const)
    assert.equal(sheetCalendarDay(input), result);
});
test('calendar date columns use the same versioned sheet and reject fields outside the table', () => {
  const sheet = readProjectSheet(emptyProjectSheet(['任务', '开始', '结束']))!;
  const view = { ...defaultSheetView, mode: 'calendar' as const, startColumn: 1, endColumn: 2 };
  const body = setProjectSheetView(sheet, view)!;
  assert.deepEqual(readProjectSheet(body)!.view, view);
  assert.equal(setProjectSheetView(sheet, { ...view, endColumn: 3 }), null);
  assert.equal(readProjectSheet(emptyProjectSheet(['旧', '格式']))!.view, undefined);
});
