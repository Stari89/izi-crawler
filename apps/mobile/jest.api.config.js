/* global process */
// The tests that need a running API: the same Jest setup as in package.json, other files.
const { jest } = require('./package.json');

// jest-expo would replace Node's fetch with Expo's, which answers nothing under Jest.
process.env.EXPO_PUBLIC_USE_RN_FETCH = '1';

module.exports = { ...jest, testMatch: ['**/*.apitest.ts'] };
