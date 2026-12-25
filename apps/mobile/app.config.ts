import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json as is, unless ISTYLES_VARIANT is set: then the build gets its own name and bundle id (for example
 * "preview" gives "I Styles (preview)", com.istyles.preview), so a branch can be installed next to the main dev build
 * on the same simulator or phone without replacing it. Such a preview build talks to a dev API over plain http on a
 * private network (the Mac's address on the owner's tailnet), so it allows non-https loads; ISTYLES_TEAM_ID signs it
 * for a phone.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const v = process.env.ISTYLES_VARIANT;
  if (!v) return config as ExpoConfig;
  return {
    ...config,
    name: `I Styles (${v})`,
    ios: {
      ...config.ios,
      bundleIdentifier: `com.istyles.${v}`,
      ...(process.env.ISTYLES_TEAM_ID ? { appleTeamId: process.env.ISTYLES_TEAM_ID } : {}),
      infoPlist: { ...config.ios?.infoPlist, NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } },
    },
    android: { ...config.android, package: `com.istyles.${v}` },
  } as ExpoConfig;
};
