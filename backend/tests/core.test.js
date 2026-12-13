import test from 'node:test';
import assert from 'node:assert/strict';

import { compareOutputs, normalizeValue } from '../utils/outputComparator.js';
import {
  getDynamicKFactor,
  calculateExpectedScore,
  calculateMatchRatings,
} from '../utils/eloRating.js';
import { sanitizeCode } from '../utils/codeSanitizer.js';
import { wrapAllTestCases } from '../utils/dockerExecutor.js';

test('outputComparator: normalizes quotes, floats, booleans, and unordered arrays', () => {
  assert.equal(normalizeValue('  "hello" \r\n'), 'hello');
  assert.equal(compareOutputs('[0, 1]', '[0,1]'), true);
  assert.equal(compareOutputs('[1,0]', '[0,1]'), true);
  assert.equal(compareOutputs('True', 'true'), true);
  assert.equal(compareOutputs('1', 'true'), true);
  assert.equal(compareOutputs('3.141592', '3.14159'), true);
  assert.equal(compareOutputs('null', 'None'), true);
  assert.equal(compareOutputs('[1, 2]', '[1, 3]'), false);
});

test('eloRating: K-factors, rating floor, and winner gain / loser drop', () => {
  assert.equal(getDynamicKFactor(500, 3), 40);
  assert.equal(getDynamicKFactor(1200, 20), 20);
  assert.equal(getDynamicKFactor(2100, 50), 10);

  const expectedEven = calculateExpectedScore(1000, 1000);
  assert.equal(expectedEven, 0.5);

  const res = calculateMatchRatings(0, 0, 1200, 30, 'player2');
  assert.equal(res.player1.newRating >= 0, true);
  assert.equal(res.player2.newRating >= 1200, true);
});

test('codeSanitizer: blocks unsafe primitives and allows clean solutions', () => {
  assert.equal(sanitizeCode('import os\nos.system("ls")', 'python').safe, false);
  assert.equal(sanitizeCode('const fs = require("fs");', 'javascript').safe, false);
  assert.equal(sanitizeCode('#include <fstream>\nint main(){}', 'cpp').safe, false);
  assert.equal(sanitizeCode('Runtime.getRuntime().exec("sh");', 'java').safe, false);
  assert.equal(sanitizeCode('class Solution:\n    def twoSum(self, nums, target):\n        return [0, 1]', 'python').safe, true);
  assert.equal(sanitizeCode('class Solution {\npublic:\n  vector<int> twoSum(vector<int>& nums, int target) { return {0,1}; }\n};', 'cpp').safe, true);
});

test('dockerExecutor: wrapAllTestCases uses metaData signature across languages', () => {
  const meta = {
    name: 'twoSum',
    params: [
      { name: 'nums', type: 'integer[]' },
      { name: 'target', type: 'integer' },
    ],
    return: { type: 'integer[]' },
  };
  const cases = [{ input: '[[2,7,11,15],9]', expectedOutput: '[0,1]' }];

  const pyWrapped = wrapAllTestCases('class Solution:\n  def twoSum(self, nums, target): return [0,1]', cases, 'python', meta);
  assert.match(pyWrapped, /twoSum/);

  const cppWrapped = wrapAllTestCases('class Solution { public: vector<int> twoSum(vector<int>& nums, int target) { return {0,1}; } };', cases, 'cpp', meta);
  assert.match(cppWrapped, /sol\.twoSum/);

  const javaWrapped = wrapAllTestCases('class Solution { public int[] twoSum(int[] nums, int target) { return new int[]{0,1}; } }', cases, 'java', meta);
  assert.match(javaWrapped, /sol\.twoSum/);

  const jsWrapped = wrapAllTestCases('var twoSum = function(nums, target) { return [0,1]; };', cases, 'javascript', meta);
  assert.match(jsWrapped, /twoSum/);
});
