// Fixtures are on in development builds, and in any build made with EXPO_PUBLIC_FIXTURES=1.
export const fixturesEnabled: boolean = __DEV__ || process.env.EXPO_PUBLIC_FIXTURES === '1';
