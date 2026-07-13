/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  // CDK assertions can build large synthesized trees; give each test room.
  testTimeout: 30000,
  collectCoverageFrom: ['lib/**/*.ts', 'config/**/*.ts', '!**/*.d.ts'],
};
