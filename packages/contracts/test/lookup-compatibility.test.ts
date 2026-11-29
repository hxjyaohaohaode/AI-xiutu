import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateSheet } from '../src/office-data/formulas.js';

test('sorted lookup handles VLOOKUP defaults, approximate MATCH in both directions and exact escaped wildcards', () => {
  const rows = [
    ['10', '40', 'star*'],
    ['20', '30', 'staff'],
    ['30', '20', 'studio'],
    ['40', '10', 'stove'],
  ];
  const inputs = [
    ['=VLOOKUP(25,A2:B5,2)', 30],
    ['=VLOOKUP(25,A2:B5,2,TRUE)', 30],
    ['=VLOOKUP(25,A2:B5,2,FALSE)', { error: '#N/A' }],
    ['=VLOOKUP(1,A2:B5,2)', { error: '#N/A' }],
    ['=VLOOKUP(50,A2:B5,2)', 10],
    ['=MATCH(25,A2:A5)', 2],
    ['=MATCH(25,B2:B5,-1)', 2],
    ['=MATCH("sta~*",C2:C5,0)', { error: '#N/A' }],
    ['=MATCH("star~*",C2:C5,0)', 1],
    ['=MATCH("st?dio",C2:C5,0)', 3],
  ] as const;
  for (const [formula, expected] of inputs) {
    const result = calculateSheet({
      kind: 'table',
      line: 0,
      headers: ['Up', 'Down', 'Name', 'Result'],
      rows: rows.map((row) => [...row, '']),
      formulas: { D2: formula },
    });
    assert.deepEqual(result.get('D2')?.value, expected, formula);
  }
});
