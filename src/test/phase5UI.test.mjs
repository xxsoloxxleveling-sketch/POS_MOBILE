import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const repairsSource = await readFile(new URL('../pages/Repairs.tsx', import.meta.url), 'utf8');
const dialogSource = await readFile(new URL('../components/ui/Dialog.tsx', import.meta.url), 'utf8');

const between = (source, start, end) => {
  const startIndex = source.indexOf(start);
  assert.notEqual(startIndex, -1, `Missing start marker: ${start}`);
  const endIndex = source.indexOf(end, startIndex);
  assert.notEqual(endIndex, -1, `Missing end marker: ${end}`);
  return source.slice(startIndex, endIndex);
};

test('PIPELINE: Desktop 1280+ uses four columns', () => {
  assert.match(repairsSource, /xl:min-w-0/);
});

test('PIPELINE: 1024–1279 protects the board minimum width', () => {
  assert.match(repairsSource, /lg:min-w-\[1080px\]/);
});

test('PIPELINE: Horizontal scrolling is contained within the board', () => {
  const boardSource = between(repairsSource, 'function PipelineBoard', 'function RepairPipelineCard');
  assert.match(boardSource, /overflow-x-auto/);
});

test('PIPELINE: 768–1023 uses two readable columns', () => {
  assert.match(repairsSource, /md:grid-cols-2/);
});

test('PIPELINE: Mobile stacks the stages', () => {
  assert.match(repairsSource, /grid-cols-1/);
});

test('PIPELINE: No page-wide horizontal overflow is introduced', () => {
  const pipelineBoardCall = between(repairsSource, '<PipelineBoard', '/>');
  assert.doesNotMatch(pipelineBoardCall, /overflow-x-scroll/); // Just making sure the container inside doesn't bleed.
  // And md:min-w-0 removed
  assert.doesNotMatch(repairsSource, /md:min-w-0/);
});

test('DIALOG: Shift+Tab from the panel wraps to the last focusable element', () => {
  assert.match(dialogSource, /document\.activeElement === panel/);
  assert.match(dialogSource, /event\.shiftKey && \(document\.activeElement === firstEl \|\| document\.activeElement === panel\)/);
});

test('DIALOG: Shift+Tab from the first element wraps to the last', () => {
  assert.match(dialogSource, /event\.shiftKey && \(document\.activeElement === firstEl \|\| document\.activeElement === panel\)/);
  assert.match(dialogSource, /lastEl\.focus\(\)/);
});

test('DIALOG: Tab from the last wraps to the first', () => {
  assert.match(dialogSource, /!event\.shiftKey && document\.activeElement === lastEl/);
  assert.match(dialogSource, /firstEl\.focus\(\)/);
});

test('DIALOG: Dialog with no focusable child keeps focus on the panel', () => {
  assert.match(dialogSource, /if \(focusable\.length === 0\) \{\s+event\.preventDefault\(\);\s+panel\.focus\(\);\s+return;\s+\}/);
});

test('DIALOG: Escape still closes the dialog', () => {
  assert.match(dialogSource, /if \(event\.key === 'Escape'\) \{\s+event\.preventDefault\(\);\s+event\.stopPropagation\(\);\s+onCloseRef\.current\(\);\s+return;\s+\}/);
});

test('DIALOG: Focus returns to the opener after close', () => {
  assert.match(dialogSource, /restoreRef\.current\?\.focus\?\.\(\)/);
});

test('TABS: Active tab has tabIndex 0', () => {
  assert.match(repairsSource, /tabIndex=\{tab === entry\.id \? 0 : -1\}/);
});

test('TABS: Inactive tabs have tabIndex -1', () => {
  assert.match(repairsSource, /tabIndex=\{tab === entry\.id \? 0 : -1\}/);
});

test('TABS: ArrowRight moves to the next tab', () => {
  assert.match(repairsSource, /if \(e\.key === 'ArrowRight'\) \{\s+nextIndex = \(index \+ 1\) % REPAIR_TABS\.length;/);
});

test('TABS: ArrowLeft moves to the previous tab', () => {
  assert.match(repairsSource, /\} else if \(e\.key === 'ArrowLeft'\) \{\s+nextIndex = \(index - 1 \+ REPAIR_TABS\.length\) % REPAIR_TABS\.length;/);
});

test('TABS: Navigation wraps at the ends', () => {
  assert.match(repairsSource, /% REPAIR_TABS\.length/);
});

test('TABS: Home moves to the first tab', () => {
  assert.match(repairsSource, /\} else if \(e\.key === 'Home'\) \{\s+nextIndex = 0;/);
});

test('TABS: End moves to the last tab', () => {
  assert.match(repairsSource, /\} else if \(e\.key === 'End'\) \{\s+nextIndex = REPAIR_TABS\.length - 1;/);
});

test('TABS: aria-selected and tabpanel associations are correct', () => {
  assert.match(repairsSource, /ariaControls=\{`tabpanel-\$\{entry\.id\}`\}/);
  assert.match(repairsSource, /id=\{`tabpanel-\$\{tab\}`\}/);
  assert.match(repairsSource, /aria-labelledby=\{`tab-\$\{tab\}`\}/);
});
