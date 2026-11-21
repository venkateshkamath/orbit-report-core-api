/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testTimeout: 60000,
  testMatch: ['<rootDir>/tests/**/*.test.js'],
  forceExit: true,
};
